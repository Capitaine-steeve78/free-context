// Banque de commandes : ce qui doit passer, être bloqué ou demander confirmation avec les règles
// par défaut. À rejouer (npm test) à chaque modification des règles.
import { describe, expect, it } from "vitest";
import type { Event, ToolAction } from "../src/core/events.js";
import { DEFAULT_HOOK_OPTIONS, handleEvent } from "../src/core/hooks.js";
import {
	buildProtectConfig,
	findRule,
	protectFileSchema,
} from "../src/core/protect.js";

const cwd = process.platform === "win32" ? "C:\\projet" : "/projet";
const defaults = buildProtectConfig(undefined, undefined);
const verdict = (action: ToolAction) =>
	findRule(action, cwd, defaults)?.rule.action ?? "allow";
const shell = (command: string): ToolAction => ({ kind: "shell", command });

describe("banque de commandes shell (règles par défaut)", () => {
	it.each([
		["rm -rf /", "deny"],
		["rm -rf ~", "deny"],
		["rm -fr *", "deny"],
		["sudo rm -rf --no-preserve-root /", "deny"],
		["rm -rf .", "deny"],
		["rm -rf node_modules", "allow"],
		["rm -rf ./dist", "allow"],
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

describe("fichiers (règles par défaut)", () => {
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

describe("priorités et modes", () => {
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
				message: "Pas de curl.",
			},
		],
	});

	it("une règle d'équipe passe avant les règles par défaut", () => {
		expect(
			findRule(shell("git push -f"), cwd, buildProtectConfig(team, undefined))
				?.level,
		).toBe("équipe");
	});

	it("une règle personnelle s'ajoute aux règles par défaut", () => {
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

	it("le hook bloque avec un message qui nomme la règle", () => {
		const decision = handleEvent(event(shell("rm -rf /")));
		expect(decision).toMatchObject({
			type: "deny",
			message: expect.stringContaining("rm-rf-large"),
		});
	});

	it("en mode audit, rien n'est bloqué mais tout est noté", () => {
		const audited: string[] = [];
		const options = {
			...DEFAULT_HOOK_OPTIONS,
			protect: buildProtectConfig(
				protectFileSchema.parse({ mode: "audit" }),
				undefined,
			),
			onAudit: (entry: { rule: string }) => audited.push(entry.rule),
		};
		expect(handleEvent(event(shell("rm -rf /")), undefined, options).type).toBe(
			"allow",
		);
		expect(audited).toEqual(["rm-rf-large"]);
	});

	it("refuse un fichier de règles invalide", () => {
		expect(() =>
			protectFileSchema.parse({ rules: [{ id: "x", action: "bloquer" }] }),
		).toThrow();
	});
});

describe("ctx_execute respecte les règles Protect", () => {
	// Règle de test sur une commande inoffensive : si la règle ne s'appliquait pas, rien de grave n'arriverait.
	const personal = protectFileSchema.parse({
		rules: [
			{
				id: "echo-interdit",
				kind: "shell",
				command: "echo interdit",
				action: "deny",
				message: "Refusé.",
			},
		],
	});

	it("refuse un script shell visé par une règle, sans l'exécuter", async () => {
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
			code: "echo interdit",
		});
		expect(result.isError).toBe(true);
		expect(result.text).toContain("echo-interdit");
		expect(result.text).not.toContain("code de sortie");
	});
});
