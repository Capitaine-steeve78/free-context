import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	addCommand,
	COMMAND_SKILL,
	commandFile,
	removeCommand,
} from "../src/adapters/claude-code-command.js";
import {
	addHooks,
	choosePermissions,
	refresh,
	removeHooks,
	updateSettingsFile,
} from "../src/adapters/claude-code-install.js";
import {
	PERMISSIONS,
	setPermissions,
} from "../src/adapters/claude-code-permissions.js";
import { CodeGraph } from "../src/code/graph.js";
import { Memory } from "../src/core/memory.js";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { createServer } from "../src/server.js";
import { connect } from "./helpers.js";

const command = ["node", "/opt/free-context/dist/cli.js"];
const otherHook = {
	matcher: "Write",
	hooks: [{ type: "command", command: "mon-script.sh" }],
};

describe("installation in Claude Code", () => {
	it("adds the PreToolUse hook while keeping existing settings", () => {
		const settings = addHooks(
			{ model: "opus", hooks: { PreToolUse: [otherHook] } },
			command,
		);
		expect(settings.model).toBe("opus");
		expect(settings.hooks?.PreToolUse).toHaveLength(2);
		// Without a shell: PowerShell does not run a quoted path.
		expect(settings.hooks?.PreToolUse?.[1]?.hooks[0]).toMatchObject({
			command: "node",
			args: ["/opt/free-context/dist/cli.js", "hook", "--agent", "claude-code"],
		});
	});

	it("does not create a duplicate when installing twice", () => {
		const twice = addHooks(addHooks({}, command), command);
		expect(twice.hooks?.PreToolUse).toHaveLength(1);
		expect(Object.keys(twice.hooks ?? {})).toEqual([
			"PreToolUse",
			"UserPromptSubmit",
			"PostToolUse",
			"PreCompact",
			"SessionStart",
		]);
	});

	it("replaces the hooks of v0.9.6 and older, all in one line", () => {
		const old = {
			type: "command",
			command: '"C:\\free-context.exe" hook --agent claude-code',
		};
		expect(
			addHooks({ hooks: { PreToolUse: [{ hooks: [old] }] } }, command),
		).toEqual(addHooks({}, command));
	});

	it("are brought up to date after an update, only those that start this program", () => {
		const file = join(
			mkdtempSync(join(tmpdir(), "free-context-refresh-")),
			"settings.json",
		);
		const exe = "C:\\Some Folder\\free-context.exe";
		const old = {
			matcher: "Bash",
			hooks: [
				{ type: "command", command: `"${exe}" hook --agent claude-code` },
			],
		};
		const write = (settings: object) =>
			writeFileSync(file, JSON.stringify(settings));
		const read = () => JSON.parse(readFileSync(file, "utf8"));

		write({ hooks: { PreToolUse: [old, otherHook] } });
		expect(refresh(["D:\\another\\free-context.exe"], file)).toBe(false);
		expect(refresh([exe], file)).toBe(true);
		expect(read()).toEqual(
			addHooks({ hooks: { PreToolUse: [otherHook] } }, [exe]),
		);
		expect(refresh([exe], file)).toBe(false);
		// Not installed, or removed: nothing is added.
		write({ hooks: { PreToolUse: [otherHook] } });
		expect(refresh([exe], file)).toBe(false);
	});

	it("uninstalls without touching other hooks", () => {
		const restored = removeHooks(
			addHooks({ hooks: { PreToolUse: [otherHook] } }, command),
		);
		expect(restored).toEqual({ hooks: { PreToolUse: [otherHook] } });
		expect(removeHooks(addHooks({}, command))).toEqual({});
	});

	it("keeps a copy of the original before the first change", () => {
		const file = join(
			mkdtempSync(join(tmpdir(), "free-context-install-")),
			"settings.json",
		);
		writeFileSync(file, '{ "model": "opus" }');
		updateSettingsFile(file, (s) => addHooks(s, command));
		updateSettingsFile(file, removeHooks);
		expect(readFileSync(`${file}.free-context.bak`, "utf8")).toBe(
			'{ "model": "opus" }',
		);
		expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ model: "opus" });
	});

	it("creates settings.json if it does not exist", () => {
		const file = join(
			mkdtempSync(join(tmpdir(), "free-context-install-")),
			".claude",
			"settings.json",
		);
		updateSettingsFile(file, (s) => addHooks(s, command));
		expect(existsSync(file)).toBe(true);
	});
});

