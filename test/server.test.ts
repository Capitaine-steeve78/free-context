import { describe, expect, it } from "vitest";
import { Stats } from "../src/core/stats.js";
import { createServer } from "../src/server.js";
import { call, connect } from "./helpers.js";

describe("serveur MCP", () => {
	it("expose ctx_stats", async () => {
		const stats = new Stats();
		stats.record("ctx_execute", 1000, 100);
		const client = await connect(createServer({ stats }));
		const { tools } = await client.listTools();
		expect(tools.map((t) => t.name)).toContain("ctx_stats");
		const body = JSON.parse((await call(client, "ctx_stats")).text);
		expect(body.savedPercent).toBe(90);
		expect(body.tools.ctx_execute.calls).toBe(1);
	});
});
