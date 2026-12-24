import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { withWholeOutput } from "../src/adapters/claude-code-output.js";
import type { Event, ToolAction } from "../src/core/events.js";
import { handleEvent } from "../src/core/hooks.js";
import { Store } from "../src/core/store.js";
import { processHook } from "../src/hook-runner.js";

const dir = mkdtempSync(join(tmpdir(), "free-context-hooks-"));
writeFileSync(join(dir, "gros.log"), "x".repeat(60_000));
writeFileSync(join(dir, "petit.txt"), "bonjour");
writeFileSync(join(dir, "capture.png"), "x".repeat(60_000));

function preToolUse(action: ToolAction): Event {
	return {
		type: "pre_tool_use",
		sessionId: "s",
		cwd: dir,
		tool: "t",
		args: {},
		action,
	};
}

describe("interception rules", () => {
	it("blocks a full read of a large file and suggests ctx_index", () => {
		const decision = handleEvent(
			preToolUse({
				kind: "read_file",
				path: join(dir, "gros.log"),
				partial: false,
			}),
		);
		expect(decision).toMatchObject({
			type: "deny",
			message: expect.stringContaining("ctx_index"),
		});
	});

	it("lets a large image through: it cannot be indexed as text", () => {
		const decision = handleEvent(
			preToolUse({
				kind: "read_file",
				path: join(dir, "capture.png"),
				partial: false,
			}),
		);
		expect(decision).toEqual({ type: "allow" });
	});

	it("lets a partial read through", () => {
		const decision = handleEvent(
			preToolUse({
				kind: "read_file",
				path: join(dir, "gros.log"),
				partial: true,
			}),
		);
		expect(decision.type).toBe("allow");
	});

	it("lets a small file or a missing file through", () => {
		expect(
			handleEvent(
				preToolUse({ kind: "read_file", path: "petit.txt", partial: false }),
			).type,
		).toBe("allow");
		expect(
			handleEvent(
				preToolUse({ kind: "read_file", path: "absent.txt", partial: false }),
			).type,
		).toBe("allow");
	});

	it.each(["cat gros.log", 'type "gros.log"', "Get-Content gros.log"])(
		"blocks '%s' on a large file",
		(command) => {
			expect(handleEvent(preToolUse({ kind: "shell", command })).type).toBe(
				"deny",
			);
		},
	);

	it.each(["cat gros.log | head", "grep x gros.log", "cat petit.txt"])(
		"lets '%s' through",
		(command) => {
			expect(handleEvent(preToolUse({ kind: "shell", command })).type).toBe(
				"allow",
			);
		},
	);
});

describe("long shell outputs", () => {
	const bash = (stdout: string, command = "npm test") => ({
		hook_event_name: "PostToolUse",
		session_id: "s",
		transcript_path: "",
		cwd: dir,
		tool_name: "Bash",
		tool_input: { command },
		tool_response: { stdout, stderr: "", interrupted: false, isImage: false },
	});

	it("go to the index; the agent sees the start, the end and the problems", () => {
		const dataDir = mkdtempSync(join(tmpdir(), "free-context-out-"));
		const lines = Array.from({ length: 2000 }, (_, i) => `ok test ${i}`);
		lines[1000] = "FAIL needle-in-the-middle";
		const raw = processHook("claude-code", bash(lines.join("\n")), { dataDir });
		const output = JSON.parse(raw ?? "{}").hookSpecificOutput;
		expect(output.hookEventName).toBe("PostToolUse");
		const shown: string = output.updatedToolOutput.stdout;
		expect(output.updatedToolOutput.interrupted).toBe(false);
		expect(shown).toContain("ok test 0");
		expect(shown).toContain("ok test 1999");
		expect(shown).toContain("FAIL needle-in-the-middle");
		expect(shown.length).toBeLessThan(5000);

		const source = /indexed as '([^']+)'/.exec(shown)?.[1] ?? "";
		const store = new Store(join(dataDir, "index.sqlite"));
		expect(store.search("needle", 1, undefined, source)[0]?.body).toContain(
			"needle-in-the-middle",
		);
		store.close();
		const stats = new DatabaseSync(join(dataDir, "stats.sqlite"));
		expect(stats.prepare("SELECT tool FROM tool_calls").get()).toEqual({
			tool: "Bash (hook)",
		});
		stats.close();
	});

	it.each([
		["cat src/a.ts src/b.ts", true],
		["cd /p && sed -n 1,400p src/a.ts; cat src/b.ts", true],
		["cat build.log", false],
		["cat src/a.ts 2>/dev/null; grep -n 'a|b;c' src/b.ts | head -20", true],
		["Get-Content src/a.ts; Select-String foo src/b.ts", true],
		["cat src/a.ts | sh", false],
		["cat $(ls)", false],
		["grep -rn x src", false],
		["cat src/a.ts && npm test", false],
	])("source files shown by '%s' come through: %s", (command, whole) => {
		const dataDir = mkdtempSync(join(tmpdir(), "free-context-out-"));
		const run = (bytes: number) =>
			processHook("claude-code", bash("x".repeat(bytes), command), { dataDir });
		expect(run(30_000) === undefined).toBe(whole);
		// Past the size a file may be read at, it goes to the index like any output.
		expect(run(60_000)).toBeDefined();
	});

	it("are indexed whole when Claude Code cut them, and shown in its 2 KB preview", () => {
		const dataDir = mkdtempSync(join(tmpdir(), "free-context-out-"));
		const file = join(dataDir, "whole.txt");
		const lines = Array.from({ length: 9000 }, (_, i) => `ok test ${i}`);
		lines[8000] = "FAIL needle-past-the-cut";
		writeFileSync(file, lines.join("\n"));
		const input = bash(lines.join("\n").slice(0, 30_000));
		Object.assign(input.tool_response, { persistedOutputPath: file });

		const raw = processHook("claude-code", withWholeOutput(input), { dataDir });
		const shown: string = JSON.parse(raw ?? "{}").hookSpecificOutput
			.updatedToolOutput.stdout;
		const preview = shown.slice(0, 2000);
		expect(preview).toContain("FAIL needle-past-the-cut");
		expect(preview).toContain("ok test 8999");

		// Gone, or too big: what Claude Code gave.
		const cut = /ok test 0[\s\S]*cut here by Claude Code/;
		const stdout = (max?: number) =>
			(withWholeOutput(input, max) as typeof input).tool_response.stdout;
		expect(stdout(10)).toMatch(cut);
		Object.assign(input.tool_response, { persistedOutputPath: `${file}.no` });
		expect(stdout()).toMatch(cut);
	});

	it("are kept out for PowerShell too, the main shell on Windows", () => {
		const dataDir = mkdtempSync(join(tmpdir(), "free-context-out-"));
		const input = { ...bash("x".repeat(20_000)), tool_name: "PowerShell" };
		expect(processHook("claude-code", input, { dataDir })).toContain(
			"this output is 20000 bytes",
		);
		const before = {
			...bash("", "Remove-Item -Recurse -Force ~"),
			tool_name: "PowerShell",
			hook_event_name: "PreToolUse",
		};
		expect(processHook("claude-code", before, { dataDir })).toContain("deny");
	});

	it("leave a short output alone", () => {
		const dataDir = mkdtempSync(join(tmpdir(), "free-context-out-"));
		expect(
			processHook("claude-code", bash("all good"), { dataDir }),
		).toBeUndefined();
	});
});
