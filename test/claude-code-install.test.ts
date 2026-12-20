import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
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
