import type { DatabaseSync } from "node:sqlite";
import { chunkText } from "./chunking.js";
import { mapWithConcurrency } from "./concurrency.js";
import { columnsOf, openDatabase, transaction } from "./database.js";

/**
 * Turns texts into vectors that are close when the meanings are close.
 * Core only knows this interface: the real implementation (src/embeddings/) does the networking.
 */
export interface Embedder {
	/** Model name, stored with each vector so that a model change re-embeds everything. */
	readonly model: string;
	/** `kind`: some models encode a search query differently from the passages it looks for. */
	embed(texts: string[], kind?: "query" | "passage"): Promise<Float32Array[]>;
	/** How many requests it computes at the same time (processes of the built-in model). Default 1. */
	readonly parallel?: number;
}

/** Texts sent to the embedder in one request. */
const EMBED_BATCH = 32;
/**
 * In the background, one at a time: with the built-in model a passage takes about a second,
 * and a search's query must not wait long behind them.
 */
const BACKGROUND_BATCH = 1;

export interface SearchResult {
	source: string;
	title: string;
	body: string;
}

/** The passages found, as the agent reads them. */
export const formatPassages = (results: SearchResult[]) =>
	results
		.map((r) => `### ${r.source}${r.title ? ` > ${r.title}` : ""}\n${r.body}`)
		.join("\n\n");

const SCHEMA = `
	CREATE TABLE IF NOT EXISTS sources (
		id          INTEGER PRIMARY KEY,
		-- Team server: the member who indexed it, who alone finds it. '': everyone's (web pages,
		-- and everything on a one-person install).
		owner       TEXT NOT NULL DEFAULT '',
		label       TEXT NOT NULL,
		indexed_at  INTEGER NOT NULL,
		expires_at  INTEGER,          -- NULL: never expires
		-- Command outputs: only this many passages, half at the start and half at the end, get
		-- a vector (see OUTPUT_MEANING_PASSAGES). NULL: all of them.
		meaning_passages INTEGER,
		path        TEXT,             -- the file it was read from, if any
		-- Team server: whose limit it counts in (web pages: who fetched them), and for how much.
		account     TEXT,
		bytes       INTEGER NOT NULL DEFAULT 0,
		UNIQUE (owner, label)
	);

	CREATE TABLE IF NOT EXISTS chunks (
		id         INTEGER PRIMARY KEY,
		source_id  INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
		title      TEXT NOT NULL,
		body       TEXT NOT NULL
	);

	-- Two full-text indexes on the same chunks (same rowid as chunks.id):
	-- "words" understands words (English stems), "trigram" finds the bits
	-- of code identifiers (function names, paths) that stemming mangles.
	CREATE VIRTUAL TABLE IF NOT EXISTS chunks_words USING fts5(title, body, tokenize = 'porter unicode61');
	CREATE VIRTUAL TABLE IF NOT EXISTS chunks_trigram USING fts5(title, body, tokenize = 'trigram');

	-- Optional semantic search (idea 13): one normalized vector per chunk.
	CREATE TABLE IF NOT EXISTS chunk_vectors (
		chunk_id  INTEGER PRIMARY KEY REFERENCES chunks(id) ON DELETE CASCADE,
		model     TEXT NOT NULL,
		vector    BLOB NOT NULL      -- Float32Array bytes
	);

	CREATE TRIGGER IF NOT EXISTS chunks_after_delete AFTER DELETE ON chunks BEGIN
		DELETE FROM chunks_words WHERE rowid = old.id;
		DELETE FROM chunks_trigram WHERE rowid = old.id;
	END;
`;

/** Which sources a search looks at. */
interface Scope {
	sourcePrefix: string;
	/** null: all of them (one-person install). */
	viewer: string | null;
}
/** SQL condition on `s` (sources), with the viewer as its two parameters. */
const VISIBLE = "AND (? IS NULL OR s.owner = '' OR s.owner = ?)";

/**
 * Indexes made before sources had an owner: the table is rebuilt with the column, its
 * uniqueness becoming (owner, label). Foreign keys are off meanwhile, so that dropping the old
 * table does not delete the chunks.
 */