describe("tools Claude Code may use without asking", () => {
	const rule = (tool: string) => `mcp__free-context__${tool}`;

	it("only allows what the person chose, and gives the settings back", () => {
		const mine = {
			model: "opus",
			permissions: { allow: ["Bash(ls:*)"], deny: [rule("ctx_execute")] },
		};
		const read = setPermissions(mine, "read").permissions?.allow;
		expect(read).toContain("Bash(ls:*)");
		expect(read).toContain(rule("code_context"));
		expect(read).not.toContain(rule("ctx_execute"));
		const run = setPermissions(mine, "run");
		expect(run.permissions?.allow).toContain(rule("ctx_execute"));
		expect(run.permissions).toMatchObject({ deny: [rule("ctx_execute")] });
		// Back to asking: scripts are no longer allowed, and nothing of ours is left.
		expect(setPermissions(run, "ask")).toEqual(mine);
		expect(setPermissions(setPermissions({}, "run"), "ask")).toEqual({});
	});

	it("never covers a tool that changes something, unless it runs a script", async () => {
		const deps = {
			stats: new Stats(),
			store: new Store(":memory:"),
			dataDir: mkdtempSync(join(tmpdir(), "free-context-tools-")),
			code: new CodeGraph(":memory:"),
			memory: new Memory(tmpdir(), tmpdir()),
		};
		const { tools } = await (await connect(createServer(deps))).listTools();
		const readOnly = tools
			.filter((t) => t.annotations?.readOnlyHint)
			.map((t) => t.name);
		expect(PERMISSIONS.read.tools).toEqual(readOnly.sort());
		expect(PERMISSIONS.run.tools).toEqual([
			...PERMISSIONS.read.tools,
			"ctx_execute",
			"ctx_batch_execute",
		]);
	});
});

const answers: string[] = [];
vi.mock("node:readline/promises", () => ({
	createInterface: () => ({
		question: async () => answers.shift() ?? "",
		close: () => {},
	}),
}));

describe("free-context permissions", () => {
	/** The tools allowed after `choice`, on a machine that isolates nothing. */
	async function allowedAfter(choice: string, terminal: boolean) {
		const home = mkdtempSync(join(tmpdir(), "free-context-home-"));
		writeFileSync(join(home, "sandbox.json"), '{ "isolation": "off" }');
		for (const name of ["HOME", "USERPROFILE", "FREE_CONTEXT_DATA_DIR"])
			vi.stubEnv(name, home);
		for (const stream of [process.stdin, process.stdout])
			Object.defineProperty(stream, "isTTY", {
				value: terminal,
				configurable: true,
			});
		vi.spyOn(console, "log").mockReturnValue();
		vi.spyOn(console, "error").mockReturnValue();
		vi.spyOn(process, "exit").mockImplementation((code) => {
			throw new Error(`exit ${code}`);
		});
		await choosePermissions(choice);
		const file = join(home, ".claude", "settings.json");
		return existsSync(file)
			? JSON.parse(readFileSync(file, "utf8")).permissions.allow
			: [];
	}
	const terminal = [process.stdin.isTTY, process.stdout.isTTY];
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
		for (const [i, stream] of [process.stdin, process.stdout].entries())
			Object.defineProperty(stream, "isTTY", {
				value: terminal[i],
				configurable: true,
			});
	});

	it("allows more only from a terminal", async () => {
		await expect(allowedAfter("read", false)).rejects.toThrow("exit 2");
		await expect(allowedAfter("run", false)).rejects.toThrow("exit 2");
		expect(await allowedAfter("read", true)).not.toHaveLength(0);
	});

	it("asks twice before allowing scripts that nothing isolates", async () => {
		answers.push("", "yes");
		expect(await allowedAfter("run", true)).toEqual([]);
		expect(await allowedAfter("run", true)).toContain(
			"mcp__free-context__ctx_execute",
		);
	});
});

describe("the /free-context command", () => {
	const claudeDir = () => mkdtempSync(join(tmpdir(), "free-context-cmd-"));

	it("is added, updated and removed, leaving nothing behind", () => {
		const dir = claudeDir();
		addCommand(dir);
		addCommand(dir);
		expect(readFileSync(commandFile(dir), "utf8")).toBe(COMMAND_SKILL);
		expect(removeCommand(dir)).toContain("removed");
		expect(existsSync(join(dir, "skills", "free-context"))).toBe(false);
		expect(removeCommand(dir)).toBeUndefined();
	});

	it("never replaces nor removes a file of the user's with the same name", () => {
		const dir = claudeDir();
		addCommand(dir);
		writeFileSync(commandFile(dir), "my own skill");
		expect(addCommand(dir)).toContain("kept");
		expect(removeCommand(dir)).toBeUndefined();
		expect(readFileSync(commandFile(dir), "utf8")).toBe("my own skill");
	});

	it("only starts when typed, and runs nothing the user typed", () => {
		expect(COMMAND_SKILL).toContain("disable-model-invocation: true");
		// The typed words appear once, in the prompt: never on a line run by the shell (!`...`).
		expect(COMMAND_SKILL.match(/\$ARGUMENTS/g)).toHaveLength(1);
		expect(COMMAND_SKILL).not.toMatch(/(^|\s)!`/m);
		expect(COMMAND_SKILL).not.toContain("```!");
		const allowed = COMMAND_SKILL.match(/^ {2}- .*$/gm) ?? [];
		expect(allowed.filter((t) => t.includes("Bash"))).toEqual([
			"  - Bash(free-context dashboard)",
		]);
	});

	it("is the same in the Claude Code plugin", () => {
		const plugin = new URL(
			"../integrations/claude-code/skills/free-context/SKILL.md",
			import.meta.url,
		);
		expect(readFileSync(plugin, "utf8")).toBe(COMMAND_SKILL);
	});
});
