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
		expires_at  INTEGER           -- NULL : ne périme jamais
	);

	CREATE TABLE IF NOT EXISTS chunks (
		id         INTEGER PRIMARY KEY,
		source_id  INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
		title      TEXT NOT NULL,
		body       TEXT NOT NULL
	);

	-- Deux index plein texte sur les mêmes morceaux (même rowid que chunks.id) :
	-- « words » comprend les mots (racines anglaises), « trigram » retrouve les bouts
	-- d'identifiants de code (noms de fonctions, chemins) que la racinisation abîme.
	CREATE VIRTUAL TABLE IF NOT EXISTS chunks_words USING fts5(title, body, tokenize = 'porter unicode61');
	CREATE VIRTUAL TABLE IF NOT EXISTS chunks_trigram USING fts5(title, body, tokenize = 'trigram');

	CREATE TRIGGER IF NOT EXISTS chunks_after_delete AFTER DELETE ON chunks BEGIN
		DELETE FROM chunks_words WHERE rowid = old.id;
		DELETE FROM chunks_trigram WHERE rowid = old.id;
	END;
`;

/** Constante de la fusion RRF : score = somme de 1 / (RRF_K + rang). 60 est la valeur usuelle. */
const RRF_K = 60;

/** Base de connaissances locale : indexe du texte et le retrouve par recherche plein texte classée. */
export class Store {
	readonly #db: DatabaseSync;

	/** @param path chemin du fichier SQLite, ou ":memory:" pour une base jetable. */
	constructor(path: string) {
		if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
		this.#db = new DatabaseSync(path);
		try {
			this.#db.exec(SCHEMA);
		} catch (error) {
			throw new Error(
				`Impossible de créer l'index (SQLite sans FTS5 ?) : ${error}`,
			);
		}
	}

	/** Indexe un texte sous un nom de source. Réindexer la même source remplace l'ancienne version. */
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

	/** Cherche dans tout l'index et renvoie les meilleurs morceaux, du plus pertinent au moins pertinent. */
	search(query: string, limit = 5): SearchResult[] {
		this.purgeExpired();
		const terms = query.match(/[\p{L}\p{N}_]+/gu) ?? [];
		if (terms.length === 0) return [];

		// Chaque terme est mis entre guillemets pour que la syntaxe FTS5 (AND, NEAR, *…) ne soit jamais interprétée.
		const quote = (t: string) => `"${t}"`;
		const wordsQuery = terms.map(quote).join(" OR ");
		const longTerms = terms.filter((t) => t.length >= 3); // le trigram ne sait rien faire sous 3 caractères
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

	/** Supprime les sources dont la durée de vie est dépassée. */
	purgeExpired(now = Date.now()): void {
		this.#db
			.prepare(
				"DELETE FROM sources WHERE expires_at IS NOT NULL AND expires_at <= ?",
			)
			.run(now);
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
