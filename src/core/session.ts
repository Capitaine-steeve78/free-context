// Session continuity: we record what happens (requests, modified files, commands)
// so it can be recalled to the agent after it has compacted its context and lost the details.
import type { DatabaseSync } from "node:sqlite";
import { openDatabase } from "./database.js";
import type { Event } from "./events.js";
import { howToSearch } from "./output.js";

export type SessionEntry =
	| { kind: "prompt"; text: string }
	| { kind: "file_changed"; path: string }
	| { kind: "command"; command: string }
	/** A long shell output that went to the index, under this source. */
	| { kind: "long_output"; source: string; command: string }
	/** The person was told that the session is heavy. */
	| { kind: "alert"; tokens: number }
	| { kind: "compacted" };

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
		this.#db = openDatabase(path, (db) => db.exec(SCHEMA));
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
	if (event.type === "session_start" && event.source === "compact")
		log.record(event.sessionId, { kind: "compacted" });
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

/** What the agent's own summary must not lose: the instructions it gets when it compacts. */
export const KEEP_WHEN_COMPACTING =
	"Keep in the summary, word for word when short: the user's goal, decisions, rules and refusals; " +
	"what is done and checked, what is not; what failed and why; the files changed; the exact next step.";

/**
 * The advice to compact a session that has become heavy, or undefined. Rare: once past `limit`
 * tokens, then once for each `limit` more, and again from the start after a compaction.
 */
export function sessionAlert(
	log: SessionLog,
	sessionId: string,
	tokens: number | undefined,
	limit: number,
): string | undefined {
	if (tokens === undefined || limit === 0 || tokens < limit) return undefined;
	const last = log
		.entries(sessionId)
		.findLast((e) => e.kind === "alert" || e.kind === "compacted");
	if (last?.kind === "alert" && tokens < last.tokens + limit) return undefined;
	log.record(sessionId, { kind: "alert", tokens });
	return (
		`Free-Context: this session holds about ${Math.round(tokens / 1000)},000 tokens, read again at each step. ` +
		"At a good stopping point, type /compact to go on with a lighter one: your requests, the files changed " +
		"and the long outputs are recalled to the agent afterwards. For another subject, /clear."
	);
}

/** Commands that only look at something: not worth recalling. */
const ONLY_LOOKS =
	/^\s*(?:ls|cat|head|tail|grep|rg|find|wc|pwd|sed -n|git (?:status|diff|log|show))\b[^;&|>]*$/;

/**
 * Builds the "Session Guide": a reminder of the session, re-injected after a compaction, the most
 * important first. Returns undefined if there is nothing to remind.
 */
export function buildSessionGuide(
	entries: SessionEntry[],
	searchCommand?: string,
	maxChars = 6000,
): string | undefined {
	const prompts: string[] = [];
	const files: string[] = [];
	const commands: string[] = [];
	const outputs: string[] = [];
	const oneLine = (text: string, max: number) => {
		const flat = text.replace(/\s+/g, " ").trim();
		return flat.length > max ? `${flat.slice(0, max)}…` : flat;
	};
	for (const entry of entries) {
		if (entry.kind === "prompt") prompts.push(entry.text);
		if (entry.kind === "file_changed") files.push(entry.path);
		if (entry.kind === "command" && !ONLY_LOOKS.test(entry.command))
			commands.push(`\`${oneLine(entry.command, 200)}\``);
		if (entry.kind === "long_output")
			outputs.push(`${entry.source}: \`${oneLine(entry.command, 100)}\``);
	}

	/** The last ones, without duplicates, most recent first. */
	const recent = (items: string[], count: number) =>
		[...new Set(items.toReversed())].slice(0, count);
	const sections: [title: string, items: string[]][] = [
		[
			"First user request",
			prompts.length > 8 ? [oneLine(prompts[0] ?? "", 600)] : [],
		],
		[
			"Latest user requests, oldest first",
			prompts.slice(-8).map((p) => oneLine(p, 400)),
		],
		[
			"Long outputs still searchable for 24 hours",
			outputs.length > 0
				? [
						`With the name in front of the command, ${howToSearch("NAME", searchCommand)}`,
						...recent(outputs, 6),
					]
				: [],
		],
		["Modified files, latest first", recent(files, 20)],
		["Commands run, latest first", recent(commands, 10)],
	];
	const filled = sections.filter(([, items]) => items.length > 0);
	if (filled.length === 0) return undefined;

	const guide = [
		"# Session Guide (Free-Context)",
		"Your context has just been compacted. Here is a reminder of what happened before, so you can resume without losing anything.",
		...filled.flatMap(([title, items]) => [
			`## ${title}`,
			...items.map((item) => `- ${item}`),
		]),
	].join("\n");
	return guide.length > maxChars ? `${guide.slice(0, maxChars)}\n…` : guide;
}
