// Session continuity: we record what happens (requests, modified files, commands)
// so it can be recalled to the agent after it has compacted its context and lost the details.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Event } from "./events.js";

export type SessionEntry =
	| { kind: "prompt"; text: string }
	| { kind: "file_changed"; path: string }
	| { kind: "command"; command: string };

/** Events older than this are deleted when the journal is opened. */
const RETENTION_MS = 7 * 24 * 3_600_000;
/** Maximum size of a recorded entry (a prompt may contain a huge paste). */
const MAX_ENTRY_CHARS = 2000;

const SCHEMA = `
	CREATE TABLE IF NOT EXISTS session_events (
		id          INTEGER PRIMARY KEY,
		session_id  TEXT NOT NULL,
		at          INTEGER NOT NULL,
		entry       TEXT NOT NULL   -- SessionEntry as JSON
	);
	CREATE INDEX IF NOT EXISTS session_events_by_session ON session_events (session_id, id);
`;

export class SessionLog {
	readonly #db: DatabaseSync;

	/** @param path path of the SQLite file, or ":memory:" for a disposable journal. */
	constructor(path: string) {
		if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
		this.#db = new DatabaseSync(path);
		// Several hooks may write at the same time: WAL + short wait rather than a "database is locked" error.
		this.#db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 2000;");
		this.#db.exec(SCHEMA);
		this.#db
			.prepare("DELETE FROM session_events WHERE at < ?")
			.run(Date.now() - RETENTION_MS);
	}

	record(sessionId: string, entry: SessionEntry): void {
		this.#db
			.prepare(
				"INSERT INTO session_events (session_id, at, entry) VALUES (?, ?, ?)",
			)
			.run(sessionId, Date.now(), JSON.stringify(entry));
	}

	/** All entries of a session, from oldest to most recent. */
	entries(sessionId: string): SessionEntry[] {
		const rows = this.#db
			.prepare(
				"SELECT entry FROM session_events WHERE session_id = ? ORDER BY id",
			)
			.all(sessionId) as { entry: string }[];
		return rows.map((row) => JSON.parse(row.entry) as SessionEntry);
	}

	close(): void {
		this.#db.close();
	}
}

/** Records in the journal what is worth keeping from an agent event. */
export function recordEvent(log: SessionLog, event: Event): void {
	const cut = (text: string) => text.slice(0, MAX_ENTRY_CHARS);
	if (event.type === "user_prompt") {
		log.record(event.sessionId, { kind: "prompt", text: cut(event.prompt) });
	}
	if (event.type === "post_tool_use") {
		if (event.action.kind === "write_file")
			log.record(event.sessionId, {
				kind: "file_changed",
				path: event.action.path,
			});
		if (event.action.kind === "shell")
			log.record(event.sessionId, {
				kind: "command",
				command: cut(event.action.command),
			});
	}
}

/**
 * Builds the "Session Guide": a short reminder of the session, re-injected after a compaction.
 * Returns undefined if there is nothing to remind.
 */
export function buildSessionGuide(
	entries: SessionEntry[],
	maxChars = 3000,
): string | undefined {
	const prompts: string[] = [];
	const files: string[] = [];
	const commands: string[] = [];
	for (const entry of entries) {
		if (entry.kind === "prompt") prompts.push(entry.text);
		if (entry.kind === "file_changed") files.push(entry.path);
		if (entry.kind === "command") commands.push(entry.command);
	}
	if (prompts.length + files.length + commands.length === 0) return undefined;

	const oneLine = (text: string, max: number) => {
		const flat = text.replace(/\s+/g, " ").trim();
		return flat.length > max ? `${flat.slice(0, max)}…` : flat;
	};
	// Files: without duplicates, most recently modified first.
	const recentFiles = [...new Set(files.reverse())].slice(0, 20);

	const sections = [
		"# Session Guide (Free-Context)",
		"Your context has just been compacted. Here is a reminder of what happened before, so you can resume without losing anything.",
	];
	if (prompts.length > 0) {
		sections.push(
			"## Latest user requests",
			...prompts.slice(-3).map((p) => `- ${oneLine(p, 300)}`),
		);
	}
	if (recentFiles.length > 0)
		sections.push("## Modified files", ...recentFiles.map((f) => `- ${f}`));
	if (commands.length > 0) {
		sections.push(
			"## Latest commands",
			...commands.slice(-10).map((c) => `- \`${oneLine(c, 200)}\``),
		);
	}

	const guide = sections.join("\n");
	return guide.length > maxChars ? `${guide.slice(0, maxChars)}\n…` : guide;
}
