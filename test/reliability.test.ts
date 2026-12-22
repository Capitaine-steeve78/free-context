// Several sessions at once: another process holds the database while one opens or writes it.
// Each must wait its turn, never fail with "database is locked" or see half a schema.
import { spawn } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CodeGraph } from "../src/code/graph.js";
import { localDeps } from "../src/commands.js";
import { openRepairable } from "../src/core/database.js";
import { SessionLog } from "../src/core/session.js";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { ActivityLog } from "../src/gateway/activity.js";
import { UserStore } from "../src/gateway/team.js";
import { hookFailed, indexPending, processHook } from "../src/hook-runner.js";
import { createServer } from "../src/server.js";
import { connect } from "./helpers.js";

/** Another process takes the write lock of `path` for `ms`; resolves once it holds it. */
function holdLock(path: string, ms: number): Promise<void> {
	const script = `
		const { DatabaseSync } = require("node:sqlite");
		const db = new DatabaseSync(process.argv[1]);
		db.exec("PRAGMA journal_mode = WAL; BEGIN EXCLUSIVE; CREATE TABLE IF NOT EXISTS held (x)");
		console.log("held");
		setTimeout(() => db.exec("COMMIT"), Number(process.argv[2]));`;
	const child = spawn(process.execPath, ["-e", script, path, String(ms)]);
	return new Promise((resolve, reject) => {
		child.stdout.once("data", () => resolve());
		child.once("error", reject);
		child.once("exit", (code) => code && reject(new Error(`exit ${code}`)));
	});
}

const fresh = () =>
	join(mkdtempSync(join(tmpdir(), "free-context-lock-")), "db.sqlite");

describe("a database another process holds", () => {
	const opens: [string, (path: string) => unknown][] = [
		["the index", (p) => new Store(p).index("a", "# A\nbody")],
		["the statistics", (p) => new Stats(p).record("ctx_execute", 10, 1)],
		["the session journal", (p) => new SessionLog(p)],
		["the code graph", (p) => new CodeGraph(p)],
		["the gateway activity", (p) => new ActivityLog(p)],
		["the team accounts", (p) => new UserStore(p).list()],
	];
	for (const [name, open] of opens)
		it(`waits to open and write ${name}`, async () => {
			const path = fresh();
			await holdLock(path, 1500);
			expect(() => open(path)).not.toThrow();
		}, 20_000);

	it("an index opened meanwhile is searchable at once", async () => {
		const path = fresh();
		await holdLock(path, 1500);
		const store = new Store(path);
		expect(store.search("anything")).toEqual([]);
	}, 20_000);
});

describe("a damaged database or a data folder that cannot be written", () => {
	it("keeps a damaged index aside, starts again with a new one and says so", () => {
		const dir = mkdtempSync(join(tmpdir(), "free-context-damaged-"));
		const path = join(dir, "index.sqlite");
		writeFileSync(
			path,
			"this is not a database, it was cut in the middle of a write",
		);
		const problems: string[] = [];
		const store = openRepairable(path, (p) => new Store(p), problems);
		store.index("a", "# A\nthe walrus");
		expect(store.search("walrus")).toHaveLength(1);
		const aside = readdirSync(dir).filter((f) => f.includes(".damaged-"));
		expect(aside).toHaveLength(1);
		expect(readFileSync(join(dir, aside[0] ?? ""), "utf8")).toContain(
			"cut in the middle",
		);
		expect(problems.join()).toContain("damaged");
	});

	it("works in memory, and says so, when the folder cannot be written", () => {
		const dir = mkdtempSync(join(tmpdir(), "free-context-unwritable-"));
		writeFileSync(join(dir, "data"), "a file where the data folder should be");
		const problems: string[] = [];
		const store = openRepairable(
			join(dir, "data", "index.sqlite"),
			(p) => new Store(p),
			problems,
		);
		store.index("a", "# A\nthe walrus");
		expect(store.search("walrus")).toHaveLength(1);
		expect(problems.join()).toContain("Cannot write");
	});

	it("the MCP server still starts, with every tool, and tells the agent", async () => {
		const dir = mkdtempSync(join(tmpdir(), "free-context-unwritable-"));
		writeFileSync(join(dir, "data"), "not a folder");
		const deps = localDeps(join(dir, "data"));
		const client = await connect(createServer(deps));
		const { tools } = await client.listTools();
		expect(tools.map((t) => t.name)).toContain("ctx_search");
		expect(client.getInstructions()).toContain("Cannot write");
	});
});

