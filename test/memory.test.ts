import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Event } from "../src/core/events.js";
import { DEFAULT_HOOK_OPTIONS, handleEvent } from "../src/core/hooks.js";
import { Memory } from "../src/core/memory.js";
import { findSecret } from "../src/core/secrets.js";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { createServer } from "../src/server.js";
import { call, connect } from "./helpers.js";

const freshMemory = (projectName = "project") => {
	const root = mkdtempSync(join(tmpdir(), "free-context-memory-"));
	return {
		memory: new Memory(join(root, "data"), join(root, projectName)),
		root,
	};
};

describe("project memory", () => {
	it("saves, finds and deletes notes", () => {
		const { memory } = freshMemory();
		const note = memory.save(
			"Build with npm run build, never with tsc directly",
			"personal",
		);
		memory.save("Migrations live in db/migrations", "team");
		expect(memory.search("build")[0]?.id).toBe(note.id);
		expect(memory.list()).toHaveLength(2);
		expect(memory.delete(note.id, "personal")).toBe(true);
		expect(memory.list()).toHaveLength(1);
	});

	it("stores team notes in the project so they can be committed", () => {
		const { memory, root } = freshMemory();
		memory.save("Use pnpm, not npm", "team");
		expect(
			readFileSync(
				join(root, "project", ".free-context", "memory.jsonl"),
				"utf8",
			),
		).toContain("Use pnpm");
	});

	it("keeps personal notes of different projects apart", () => {
		const root = mkdtempSync(join(tmpdir(), "free-context-memory-"));
		new Memory(join(root, "data"), join(root, "a")).save(
			"note of project A",
			"personal",
		);
		expect(new Memory(join(root, "data"), join(root, "b")).list()).toEqual([]);
	});

	it("refuses notes containing a secret", () => {
		const { memory } = freshMemory();
		expect(() =>
			memory.save(
				"deploy key: sk-ant-api03-abcdefghijklmnopqrstuvwxyz",
				"team",
			),
		).toThrow(/secret/);
		expect(memory.list()).toEqual([]);
	});

	it("injects a summary when a session starts", () => {
		const { memory } = freshMemory();
		memory.save("Tests need Docker running", "team");
		const start: Event = {
			type: "session_start",
			sessionId: "s",
			cwd: ".",
			source: "startup",
		};
		const decision = handleEvent(start, undefined, {
			...DEFAULT_HOOK_OPTIONS,
			memory,
		});
		expect(decision).toMatchObject({
			type: "inject",
			text: expect.stringContaining("Tests need Docker running"),
		});
	});
});

describe("secret detector", () => {
	// Fake secrets split in two, so that secret scanners do not flag this file.
	it.each([
		[`ghp_${"abcdefghijklmnopqrstuvwxyz0123456789"}`, "GitHub token"],
		[`AKIA${"ABCDEFGHIJKLMNOP"}`, "AWS key"],
		["password = hunter2hunter2", "plain-text password or key"],
		[`-----BEGIN RSA ${"PRIVATE KEY-----"}`, "private key"],
	])("finds %s", (text, kind) => {
		expect(findSecret(text)).toBe(kind);
	});

	it.each(["Run npm test before pushing", "The password field must be hidden"])(
		"lets '%s' through",
		(text) => {
			expect(findSecret(text)).toBeUndefined();
		},
	);
});

describe("memory MCP tools", () => {
	it("saves then searches through MCP", async () => {
		const { memory } = freshMemory();
		const server = createServer({
			stats: new Stats(),
			store: new Store(":memory:"),
			dataDir: tmpdir(),
			memory,
		});
		const client = await connect(server);
		expect(
			(
				await call(client, "memory_save", {
					text: "API runs on port 4000",
					scope: "team",
				})
			).text,
		).toMatch(/Saved/);
		expect(
			(await call(client, "memory_search", { query: "port" })).text,
		).toContain("4000");
	});
});
