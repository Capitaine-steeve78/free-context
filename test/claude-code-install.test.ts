import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	addCommand,
	COMMAND_SKILL,
	commandFile,
	removeCommand,
} from "../src/adapters/claude-code-command.js";
import {
	addHooks,
	hookCommand,
	removeHooks,
	updateSettingsFile,
} from "../src/adapters/claude-code-install.js";

const command = hookCommand('node "/opt/free-context/dist/cli.js"');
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
		expect(settings.hooks?.PreToolUse?.[1]?.hooks[0]?.command).toBe(command);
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
