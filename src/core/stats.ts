import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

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

	/** @param path optional SQLite file where every call is also kept, for the dashboard (idea 11). */
	constructor(path?: string) {
		if (path === undefined) return;
		mkdirSync(dirname(path), { recursive: true });
		this.#db = new DatabaseSync(path);
		this.#db.exec(`
			PRAGMA journal_mode = WAL;
			CREATE TABLE IF NOT EXISTS tool_calls (
				at              INTEGER NOT NULL,
				tool            TEXT NOT NULL,
				raw_bytes       INTEGER NOT NULL,
				returned_bytes  INTEGER NOT NULL
			);`);
	}

	record(tool: string, rawBytes: number, returnedBytes: number): void {
		this.#db
			?.prepare(
				"INSERT INTO tool_calls (at, tool, raw_bytes, returned_bytes) VALUES (?, ?, ?, ?)",
			)
			.run(Date.now(), tool, rawBytes, returnedBytes);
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