function addOwnerColumn(db: DatabaseSync): void {
	const columns = columnsOf(db, "sources");
	if (columns.length === 0 || columns.includes("owner")) return;
	// Foreign keys are off until the setup is over (see openDatabase).
	db.exec(`
		CREATE TABLE sources_new (
			id          INTEGER PRIMARY KEY,
			owner       TEXT NOT NULL DEFAULT '',
			label       TEXT NOT NULL,
			indexed_at  INTEGER NOT NULL,
			expires_at  INTEGER,
			UNIQUE (owner, label)
		);
		INSERT INTO sources_new (id, label, indexed_at, expires_at)
			SELECT id, label, indexed_at, expires_at FROM sources;
		DROP TABLE sources;
		ALTER TABLE sources_new RENAME TO sources;`);
}

/**
 * Indexes made before these columns: they are added, empty (every passage has a vector, no path),
 * and the sizes counted.
 */
function addNewColumns(db: DatabaseSync): void {
	const columns = columnsOf(db, "sources");
	if (columns.length === 0) return;
	if (!columns.includes("meaning_passages"))
		db.exec("ALTER TABLE sources ADD COLUMN meaning_passages INTEGER");
	if (!columns.includes("path"))
		db.exec("ALTER TABLE sources ADD COLUMN path TEXT");
	if (!columns.includes("bytes"))
		db.exec(`
			ALTER TABLE sources ADD COLUMN account TEXT;
			ALTER TABLE sources ADD COLUMN bytes INTEGER NOT NULL DEFAULT 0;
			UPDATE sources SET account = owner, bytes = sizes.bytes FROM (
				SELECT source_id, sum(octet_length(title) + octet_length(body)) AS bytes
				FROM chunks GROUP BY source_id) AS sizes
			WHERE sizes.source_id = sources.id;`);
}

/**
 * How many passages of a command output get a vector: the first and the last half. A 2 MB log
 * is about 1,000 passages at about 0.7 s each, some 12 minutes of processor for search by
 * meaning on a text deleted after a day. The rest is found by its words.
 */
const OUTPUT_MEANING_PASSAGES = 50;
/** An indexed command output is purged after a day. */
const OUTPUT_TTL_MS = 24 * 3_600_000;

/**
 * The passages still without a vector for the model `?`: all of a source's, or for a command
 * output only its first and last ones (meaning_passages).
 */
const WITHOUT_VECTOR = `SELECT id, title, body FROM (
	SELECT c.id, c.title, c.body, v.chunk_id AS done, s.meaning_passages AS keep,
		ROW_NUMBER() OVER (PARTITION BY c.source_id ORDER BY c.id) AS n,
		COUNT(*) OVER (PARTITION BY c.source_id) AS total
	FROM chunks c JOIN sources s ON s.id = c.source_id
	LEFT JOIN chunk_vectors v ON v.chunk_id = c.id AND v.model = ?)
WHERE done IS NULL AND (keep IS NULL OR n <= keep / 2 OR n > total - (keep + 1) / 2)`;

/** RRF fusion constant: score = sum of 1 / (RRF_K + rank). 60 is the usual value. */
const RRF_K = 60;

/** Local knowledge base: indexes text and finds it again through ranked full-text search. */
export class Store {
	readonly #db: DatabaseSync;
	#embedder: Embedder | undefined;
	#embedding: Promise<void> | undefined;
	#embedAgain = false;

