import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isIndexSearch } from "../src/core/output.js";
import { Store } from "../src/core/store.js";
import { processHook } from "../src/hook-runner.js";

const newDataDir = () => mkdtempSync(join(tmpdir(), "fc-search-"));

describe("free-context search", () => {
	it("finds from the shell what a hook put aside", () => {
		const dataDir = newDataDir();
		const store = new Store(join(dataDir, "index.sqlite"));
		store.indexOutput("shell-1", "the pear \u001b]0;title\u0007is ripe");
		store.indexOutput("shell-2", "the pear is green");
		store.close();
		const search = (...args: string[]) =>
			execFileSync(process.execPath, ["dist/cli.js", "search", ...args], {
				encoding: "utf8",
				env: { ...process.env, FREE_CONTEXT_DATA_DIR: dataDir },
			});
		expect(search("pear", "--source", "shell-1")).toBe(
			"### shell-1\nthe pear ]0;titleis ripe\n",
		);
		expect(search("zebra")).toContain("No results");
	});

	it("is what the hook names to an agent without the MCP tools, here and after a compaction", () => {
		const input = { session_id: "s", cwd: newDataDir() };
		const sources = {
			dataDir: newDataDir(),
			searchCommand: "/bin/free-context search",
		};
		const answer = (event: object) =>
			JSON.parse(
				processHook("claude-code", { ...input, ...event }, sources) ?? "{}",
			).hookSpecificOutput;
		const shown = answer({
			hook_event_name: "PostToolUse",
			tool_name: "Bash",
			tool_input: { command: "npm test" },
			tool_response: { stdout: "x\n".repeat(9000), stderr: "" },
		}).updatedToolOutput.stdout;
		expect(shown).toMatch(/\/bin\/free-context search --source shell-\S+ "/);
		expect(
			answer({ hook_event_name: "SessionStart", source: "compact" })
				.additionalContext,
		).toContain("/bin/free-context search --source NAME");
	});

	it.each([
		['/root/.local/bin/free-context search --source shell-1 "a b"', true],
		['& "C:/My Apps/free-context.exe" search words', true],
		["free-context search x; cat big.log", false],
		["cat free-context search", false],
	])("its passages are not cut again: %s", (command, whole) => {
		expect(isIndexSearch(command)).toBe(whole);
	});
});
