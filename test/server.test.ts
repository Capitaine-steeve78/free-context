import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { createServer } from "../src/server.js";
import { call, connect } from "./helpers.js";

describe("MCP server", () => {
	it("exposes ctx_stats", async () => {
		const stats = new Stats();
		stats.record("ctx_execute", 1000, 100);
		const client = await connect(
			createServer({ stats, store: new Store(":memory:"), dataDir: tmpdir() }),
		);
		const { tools } = await client.listTools();
		expect(tools.map((t) => t.name)).toContain("ctx_stats");
		const body = JSON.parse((await call(client, "ctx_stats")).text);
		expect(body.savedPercent).toBe(90);
		expect(body.tools.ctx_execute.calls).toBe(1);
	});
});

describe("ctx_index and ctx_search", () => {
	it("counts neither a text the agent already had, nor an output Claude Code shortens itself", async () => {
		const stats = new Stats(":memory:");
		const client = await connect(
			createServer({ stats, store: new Store(":memory:"), dataDir: tmpdir() }),
		);
		await call(client, "ctx_index", {
			source: "s",
			content: "word ".repeat(99),
		});
		await call(client, "ctx_search", { query: "word" });
		const { tools } = stats.summary();
		expect(tools.ctx_index?.rawBytes).toBe(0);
		expect(tools.ctx_search?.rawBytes).toBe(0);
		expect(tools.ctx_search?.returnedBytes).toBeGreaterThan(100);
		stats.record("ctx_execute", 3_000_000, 1000);
		expect(stats.summary().tools.ctx_execute?.rawBytes).toBe(1000);
	});

	it("indexes then finds a passage", async () => {
		const client = await connect();
		const indexed = await call(client, "ctx_index", {
			source: "log",
			content: "# Error\nTimeoutError in fetchUsers",
		});
		expect(indexed.text).toMatch(/1 chunk/);
		const found = await call(client, "ctx_search", { query: "fetchUsers" });
		expect(found.text).toContain("TimeoutError");
	});

	it("does not read a .env file, which needs the user's confirmation", async () => {
		const project = mkdtempSync(join(tmpdir(), "fc-env-"));
		writeFileSync(join(project, ".env"), "API_KEY=very-secret");
		vi.stubEnv("CLAUDE_PROJECT_DIR", project);
		try {
			const client = await connect();
			const result = await call(client, "ctx_index", {
				source: "env",
				path: join(project, ".env"),
			});
			expect(result.isError).toBe(true);
			expect(result.text).toContain("read-env-file");
			expect(
				(await call(client, "ctx_search", { query: "secret" })).text,
			).not.toContain("very-secret");
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it("rejects content and path together", async () => {
		const client = await connect();
		const result = await call(client, "ctx_index", {
			source: "x",
			content: "a",
			path: "b",
		});
		expect(result.isError).toBe(true);
	});
});