	/**
	 * @param path path of the SQLite file, or ":memory:" for a disposable database.
	 * @param accountBytes team server: the most text each account may keep, read at each indexing.
	 */
	constructor(
		path: string,
		private readonly accountBytes?: () => number,
	) {
		try {
			this.#db = openDatabase(path, (db) => {
				addOwnerColumn(db);
				addNewColumns(db);
				db.exec(SCHEMA);
			});
		} catch (error) {
			throw new Error(
				`Cannot create the index (SQLite without FTS5?): ${error}`,
			);
		}
	}

	/**
	 * Indexes a text under a source name. Re-indexing the same source replaces the old version.
	 * `owner`: on a team server, the member it belongs to; only they find it and can replace it.
	 * `account`: whose limit it counts in, when it is not the owner's (a web page, everyone's).
	 * `path`: the file the text was read from, if any.
	 * `meaningPassages`: for a command output, how many passages get a vector (the default: all).
	 */
	index(
		source: string,
		text: string,
		options: {
			ttlMs?: number;
			owner?: string | undefined;
			account?: string | undefined;
			meaningPassages?: number;
			path?: string | undefined;
		} = {},
	): { chunks: number } {
		const owner = options.owner ?? "";
		const account = options.account ?? owner;
		const chunks = chunkText(text);
		// What is stored: a long heading comes back as the title of each of its chunks.
		const bytes = chunks.reduce(
			(sum, c) => sum + Buffer.byteLength(c.title) + Buffer.byteLength(c.body),
			Buffer.byteLength(source),
		);
		this.#checkRoom(source, owner, account, bytes);
		const now = Date.now();
		const expiresAt = options.ttlMs === undefined ? null : now + options.ttlMs;

		transaction(this.#db, () => {
			this.#db
				.prepare("DELETE FROM sources WHERE label = ? AND owner = ?")
				.run(source, owner);
			const { lastInsertRowid: sourceId } = this.#db
				.prepare(
					"INSERT INTO sources (owner, label, indexed_at, expires_at, meaning_passages, path, account, bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
				)
				.run(
					owner,
					source,
					now,
					expiresAt,
					options.meaningPassages ?? null,
					options.path ?? null,
					account,
					bytes,
				);
			const insertChunk = this.#db.prepare(
				"INSERT INTO chunks (source_id, title, body) VALUES (?, ?, ?)",
			);
			const insertWords = this.#db.prepare(
				"INSERT INTO chunks_words (rowid, title, body) VALUES (?, ?, ?)",
			);
			const insertTrigram = this.#db.prepare(
				"INSERT INTO chunks_trigram (rowid, title, body) VALUES (?, ?, ?)",
			);
			for (const chunk of chunks) {
				const { lastInsertRowid: id } = insertChunk.run(
					sourceId,
					chunk.title,
					chunk.body,
				);
				insertWords.run(id, chunk.title, chunk.body);
				insertTrigram.run(id, chunk.title, chunk.body);
			}
		});
		this.#embedLater();
		return { chunks: chunks.length };
	}

	/** Refuses a text that would take an account of the team server over its limit. */
	#checkRoom(
		source: string,
		owner: string,
		account: string,
		bytes: number,
	): void {
		if (!this.accountBytes || !account) return;
		this.purgeExpired();
		const limit = this.accountBytes();
		// The text it replaces makes room for it.
		const { used } = this.#db
			.prepare(
				"SELECT coalesce(sum(bytes), 0) AS used FROM sources WHERE account = ? AND NOT (label = ? AND owner = ?)",
			)
			.get(account, source, owner) as { used: number };
		if (used + bytes > limit)
			throw new Error(
				`The account ${account} would keep more than its ${limit / 1_000_000} MB of indexed text on the team server ` +
					`(${(used / 1_000_000).toFixed(1)} MB now, ${(bytes / 1_000_000).toFixed(1)} MB more). Command outputs leave after a day; ` +
					"an admin can remove texts or raise the limit (dashboard, Settings, Remote access).",
			);
	}

	/** Indexes a command's output: searchable for a day, with few vectors (see OUTPUT_MEANING_PASSAGES). */
	indexOutput(
		source: string,
		output: string,
		owner?: string,
	): { chunks: number } {
		return this.index(source, output, {
			owner,
			ttlMs: OUTPUT_TTL_MS,
			meaningPassages: OUTPUT_MEANING_PASSAGES,
		});
	}

	/**
	 * Searches the whole index and returns the best chunks, from most to least relevant.
	 * With `semantic` (the query's vector, see embedPending), a third ranking by meaning joins the fusion.
	 */
	search(
		query: string,
		limit = 5,
		semantic?: { model: string; vector: Float32Array },
		/** Only sources whose label starts with it (one command's output, one batch). */
		sourcePrefix = "",
		/** On a team server, the member searching: everyone's sources and their own. Absent: all. */
		viewer?: string,
	): SearchResult[] {
		const scope = { sourcePrefix, viewer: viewer ?? null };
		this.purgeExpired();
		const terms = query.match(/[\p{L}\p{N}_]+/gu) ?? [];
		if (terms.length === 0 && !semantic) return [];

		const longTerms = terms.filter((t) => t.length >= 3); // trigram cannot do anything under 3 characters
		const candidates = limit * 4;

		const byWords = this.#rankedIds("chunks_words", terms, candidates, scope);
		const byMeaning = semantic
			? this.#semanticIds(semantic.model, semantic.vector, candidates, scope)
			: [];
		const byTrigrams = this.#rankedIds(
			"chunks_trigram",
			longTerms,
			candidates,
			scope,
		);

		const scores = new Map<number, number>();
		for (const ids of [byWords, byMeaning, byTrigrams]) {
			for (const [rank, id] of ids.entries()) {
				scores.set(id, (scores.get(id) ?? 0) + 1 / (RRF_K + rank + 1));
			}
		}
		const best = [...scores.entries()]
			.sort((a, b) => b[1] - a[1])
			.slice(0, limit);
		// The best match by meaning always gets a place: text in another language than the query
		// matches no word, so the two full-text rankings would otherwise push it out.
		const [closest] = byMeaning;
		if (closest !== undefined && !best.some(([id]) => id === closest))
			best.splice(limit - 1, 1, [closest, 0]);

		const getChunk = this.#db.prepare(
			"SELECT s.label AS source, c.title, c.body FROM chunks c JOIN sources s ON s.id = c.source_id WHERE c.id = ?",
		);
		return best.map(([id]) => getChunk.get(id) as unknown as SearchResult);
	}

	/** Deletes sources whose lifetime has expired. */
	purgeExpired(now = Date.now()): void {
		this.#db
			.prepare(
				"DELETE FROM sources WHERE expires_at IS NOT NULL AND expires_at <= ?",
			)
			.run(now);
	}

	/** Removes a source and its chunks. Returns false if there was none. */
	deleteSource(source: string): boolean {
		const { changes } = this.#db
			.prepare("DELETE FROM sources WHERE label = ?")
			.run(source);
		return changes > 0;
	}

	/**
	 * The texts indexed since `since` (ms) for everyone on this machine, oldest first, rebuilt
	 * from their passages (a light client sends them to its server when it is back).
	 */
	indexedSince(
		since: number,
		/** Only after this source, at the same time `since` (a sending that was interrupted). */
		afterId = -1,
	): {
		id: number;
		source: string;
		path: string | null;
		content: string;
		indexedAt: number;
		expiresAt: number | null;
	}[] {
		const sources = this.#db
			.prepare(
				"SELECT id, label, path, indexed_at, expires_at FROM sources WHERE (indexed_at > ? OR (indexed_at = ? AND id > ?)) AND owner = '' ORDER BY indexed_at, id",
			)
			.all(since, since, afterId) as {
			id: number;
			label: string;
			path: string | null;
			indexed_at: number;
			expires_at: number | null;
		}[];
		const passages = this.#db.prepare(
			"SELECT body FROM chunks WHERE source_id = ? ORDER BY id",
		);
		return sources.map((s) => ({
			id: s.id,
			source: s.label,
			path: s.path,
			content: (passages.all(s.id) as { body: string }[])
				.map((p) => p.body)
				.join("\n\n"),
			indexedAt: s.indexed_at,
			expiresAt: s.expires_at,
		}));
	}

	/** Whether a source is indexed and not expired (used as a cache, e.g. for fetched web pages). */
	hasSource(source: string, owner = ""): boolean {
		this.purgeExpired();
		return (
			this.#db
				.prepare("SELECT 1 FROM sources WHERE label = ? AND owner = ?")
				.get(source, owner) !== undefined
		);
	}

	/** From now on, what is indexed gets its vectors in the background (and what is waiting now). */
	embedInBackground(embedder: Embedder): void {
		this.#embedder = embedder;
		this.#embedLater();
	}

	/** How many passages have no vector yet for this model. */
	pendingVectors(model: string): number {
		return (
			this.#db
				.prepare(`SELECT count(*) AS n FROM (${WITHOUT_VECTOR})`)
				.get(model) as { n: number }
		).n;
	}

	/** Resolves when the background embedding has caught up. */
	embedded(): Promise<void> {
		return this.#embedding ?? Promise.resolve();
	}

	#embedLater(): void {
		const embedder = this.#embedder;
		if (!embedder) return;
		if (this.#embedding) {
			this.#embedAgain = true; // the running pass may already have read the pending list
			return;
		}
		this.#embedding = (async () => {
			do {
				this.#embedAgain = false;
				await this.embedPending(embedder, BACKGROUND_BATCH);
			} while (this.#embedAgain);
		})()
			// Embedder down or index closed: search stays full-text; the next indexing tries again.
			.catch(() => {})
			.finally(() => {
				this.#embedding = undefined;
			});
	}

	/**
	 * Computes the vectors of the chunks that have none yet for this model.
	 * Vectors of another model are dropped: two models' vectors cannot be compared.
	 */
	async embedPending(
		embedder: Embedder,
		batchSize = EMBED_BATCH,
	): Promise<{ embedded: number }> {
		this.purgeExpired(); // no point embedding what is about to expire
		this.#db
			.prepare("DELETE FROM chunk_vectors WHERE model <> ?")
			.run(embedder.model);
		const pending = this.#db.prepare(WITHOUT_VECTOR).all(embedder.model) as {
			id: number;
			title: string;
			body: string;
		}[];
		const insert = this.#db.prepare(
			"INSERT OR REPLACE INTO chunk_vectors (chunk_id, model, vector) VALUES (?, ?, ?)",
		);
		const batches: (typeof pending)[] = [];
		for (let i = 0; i < pending.length; i += batchSize)
			batches.push(pending.slice(i, i + batchSize));
		await mapWithConcurrency(batches, embedder.parallel ?? 1, async (batch) => {
			const vectors = await embedder.embed(
				batch.map((c) => `${c.title}\n${c.body}`),
			);
			if (vectors.length !== batch.length)
				throw new Error(
					`The embedder returned ${vectors.length} vectors for ${batch.length} texts.`,
				);
			// The chunk may have been deleted while we were waiting: the foreign key refuses it, skip it.
			for (const [j, chunk] of batch.entries()) {
				try {
					insert.run(
						chunk.id,
						embedder.model,
						toBytes(normalize(vectors[j] as Float32Array)),
					);
				} catch {}
			}
		});
		return { embedded: pending.length };
	}

	close(): void {
		this.#db.close();
	}

	/** Chunk ids ranked by full-text relevance to any of the terms. */
	#rankedIds(
		table: "chunks_words" | "chunks_trigram",
		terms: string[],
		limit: number,
		{ sourcePrefix, viewer }: Scope,
	): number[] {
		if (terms.length === 0) return [];
		// Each term is quoted so that FTS5 syntax (AND, NEAR, *...) is never interpreted.
		const match = terms.map((t) => `"${t}"`).join(" OR ");
		const rows = this.#db
			.prepare(
				`SELECT ${table}.rowid AS id FROM ${table}
					JOIN chunks c ON c.id = ${table}.rowid JOIN sources s ON s.id = c.source_id
					WHERE ${table} MATCH ? AND substr(s.label, 1, ?) = ? ${VISIBLE}
					ORDER BY bm25(${table}) LIMIT ?`,
			)
			.all(match, sourcePrefix.length, sourcePrefix, viewer, viewer, limit) as {
			id: number;
		}[];
		return rows.map((row) => Number(row.id));
	}

	/**
	 * Chunk ids ranked by cosine similarity to the query vector.
	 * shortcut: brute force over every vector, fine up to ~100k chunks; beyond that use a vector index (sqlite-vec).
	 */
	#semanticIds(
		model: string,
		query: Float32Array,
		limit: number,
		{ sourcePrefix, viewer }: Scope,
	): number[] {
		const q = normalize(query);
		const rows = this.#db
			.prepare(
				`SELECT v.chunk_id AS id, v.vector FROM chunk_vectors v
					JOIN chunks c ON c.id = v.chunk_id JOIN sources s ON s.id = c.source_id
					WHERE v.model = ? AND substr(s.label, 1, ?) = ? ${VISIBLE}`,
			)
			.all(model, sourcePrefix.length, sourcePrefix, viewer, viewer) as {
			id: number;
			vector: Uint8Array;
		}[];
		const scored: [number, number][] = [];
		for (const row of rows) {
			const v = fromBytes(row.vector);
			if (v.length !== q.length) continue;
			let dot = 0;
			for (let i = 0; i < v.length; i++)
				dot += (v[i] as number) * (q[i] as number);
			scored.push([Number(row.id), dot]);
		}
		return scored
			.sort((a, b) => b[1] - a[1])
			.slice(0, limit)
			.map(([id]) => id);
	}
}

/** Scales a vector to length 1, so that cosine similarity is a plain dot product. */
function normalize(vector: Float32Array): Float32Array {
	let norm = 0;
	for (const x of vector) norm += x * x;
	norm = Math.sqrt(norm);
	return norm === 0 ? vector : vector.map((x) => x / norm);
}

function toBytes(vector: Float32Array): Uint8Array {
	return new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength);
}

function fromBytes(bytes: Uint8Array): Float32Array {
	// Copy: the SQLite buffer is not guaranteed to be 4-byte aligned.
	return new Float32Array(bytes.slice().buffer);
}
