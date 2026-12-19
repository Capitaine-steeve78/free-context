import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chunkText } from "./chunking.js";

export interface SearchResult {
	source: string;
	title: string;
	body: string;
}

const SCHEMA = `
	PRAGMA foreign_keys = ON;

	CREATE TABLE IF NOT EXISTS sources (
		id          INTEGER PRIMARY KEY,
		label       TEXT NOT NULL UNIQUE,
		indexed_at  INTEGER NOT NULL,
		expires_at  INTEGER           -- NULL: never expires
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

	CREATE TRIGGER IF NOT EXISTS chunks_after_delete AFTER DELETE ON chunks BEGIN
		DELETE FROM chunks_words WHERE rowid = old.id;
		DELETE FROM chunks_trigram WHERE rowid = old.id;
	END;
`;

/** RRF fusion constant: score = sum of 1 / (RRF_K + rank). 60 is the usual value. */
const RRF_K = 60;

/** Local knowledge base: indexes text and finds it again through ranked full-text search. */
export class Store {
	readonly #db: DatabaseSync;

	/** @param path path of the SQLite file, or ":memory:" for a disposable database. */
	constructor(path: string) {
		if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
		this.#db = new DatabaseSync(path);
		try {
			this.#db.exec(SCHEMA);
		} catch (error) {
			throw new Error(
				`Cannot create the index (SQLite without FTS5?): ${error}`,
			);
		}
	}

	/** Indexes a text under a source name. Re-indexing the same source replaces the old version. */
	index(
		source: string,
		text: string,
		options: { ttlMs?: number } = {},
	): { chunks: number } {
		const chunks = chunkText(text);
		const now = Date.now();
		const expiresAt = options.ttlMs === undefined ? null : now + options.ttlMs;

		this.#transaction(() => {
			this.#db.prepare("DELETE FROM sources WHERE label = ?").run(source);
			const { lastInsertRowid: sourceId } = this.#db
				.prepare(
					"INSERT INTO sources (label, indexed_at, expires_at) VALUES (?, ?, ?)",
				)
				.run(source, now, expiresAt);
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
		return { chunks: chunks.length };
	}

	/** Searches the whole index and returns the best chunks, from most to least relevant. */
	search(query: string, limit = 5): SearchResult[] {
		this.purgeExpired();
		const terms = query.match(/[\p{L}\p{N}_]+/gu) ?? [];
		if (terms.length === 0) return [];

		// Each term is quoted so that FTS5 syntax (AND, NEAR, *...) is never interpreted.
		const quote = (t: string) => `"${t}"`;
		const wordsQuery = terms.map(quote).join(" OR ");
		const longTerms = terms.filter((t) => t.length >= 3); // trigram cannot do anything under 3 characters
		const candidates = limit * 4;

		const rankings = [this.#rankedIds("chunks_words", wordsQuery, candidates)];
		if (longTerms.length > 0) {
			rankings.push(
				this.#rankedIds(
					"chunks_trigram",
					longTerms.map(quote).join(" OR "),
					candidates,
				),
			);
		}

		const scores = new Map<number, number>();
		for (const ids of rankings) {
			for (const [rank, id] of ids.entries()) {
				scores.set(id, (scores.get(id) ?? 0) + 1 / (RRF_K + rank + 1));
			}
		}
		const best = [...scores.entries()]
			.sort((a, b) => b[1] - a[1])
			.slice(0, limit);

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

	/** Whether a source is indexed and not expired (used as a cache, e.g. for fetched web pages). */
	hasSource(source: string): boolean {
		this.purgeExpired();
		return (
			this.#db.prepare("SELECT 1 FROM sources WHERE label = ?").get(source) !==
			undefined
		);
	}

	close(): void {
		this.#db.close();
	}

	#rankedIds(
		table: "chunks_words" | "chunks_trigram",
		match: string,
		limit: number,
	): number[] {
		const rows = this.#db
			.prepare(
				`SELECT rowid AS id FROM ${table} WHERE ${table} MATCH ? ORDER BY bm25(${table}) LIMIT ?`,
			)
			.all(match, limit) as { id: number }[];
		return rows.map((row) => Number(row.id));
	}

	#transaction(work: () => void): void {
		this.#db.exec("BEGIN");
		try {
			work();
			this.#db.exec("COMMIT");
		} catch (error) {
			this.#db.exec("ROLLBACK");
			throw error;
		}
	}
}
