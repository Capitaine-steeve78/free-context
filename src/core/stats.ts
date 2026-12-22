import type { DatabaseSync } from "node:sqlite";
import { openDatabase } from "./database.js";

export interface ToolStats {
	calls: number;
	/** Bytes produced by the tool (raw output). */
	rawBytes: number;
	/** Bytes actually returned into the agent's context. */
	returnedBytes: number;
}

/** Context-savings counters for the current session (in memory). */
export class Stats {
	readonly #byTool = new Map<string, ToolStats>();
	readonly #db: DatabaseSync | undefined;
	readonly #members = new Map<string, Stats>();

	/**
	 * @param path optional SQLite file where every call is also kept, for the dashboard (idea 11),
	 *   or the database of the Stats this one is a member's view of.
	 * @param user on a team server, the member whose calls these are ("" elsewhere).
	 */
	constructor(
		path?: string | DatabaseSync,
		readonly user = "",
	) {
		if (path === undefined || typeof path !== "string") {
			this.#db = path;
			return;
		}
		this.#db = openDatabase(path);
		this.#db.exec(`
			PRAGMA journal_mode = WAL;
			CREATE TABLE IF NOT EXISTS tool_calls (
				at              INTEGER NOT NULL,
				tool            TEXT NOT NULL,
				raw_bytes       INTEGER NOT NULL,
				returned_bytes  INTEGER NOT NULL,
				user            TEXT NOT NULL DEFAULT ''
			);`);
		// Files made before calls had a member: the column is added, their calls stay unassigned.
		const columns = this.#db.prepare("PRAGMA table_info(tool_calls)").all();
		if (!columns.some((c) => c.name === "user"))
			this.#db.exec(
				"ALTER TABLE tool_calls ADD COLUMN user TEXT NOT NULL DEFAULT ''",
			);
	}

	/** A team member's view: the same file, their calls filed under their name, their own summary. */
	forUser(user: string): Stats {
		let stats = this.#members.get(user);
		if (!stats) {
			stats = new Stats(this.#db, user);
			this.#members.set(user, stats);
		}
		return stats;
	}

	record(tool: string, rawBytes: number, returnedBytes: number): void {
		this.#db
			?.prepare(
				"INSERT INTO tool_calls (at, tool, raw_bytes, returned_bytes, user) VALUES (?, ?, ?, ?, ?)",
			)
			.run(Date.now(), tool, rawBytes, returnedBytes, this.user);
		const s = this.#byTool.get(tool) ?? {
			calls: 0,
			rawBytes: 0,
			returnedBytes: 0,
		};
		s.calls++;
		s.rawBytes += rawBytes;
		s.returnedBytes += returnedBytes;
		this.#byTool.set(tool, s);
	}

	close(): void {
		this.#db?.close();
	}

	summary() {
		const tools = Object.fromEntries(this.#byTool);
		let raw = 0;
		let returned = 0;
		for (const s of this.#byTool.values()) {
			raw += s.rawBytes;
			returned += s.returnedBytes;
		}
		const savedPercent =
			raw === 0 ? 0 : Math.round((1 - returned / raw) * 1000) / 10;
		// shortcut: 4 characters ≈ 1 token, replace with a real tokenizer if precision matters (idea 10).
		return {
			rawBytes: raw,
			returnedBytes: returned,
			savedPercent,
			estimatedTokensSaved: Math.round((raw - returned) / 4),
			tools,
		};
	}
}
