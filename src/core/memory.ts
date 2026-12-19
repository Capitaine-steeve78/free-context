// Project memory: short notes (decisions, conventions, build commands, known pitfalls)
// that the agent finds again from one session to the next.
// - "personal" scope: in the user's data folder, filed by project;
// - "team" scope: in the project's .free-context/memory.jsonl, meant to be committed with the code
//   so it is shared (and reviewed like the rest of the code).
// JSON Lines format (one note per line): readable and editable by hand.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { findSecret } from "./secrets.js";

export type MemoryScope = "personal" | "team";

export interface MemoryNote {
	id: string;
	scope: MemoryScope;
	text: string;
	createdAt: string;
}

/** Line stored in a file: the scope comes from the file, the project only exists on the personal side. */
interface StoredNote {
	id: string;
	text: string;
	createdAt: string;
	project?: string;
}

/** A note must stay short: it is a reminder, not a document (ctx_index is there for that). */
export const MAX_NOTE_CHARS = 1000;

/** Every personal note on this machine, all projects, newest first (for the dashboard). */
export function listPersonalNotes(
	dataDir: string,
): (MemoryNote & { project: string })[] {
	const file = join(dataDir, "memory.jsonl");
	if (!existsSync(file)) return [];
	return readFileSync(file, "utf8")
		.split("\n")
		.filter((line) => line.trim())
		.map((line) => {
			const n = JSON.parse(line) as StoredNote;
			return {
				id: n.id,
				scope: "personal" as const,
				text: n.text,
				createdAt: n.createdAt,
				project: n.project ?? "",
			};
		})
		.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export class Memory {
	readonly #files: Record<MemoryScope, string>;
	readonly #project: string;

	/**
	 * @param dataDir the user's data folder (personal memory)
	 * @param projectDir the project folder (team memory, and how personal memory is filed)
	 */
	constructor(dataDir: string, projectDir: string) {
		this.#project = resolve(projectDir);
		this.#files = {
			personal: join(dataDir, "memory.jsonl"),
			team: join(projectDir, ".free-context", "memory.jsonl"),
		};
	}

	/** Saves a note. Refuses empty notes, notes that are too long, and notes containing a secret. */
	save(text: string, scope: MemoryScope): MemoryNote {
		const clean = text.trim();
		if (!clean) throw new Error("The note is empty.");
		if (clean.length > MAX_NOTE_CHARS) {
			throw new Error(
				`Note too long (${clean.length} characters, maximum ${MAX_NOTE_CHARS}). For long text, use ctx_index.`,
			);
		}
		const secret = findSecret(clean);
		if (secret)
			throw new Error(
				`Note refused: it seems to contain a secret (${secret}). Remove it before saving.`,
			);

		const stored: StoredNote = {
			id: randomUUID().slice(0, 8),
			text: clean,
			createdAt: new Date().toISOString(),
		};
		if (scope === "personal") stored.project = this.#project;
		this.#write(scope, [...this.#read(scope), stored]);
		return {
			id: stored.id,
			scope,
			text: stored.text,
			createdAt: stored.createdAt,
		};
	}

	/** Notes of this project, newest first. Without a scope: both scopes. */
	list(scope?: MemoryScope): MemoryNote[] {
		const scopes: MemoryScope[] = scope ? [scope] : ["team", "personal"];
		const notes = scopes.flatMap((s) =>
			this.#read(s)
				.filter((n) => s === "team" || n.project === this.#project)
				.map((n) => ({
					id: n.id,
					scope: s,
					text: n.text,
					createdAt: n.createdAt,
				})),
		);
		return notes.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
	}

	/** Deletes a note of this project. Returns false if it does not exist. */
	delete(id: string, scope: MemoryScope): boolean {
		const notes = this.#read(scope);
		const kept = notes.filter(
			(n) =>
				!(n.id === id && (scope === "team" || n.project === this.#project)),
		);
		if (kept.length === notes.length) return false;
		this.#write(scope, kept);
		return true;
	}

	/** Full-text search in this project's notes, ranked by relevance. */
	search(query: string, limit = 5): MemoryNote[] {
		const notes = this.list();
		const terms = query.match(/[\p{L}\p{N}_]+/gu) ?? [];
		if (notes.length === 0 || terms.length === 0) return [];

		// Notes are few: a small in-memory FTS5 index is built for each search.
		const db = new DatabaseSync(":memory:");
		try {
			db.exec(
				"CREATE VIRTUAL TABLE notes USING fts5(text, tokenize = 'porter unicode61')",
			);
			const insert = db.prepare(
				"INSERT INTO notes (rowid, text) VALUES (?, ?)",
			);
			for (const [index, note] of notes.entries()) insert.run(index, note.text);
			const rows = db
				.prepare(
					"SELECT rowid AS i FROM notes WHERE notes MATCH ? ORDER BY bm25(notes) LIMIT ?",
				)
				.all(terms.map((t) => `"${t}"`).join(" OR "), limit) as { i: number }[];
			return rows.map((row) => notes[Number(row.i)] as MemoryNote);
		} finally {
			db.close();
		}
	}

	/** Summary injected when a session starts: the newest notes, within a size budget. */
	summary(maxChars = 1500): string | undefined {
		const lines: string[] = [];
		let size = 0;
		for (const note of this.list()) {
			const line = `- ${note.text.replace(/\s+/g, " ")}${note.scope === "team" ? " (team)" : ""}`;
			if (size + line.length > maxChars) break;
			lines.push(line);
			size += line.length;
		}
		if (lines.length === 0) return undefined;
		return [
			"# Project memory (Free-Context)",
			...lines,
			"Details: memory_search. New note: memory_save.",
		].join("\n");
	}

	#read(scope: MemoryScope): StoredNote[] {
		const file = this.#files[scope];
		if (!existsSync(file)) return [];
		return readFileSync(file, "utf8")
			.split("\n")
			.filter((line) => line.trim())
			.map((line) => JSON.parse(line) as StoredNote);
	}

	#write(scope: MemoryScope, notes: StoredNote[]): void {
		const file = this.#files[scope];
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, notes.map((n) => `${JSON.stringify(n)}\n`).join(""));
	}
}
