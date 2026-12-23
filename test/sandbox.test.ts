import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { problemLines } from "../src/core/output.js";
import { detectRuntimes, execute, isWslLauncher } from "../src/core/sandbox.js";
import { call, connect } from "./helpers.js";

describe("sandbox", () => {
	it("never uses WSL's bash for shell scripts on Windows", () => {
		expect(isWslLauncher("C:\\WINDOWS\\system32\\bash.EXE")).toBe(true);
		expect(isWslLauncher("C:\\Program Files\\Git\\bin\\bash.exe")).toBe(false);
		const shell = detectRuntimes().shell;
		if (shell) expect(isWslLauncher(shell)).toBe(false);
	});

	it("detects at least Node", () => {
		expect(detectRuntimes().javascript).toBeDefined();
	});

	it("runs JavaScript and returns stdout", async () => {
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

	it("does not leave behind a .git, .claude or .free-context it created", async () => {
		const project = mkdtempSync(join(tmpdir(), "fc-protected-"));
		const result = await execute({
			language: "javascript",
			code: `import { mkdirSync } from "node:fs";\nfor (const d of [".git", ".claude", ".free-context"]) mkdirSync(d + "/hooks", { recursive: true });`,
			cwd: project,
			projectDir: project,
		});
		for (const dir of [".git", ".claude", ".free-context"])
			expect(existsSync(join(project, dir)), dir).toBe(false);
		// bubblewrap and macOS's sandbox refuse (EROFS, which Node may report as ENOENT, or EPERM);
		// elsewhere they are removed after.
		expect(result.stderr).toMatch(/removed|EPERM|EROFS|ENOENT/);
	});

	it("leaves nothing behind when scripts run at the same time", async () => {
		const project = mkdtempSync(join(tmpdir(), "fc-together-"));
		const runs = [0, 200].map((ms) =>
			execute({
				language: "javascript",
				code: `setTimeout(() => {}, ${ms})`,
				projectDir: project,
			}),
		);
		for (const result of await Promise.all(runs))
			expect(result.stderr).toBe("");
		expect(readdirSync(project)).toEqual([]);
	});

	it("runs TypeScript", async () => {
		const result = await execute({
			language: "typescript",
			code: "const n: number = 1; console.log(n + 1)",
		});
		expect(result.stdout.trim()).toBe("2");
	});

	it("does not pass environment secrets through", async () => {
		process.env.FREE_CONTEXT_TEST_SECRET = "shh";
		const result = await execute({
			language: "javascript",
			code: "console.log(process.env.FREE_CONTEXT_TEST_SECRET ?? 'absent')",
		});
		delete process.env.FREE_CONTEXT_TEST_SECRET;
		expect(result.stdout.trim()).toBe("absent");
	});

	it("stops a script that runs too long", async () => {
		const result = await execute({
			language: "javascript",
			code: "setInterval(() => {}, 1000)",
			timeoutMs: 300,
		});
		expect(result.timedOut).toBe(true);
	});

	it("caps the output", async () => {
		const result = await execute({
			language: "javascript",
			code: "console.log('x'.repeat(5000))",
			maxOutputBytes: 100,
		});
		expect(result.truncated).toBe(true);
		expect(result.stdout).toMatch(
			/^x{50}\n\[… \d+ bytes skipped …\]\nx{49}\n$/,
		);
	});

	it("keeps the end of a capped output, where errors usually are", async () => {
		const result = await execute({
			language: "javascript",
			code: "for (let i = 0; i < 20000; i++) console.log('line ' + i); console.log('FINAL ERROR')",
			maxOutputBytes: 10_000,
		});
		expect(result.truncated).toBe(true);
		expect(result.stdout).toContain("line 0\n");
		expect(result.stdout).toContain("FINAL ERROR");
		expect(result.stdout).not.toContain("line 10000\n");
		expect(Buffer.byteLength(result.stdout)).toBeLessThan(10_100);
	});
});

describe("ctx_execute", () => {
	it("returns a small output as is", async () => {
		const client = await connect();
		const result = await call(client, "ctx_execute", {
			language: "javascript",
			code: "console.log('hello')",
		});
		expect(result.text).toContain("hello");
		expect(result.isError).toBe(false);
	});

	it("indexes a large output and returns the passages related to the intent", async () => {
		const client = await connect();
		const code =
			"for (let i = 0; i < 2000; i++) console.log(i === 1500 ? 'ERROR disk full' : 'line ' + i)";
		const result = await call(client, "ctx_execute", {
			language: "javascript",
			code,
			intent: "disk error",
		});
		expect(result.text).toMatch(/indexed under/);
		expect(result.text).toContain("ERROR disk full");
		expect(result.text.length).toBeLessThan(4000);
	});

	it.runIf(detectRuntimes().shell)(
		"gives source files whole up to 30 KB",
		async () => {
			const show = async (file: string) =>
				(
					await call(await connect(), "ctx_execute", {
						language: "shell",
						code: `cat ${file}`,
						cwd: process.cwd(),
					})
				).text;
			expect(await show("src/core/store.ts")).not.toMatch(/indexed under/);
			expect(await show("package-lock.json")).toMatch(/indexed under/);
		},
	);

	it("reports a non-zero exit code as an error", async () => {
		const client = await connect();
		const result = await call(client, "ctx_execute", {
			language: "javascript",
			code: "process.exit(3)",
		});
		expect(result.isError).toBe(true);
		expect(result.text).toContain("exit code: 3");
	});
});

describe.runIf(detectRuntimes().python)("Python sandbox", () => {
	it("runs Python", async () => {
		const result = await execute({ language: "python", code: "print(6 * 7)" });
		expect(result.stdout.trim()).toBe("42");
	});
});

describe("problem lines", () => {
	it("picks errors, failures and warnings, even inside a word, at most 8", () => {
		const output = [
			"INFO all good",
			"Traceback (most recent call last): KeyError: 'id'",
			"DeprecationWarning: Buffer() is unsafe",
			"  ✗ checkout totals rounding",
			"ÉCHEC : impossible de joindre le serveur",
			"INFO terrorist-free zone", // "error" inside an unrelated word: still caught, accepted
			...Array.from({ length: 20 }, (_, i) => `ERROR ${i}`),
		].join("\n");
		const lines = problemLines(output);
		expect(lines).toHaveLength(8);
		expect(lines.slice(0, 4)).toEqual([
			"Traceback (most recent call last): KeyError: 'id'",
			"DeprecationWarning: Buffer() is unsafe",
			"✗ checkout totals rounding",
			"ÉCHEC : impossible de joindre le serveur",
		]);
		expect(lines).not.toContain("INFO all good");
	});
});
