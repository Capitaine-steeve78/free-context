import {
	existsSync,
	mkdtempSync,
	readFileSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { debug, startDebug, traced } from "../src/core/debug.js";
import { processHook } from "../src/hook-runner.js";
import { createServer } from "../src/server.js";
import { call, connect } from "./helpers.js";

const stderr = console.error;
const dir = mkdtempSync(join(tmpdir(), "fc-debug-"));
startDebug(dir, ["serve", "--token", "hand-chosen-secret", "--port=1"]);
afterAll(() => {
	console.error = stderr;
});

const file = join(dir, "debug.log");
const turn = (enabled: boolean) =>
	writeFileSync(join(dir, "dev.json"), JSON.stringify({ enabled }));
const text = () => readFileSync(file, "utf8");
const last = () => JSON.parse(text().trim().split("\n").at(-1) as string);

describe("dev mode", () => {
	it("writes nothing unless it is turned on", () => {
		debug("something");
		expect(existsSync(file)).toBe(false);
		turn(false);
		debug("something");
		expect(existsSync(file)).toBe(false);
	});

	describe("on", () => {
		beforeEach(() => turn(true));

		it("masks secrets and the home folder, even in a JSON text", () => {
			const token = `ghp_${"a1B2".repeat(10)}`;
			debug("x", {
				text: `use ${token} in ${join(homedir(), "work")}`,
				nested: { password: "hunter2", apiKey: "short", tokens: 12 },
				json: JSON.stringify({ a: JSON.stringify({ password: "hunter2222" }) }),
				key: `-----BEGIN PRIVATE KEY-----\n${"MIIabc\n".repeat(9000)}`,
			});
			const line = text();
			for (const secret of [token, "hunter2", "short", "MIIabc", homedir()])
				expect(line).not.toContain(secret);
			expect(last().nested).toEqual({
				password: "[masked]",
				apiKey: "[masked]",
				tokens: 12,
			});
			expect(last().text).toContain("~");
		});

		it("masks the secrets of command lines and headers", () => {
			const secret = "Zx9kQ2mLp7";
			for (const written of [
				`-H "Authorization: Basic ${secret}=="`,
				`curl -u bob:${secret} https://x`,
				`mysql --password ${secret}`,
				`docker login -p ${secret}`,
				`machine x password ${secret}`,
				`https://x/?X-Amz-Signature=${secret}`,
				`passphrase: ${secret}`,
				`"password" => "${secret}"`,
				`Cookie: a=1; session=${secret}`,
				`x-free-context-token: ${secret}`,
			]) {
				debug("x", { written });
				expect(last().written, written).toContain("[masked");
				expect(last().written).not.toContain(secret);
			}
			debug("x", { written: "npm test -- -p 3000, no token here" });
			expect(last().written).toBe("npm test -- -p 3000, no token here");
		});

		it("is not held up by a huge or hostile request", () => {
			const started = performance.now();
			debug("x", { texts: Array(100_000).fill("password 1"), end: 1 });
			debug("x", { texts: Array(3_000).fill("\\".repeat(20_000)) });
			expect(performance.now() - started).toBeLessThan(1_000);
			expect(last().event).toBe("x");
		});

		it("shortens long texts, and starts a new file when it is full", () => {
			debug("x", { text: "é".repeat(100_000) });
			expect(last().text).toMatch(/^é{2000}… \(100000 characters\)$/);
			writeFileSync(file, "x".repeat(5_000_001));
			debug("y");
			expect(last().event).toBe("y");
			expect(statSync(`${file}.old`).size).toBe(5_000_001);
		});

		it("logs the result or the error, and passes it on", async () => {
			expect(traced("sync", {}, () => 1)).toBe(1);
			expect(last()).toMatchObject({ event: "sync", result: 1 });
			await expect(
				traced("async", {}, async () => {
					throw new Error("broken");
				}),
			).rejects.toThrow("broken");
			expect(last().error).toContain("Error: broken");
		});

		it("logs the tools and the hooks, never the request's token", async () => {
			const client = await connect(createServer());
			await call(client, "ctx_index", { source: "notes", content: "hello" });
			expect(last()).toMatchObject({
				event: "tool",
				name: "ctx_index",
				args: { source: "notes", content: "hello" },
			});
			await call(client, "ctx_doctor");
			expect(last()).toMatchObject({ event: "tool", name: "ctx_doctor" });
			expect(last()).not.toHaveProperty("args");
			processHook(
				"claude-code",
				{
					session_id: "s",
					hook_event_name: "UserPromptSubmit",
					prompt: "hi",
					cwd: dir,
				},
				{ dataDir: dir },
			);
			expect(last()).toMatchObject({ event: "hook", input: { prompt: "hi" } });
		});

		it("notes what goes to stderr, and only the names of the options", () => {
			console.error = stderr;
			startDebug(dir, ["serve", "--token", "hand-chosen-secret", "--port=1"]);
			expect(last().options).toEqual(["--token", "--port"]);
			expect(text()).not.toContain("hand-chosen-secret");
			console.error("a problem");
			expect(last()).toMatchObject({ event: "stderr", text: "a problem" });
		});
	});
});