describe("hooks with a damaged database or a bad input", () => {
	const damagedDataDir = () => {
		const dataDir = mkdtempSync(join(tmpdir(), "free-context-hook-"));
		for (const file of ["sessions.sqlite", "index.sqlite", "stats.sqlite"])
			writeFileSync(join(dataDir, file), "damaged");
		return dataDir;
	};
	const hook = (event: string, tool: string, input: object, more = {}) => ({
		hook_event_name: event,
		session_id: "s",
		transcript_path: "",
		cwd: tmpdir(),
		tool_name: tool,
		tool_input: input,
		...more,
	});

	it("let the agent go on: a long output passes as it is, and the error is logged", () => {
		const dataDir = damagedDataDir();
		const big = "line\n".repeat(20_000);
		const output = processHook(
			"claude-code",
			hook(
				"PostToolUse",
				"Bash",
				{ command: "npm test" },
				{
					tool_response: {
						stdout: big,
						stderr: "",
						interrupted: false,
						isImage: false,
					},
				},
			),
			{ dataDir },
		);
		expect(output).toBeUndefined();
		expect(readFileSync(join(dataDir, "hook-errors.log"), "utf8")).toContain(
			"sessions.sqlite",
		);
	});

	it("still refuse what Protect forbids", () => {
		const output = processHook(
			"claude-code",
			hook("PreToolUse", "Bash", { command: "rm -rf /" }),
			{ dataDir: damagedDataDir() },
		);
		expect(output).toContain("deny");
	});

	it("an error lets the agent go on, except before a tool call: there it refuses", () => {
		const dataDir = mkdtempSync(join(tmpdir(), "free-context-hook-"));
		const error = new Error("boom");
		expect(hookFailed(error, "not json", "claude-code", dataDir)).toBe(0);
		expect(
			hookFailed(
				error,
				hook("PostToolUse", "Bash", { command: "ls" }),
				"claude-code",
				dataDir,
			),
		).toBe(0);
		expect(
			hookFailed(
				error,
				hook("PreToolUse", "Bash", { command: "ls" }),
				"claude-code",
				dataDir,
			),
		).toBe(2);
		expect(readFileSync(join(dataDir, "hook-errors.log"), "utf8")).toContain(
			"boom",
		);
	});
});

describe("a very long shell output", () => {
	it("is answered at once and indexed after, by another process", () => {
		const dataDir = mkdtempSync(join(tmpdir(), "free-context-big-"));
		const big = `${"x".repeat(80)}\n`.repeat(40_000) + "FAIL the needle\n";
		const later: [string, string][] = [];
		const output = processHook(
			"claude-code",
			{
				hook_event_name: "PostToolUse",
				session_id: "s",
				transcript_path: "",
				cwd: tmpdir(),
				tool_name: "Bash",
				tool_input: { command: "cat big.log" },
				tool_response: {
					stdout: big,
					stderr: "",
					interrupted: false,
					isImage: false,
				},
			},
			{ dataDir, indexLater: (source, text) => later.push([source, text]) },
		);
		const shown: string = JSON.parse(output ?? "{}").hookSpecificOutput
			.updatedToolOutput.stdout;
		expect(shown).toContain("being indexed");
		expect(shown).toContain("FAIL the needle");
		expect(later).toHaveLength(1);
		const [source, text] = later[0] ?? ["", ""];
		expect(text).toContain("$ cat big.log");

		// What the other process does: index it, then delete the waiting file.
		const file = join(dataDir, "pending", "out.txt");
		mkdirSync(join(dataDir, "pending"));
		writeFileSync(file, `${source}\n${text}`);
		indexPending(dataDir, file);
		expect(existsSync(file)).toBe(false);
		const store = new Store(join(dataDir, "index.sqlite"));
		expect(store.search("needle", 1, undefined, source)[0]?.body).toContain(
			"FAIL the needle",
		);
		store.close();
	});
});

describe("index-pending", () => {
	it("refuses a file outside the pending folder, and leaves it", async () => {
		const { indexPending } = await import("../src/hook-runner.js");
		const dir = mkdtempSync(join(tmpdir(), "fc-pending-"));
		const other = join(dir, "notes.txt");
		writeFileSync(other, "x\nkeep me");
		expect(() => indexPending(join(dir, "data"), other)).toThrow(
			"Not a pending output",
		);
		expect(existsSync(other)).toBe(true);
	});
});
