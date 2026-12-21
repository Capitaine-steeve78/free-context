import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { buildProtectConfig, protectFileSchema } from "../src/core/protect.js";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { createServer } from "../src/server.js";
import { call, connect } from "./helpers.js";

describe("ctx_batch_execute", () => {
	it("runs every command, then answers the queries from their outputs only", async () => {
		const client = await connect();
		const result = await call(client, "ctx_batch_execute", {
			commands: [
				{
					label: "numbers",
					language: "javascript",
					code: "for (let i = 0; i < 500; i++) console.log('line ' + i)",
				},
				{
					label: "failure",
					language: "javascript",
					code: "console.error('DatabaseTimeout on users table'); process.exit(2)",
				},
			],
			queries: ["DatabaseTimeout"],
		});
		expect(result.text).toMatch(/- numbers: exit 0/);
		expect(result.text).toMatch(/- failure: exit 2/);
		expect(result.text).toContain("[failure]");
		expect(result.text).toContain("DatabaseTimeout on users table");
		expect(result.text).not.toContain("line 499"); // the big output stays in the index
	}, 20_000); // several interpreters started one after another

	it("keeps going when one command is refused by a Protect rule", async () => {
		// Harmless command on purpose: if the rule did not apply, nothing bad would happen.
		const personal = protectFileSchema.parse({
			rules: [
				{
					id: "no-echo-forbidden",
					kind: "shell",
					command: "echo forbidden",
					action: "deny",
					message: "No.",
				},
			],
		});
		const server = createServer({
			stats: new Stats(),
			store: new Store(":memory:"),
			dataDir: tmpdir(),
			protect: buildProtectConfig(undefined, personal),
		});
		const result = await call(await connect(server), "ctx_batch_execute", {
			commands: [
				{ label: "blocked", language: "shell", code: "echo forbidden" },
				{ label: "fine", language: "javascript", code: "console.log('ok')" },
			],
		});
		expect(result.text).toMatch(/- blocked: refused/);
		expect(result.text).toMatch(/- fine: exit 0/);
	});

	it("runs commands in parallel", async () => {
		const sleep = {
			language: "javascript",
			code: "setTimeout(() => console.log('done'), 1000)",
		};
		const started = Date.now();
		await call(await connect(), "ctx_batch_execute", {
			commands: [1, 2, 3, 4].map((n) => ({ label: `sleep-${n}`, ...sleep })),
		});
		expect(Date.now() - started).toBeLessThan(3000); // one after the other would take at least 4 s
	});
});
