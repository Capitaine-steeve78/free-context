import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runDoctor } from "../src/doctor.js";
import { call, connect } from "./helpers.js";

describe("doctor", () => {
	it("validates Node, FTS5 and the data directory", async () => {
		const checks = await runDoctor(join(tmpdir(), "free-context-doctor-test"));
		for (const label of [
			"Node.js",
			"SQLite FTS5",
			"Data directory",
			"Language javascript",
		]) {
			expect(checks.find((c) => c.label === label)?.status, label).toBe("ok");
		}
	});

	it("is exposed as an MCP tool", async () => {
		const result = await call(await connect(), "ctx_doctor");
		expect(result.text).toContain("✓ SQLite FTS5");
	});
});
