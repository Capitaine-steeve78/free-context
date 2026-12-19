import { describe, expect, it } from "vitest";
import { detectRuntimes, execute } from "../src/core/sandbox.js";
import { call, connect } from "./helpers.js";

describe("sandbox", () => {
	it("détecte au moins Node", () => {
		expect(detectRuntimes().javascript).toBeDefined();
	});

	it("exécute du JavaScript et renvoie stdout", async () => {
		const result = await execute({
			language: "javascript",
			code: "console.log(6 * 7)",
		});
		expect(result).toMatchObject({
			exitCode: 0,
			stdout: "42\n",
			timedOut: false,
		});
	});

	it("exécute du TypeScript", async () => {
		const result = await execute({
			language: "typescript",
			code: "const n: number = 1; console.log(n + 1)",
		});
		expect(result.stdout.trim()).toBe("2");
	});

	it("ne transmet pas les secrets de l'environnement", async () => {
		process.env.FREE_CONTEXT_TEST_SECRET = "chut";
		const result = await execute({
			language: "javascript",
			code: "console.log(process.env.FREE_CONTEXT_TEST_SECRET ?? 'absent')",
		});
		delete process.env.FREE_CONTEXT_TEST_SECRET;
		expect(result.stdout.trim()).toBe("absent");
	});

	it("arrête un script trop long", async () => {
		const result = await execute({
			language: "javascript",
			code: "setInterval(() => {}, 1000)",
			timeoutMs: 300,
		});
		expect(result.timedOut).toBe(true);
	});

	it("plafonne la sortie", async () => {
		const result = await execute({
			language: "javascript",
			code: "console.log('x'.repeat(5000))",
			maxOutputBytes: 100,
		});
		expect(result.truncated).toBe(true);
		expect(result.stdout.length).toBe(100);
	});
});

describe("ctx_execute", () => {
	it("renvoie une petite sortie telle quelle", async () => {
		const client = await connect();
		const result = await call(client, "ctx_execute", {
			language: "javascript",
			code: "console.log('bonjour')",
		});
		expect(result.text).toContain("bonjour");
		expect(result.isError).toBe(false);
	});

	it("indexe une grosse sortie et renvoie les passages liés à l'intention", async () => {
		const client = await connect();
		const code =
			"for (let i = 0; i < 2000; i++) console.log(i === 1500 ? 'ERREUR disque plein' : 'ligne ' + i)";
		const result = await call(client, "ctx_execute", {
			language: "javascript",
			code,
			intent: "erreur disque",
		});
		expect(result.text).toMatch(/indexée sous/);
		expect(result.text).toContain("ERREUR disque plein");
		expect(result.text.length).toBeLessThan(4000);
	});

	it("signale un code de sortie non nul comme une erreur", async () => {
		const client = await connect();
		const result = await call(client, "ctx_execute", {
			language: "javascript",
			code: "process.exit(3)",
		});
		expect(result.isError).toBe(true);
		expect(result.text).toContain("code de sortie : 3");
	});
});

describe.runIf(detectRuntimes().python)("sandbox Python", () => {
	it("exécute du Python", async () => {
		const result = await execute({ language: "python", code: "print(6 * 7)" });
		expect(result.stdout.trim()).toBe("42");
	});
});
