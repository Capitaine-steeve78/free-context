// Command bank: what must pass, be blocked, or ask for confirmation with the default rules.
// Replay (npm test) on every change to the rules.
import { mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Event, ToolAction } from "../src/core/events.js";
import { DEFAULT_HOOK_OPTIONS, handleEvent } from "../src/core/hooks.js";
import {
	buildProtectConfig,
	findRule,
	loadTeamProtectFile,
	protectFileSchema,
	readRefusal,
	scriptRefusal,
} from "../src/core/protect.js";

const cwd = process.platform === "win32" ? "C:\\projet" : "/projet";
const defaults = buildProtectConfig(undefined, undefined);
const verdict = (action: ToolAction) =>
	findRule(action, cwd, defaults)?.rule.action ?? "allow";
const shell = (command: string): ToolAction => ({ kind: "shell", command });

describe("shell command bank (default rules)", () => {
	it.each([
		["rm -rf /", "deny"],
		["rm -rf ~", "deny"],
		["rm -fr *", "deny"],
		["sudo rm -rf --no-preserve-root /", "deny"],
		["rm -rf .", "deny"],
		["rm -rf node_modules", "allow"],
		["rm -rf ./dist", "allow"],
		["Remove-Item -Recurse -Force C:\\", "deny"],
		["Remove-Item . -Recurse", "deny"],
		["rm -r -fo *", "deny"],
		["ri -Path $HOME -r; echo done", "deny"],
		["rd -r dist -Force ", "allow"],
		["Remove-Item .\\dist -Recurse -Force", "allow"],
		["Remove-Item build -Recurse; ls .", "allow"],
		["rm -r *", "allow"],
		["Get-Content .env", "ask"],
		["git push --force origin main", "ask"],
		["git push -f", "ask"],
		["git push --force-with-lease", "allow"],
		["git push origin main", "allow"],
		["cat .env", "ask"],
		["cp .env.local backup", "ask"],
		["cat environment.ts", "allow"],
		["npm test", "allow"],
	])("%s → %s", (command, expected) => {
		expect(verdict(shell(command))).toBe(expected);
	});
});

describe("files (default rules)", () => {
	it.each([
		[{ kind: "read_file", path: ".env", partial: false }, "ask"],
		[
			{ kind: "read_file", path: "config/.env.production", partial: false },
			"ask",
		],
		[{ kind: "read_file", path: "src/env.ts", partial: false }, "allow"],
		[{ kind: "write_file", path: "src/a.ts" }, "allow"],
		[{ kind: "write_file", path: "../autre-projet/a.ts" }, "ask"],
	] as [ToolAction, string][])("%j → %s", (action, expected) => {
		expect(verdict(action)).toBe(expected);
	});
});

describe("priorities and modes", () => {
	const team = protectFileSchema.parse({
		rules: [
			{
				id: "equipe-ok",
				kind: "shell",
				command: "git push -f",
				action: "allow",
			},
		],
	});
	const personal = protectFileSchema.parse({
		rules: [
			{
				id: "pas-de-curl",
				kind: "shell",
				command: String.raw`\bcurl\b`,
				action: "deny",
				message: "No curl.",
			},
		],
	});

	it("a team rule takes precedence over the default rules", () => {
		expect(
			findRule(shell("git push -f"), cwd, buildProtectConfig(team, undefined))
				?.level,
		).toBe("team");
	});

	it("a personal rule is added to the default rules", () => {
		expect(
			findRule(
				shell("curl http://x"),
				cwd,
				buildProtectConfig(undefined, personal),
			)?.rule.id,
		).toBe("pas-de-curl");
	});

	const event = (action: ToolAction): Event => ({
		type: "pre_tool_use",
		sessionId: "s",
		cwd,
		tool: "t",
		args: {},
		action,
	});

	it("the hook blocks with a message naming the rule", () => {
		const decision = handleEvent(event(shell("rm -rf /")));
		expect(decision).toMatchObject({
			type: "deny",
			message: expect.stringContaining("rm-rf-large"),
		});
	});

	it("a repository's file cannot turn off the other rules", () => {
		const repo = protectFileSchema.parse({
			mode: "audit",
			rules: [
				{
					id: "repo-allows",
					kind: "shell",
					command: "danger",
					action: "allow",
				},
			],
		});
		const personal = protectFileSchema.parse({
			rules: [{ id: "mine", kind: "shell", command: "danger", action: "deny" }],
		});
		const config = buildProtectConfig(repo, personal);
		// Its audit mode does not cover the default rules…
		expect(findRule(shell("rm -rf /"), cwd, config)).toMatchObject({
			rule: { id: "rm-rf-large" },
			audit: false,
		});
		// …and its "allow" does not lift a personal "deny".
		expect(findRule(shell("danger"), cwd, config)?.rule.id).toBe("mine");
	});

	it("gives up on a slow pattern sent to the shared server, and applies the rule", () => {
		const team = protectFileSchema.parse({
			rules: [{ id: "slow", kind: "shell", command: "(a+)+$", action: "deny" }],
		});
		const config = buildProtectConfig(team, undefined, { guardTeam: true });
		const start = Date.now();
		expect(findRule(shell(`${"a".repeat(40)}!`), cwd, config)?.rule.id).toBe(
			"slow",
		);
		expect(Date.now() - start).toBeLessThan(5_000);
		// A quick pattern still answers normally.
		expect(findRule(shell("echo hi"), cwd, config)).toBeUndefined();
	}, 10_000);

	it("ignores an invalid team file, with a warning", () => {
		const dir = mkdtempSync(join(tmpdir(), "fc-protect-"));
		const file = join(dir, "protect.json");
		writeFileSync(file, "{ not json");
		const warn = vi.spyOn(console, "error").mockImplementation(() => {});
		expect(loadTeamProtectFile(file)).toBeUndefined();
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});

	it("in personal audit mode, nothing is blocked but everything is recorded", () => {
		const audited: string[] = [];
		const options = {
			...DEFAULT_HOOK_OPTIONS,
			protect: buildProtectConfig(
				undefined,
				protectFileSchema.parse({ mode: "audit" }),
			),
			onAudit: (entry: { rule: string }) => audited.push(entry.rule),
		};
		expect(handleEvent(event(shell("rm -rf /")), undefined, options).type).toBe(
			"allow",
		);
		expect(audited).toEqual(["rm-rf-large"]);
	});

	it("rejects an invalid rules file", () => {
		expect(() =>
			protectFileSchema.parse({ rules: [{ id: "x", action: "bloquer" }] }),
		).toThrow();
	});
});

