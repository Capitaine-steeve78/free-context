import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { createServer } from "../src/server.js";
import { call, connect } from "./helpers.js";

describe("serveur MCP", () => {
	it("expose ctx_stats", async () => {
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

describe("ctx_index et ctx_search", () => {
	it("indexe puis retrouve un passage", async () => {
		const client = await connect();
		const indexed = await call(client, "ctx_index", {
			source: "log",
			content: "# Erreur\nTimeoutError dans fetchUsers",
		});
		expect(indexed.text).toMatch(/1 morceau/);
		const found = await call(client, "ctx_search", { query: "fetchUsers" });
		expect(found.text).toContain("TimeoutError");
	});

	it("refuse content et path ensemble", async () => {
		const client = await connect();
		const result = await call(client, "ctx_index", {
			source: "x",
			content: "a",
			path: "b",
		});
		expect(result.isError).toBe(true);
	});
});