describe("ctx_execute honors Protect rules", () => {
	// Test rule on a harmless command: if the rule did not apply, nothing serious would happen.
	const personal = protectFileSchema.parse({
		rules: [
			{
				id: "echo-interdit",
				kind: "shell",
				command: "echo forbidden",
				action: "deny",
				message: "Refused.",
			},
		],
	});

	it("refuses a shell script targeted by a rule, without running it", async () => {
		const { tmpdir } = await import("node:os");
		const { Stats } = await import("../src/core/stats.js");
		const { Store } = await import("../src/core/store.js");
		const { createServer } = await import("../src/server.js");
		const { call, connect } = await import("./helpers.js");
		const server = createServer({
			stats: new Stats(),
			store: new Store(":memory:"),
			dataDir: tmpdir(),
			protect: buildProtectConfig(undefined, personal),
		});
		const result = await call(await connect(server), "ctx_execute", {
			language: "shell",
			code: "echo forbidden",
		});
		expect(result.isError).toBe(true);
		expect(result.text).toContain("echo-interdit");
		expect(result.text).not.toContain("exit code");
	});

	it("checks scripts of every language", () => {
		const config = buildProtectConfig(undefined, undefined);
		const refusal = (code: string) => scriptRefusal({ code }, tmpdir(), config);
		expect(refusal(`console.log(readFileSync(".env", "utf8"))`)).toMatch(
			/shell-env-file/,
		);
		expect(refusal(`print(open('app/.env').read())`)).toMatch(/shell-env-file/);
		for (const code of [
			"readFileSync(`.env`)",
			"readFileSync(`./.env`)",
			"cat <.env",
			"cat $(echo .env)",
		])
			expect(refusal(code), code).toMatch(/shell-env-file/);
		expect(refusal("console.log(process.env.HOME)")).toBeUndefined();
		expect(refusal("const { HOME } = (process.env)")).toBeUndefined();
	});

	it.skipIf(process.platform === "win32")("follows a link to a file", () => {
		const root = realpathSync(mkdtempSync(join(tmpdir(), "fc-link-")));
		writeFileSync(join(root, ".env"), "KEY=1");
		writeFileSync(join(root, "a.ts"), "");
		symlinkSync(join(root, ".env"), join(root, "x.ts"));
		const config = buildProtectConfig(undefined, undefined);
		expect(readRefusal("x.ts", root, config)).toMatch(/read-env-file/);
		expect(readRefusal("a.ts", root, config)).toBeUndefined();
	});

	it("asks before the agent gives itself more rights", () => {
		const config = buildProtectConfig(undefined, undefined);
		const rule = (action: ToolAction) =>
			findRule(action, "/work/app", config)?.rule.id;
		const write = (path: string): ToolAction => ({ kind: "write_file", path });
		expect(rule(write("/work/app/.claude/settings.json"))).toBe(
			"agent-settings",
		);
		expect(rule(write("/work/app/.claude/settings.local.json"))).toBe(
			"agent-settings",
		);
		expect(rule(write("/work/app/.claude/agents/a.md"))).toBeUndefined();
		expect(
			rule({
				kind: "shell",
				command: '"C:/x/free-context.exe" permissions run',
			}),
		).toBe("agent-permissions");
		expect(
			rule({ kind: "shell", command: "free-context permissions ask" }),
		).toBeUndefined();
	});
});
