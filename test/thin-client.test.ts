import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { hookOutput } from "../src/client/hook.js";
import { thinServerFactory } from "../src/client/thin.js";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { UserStore } from "../src/gateway/team.js";
import { createSharedServer } from "../src/shared/http.js";
import { call, connect } from "./helpers.js";

// The fallback (all-local mode) uses the data folder of the environment: keep it disposable.
process.env.FREE_CONTEXT_DATA_DIR = mkdtempSync(
	join(tmpdir(), "fc-thin-local-"),
);

const serverDir = mkdtempSync(join(tmpdir(), "fc-thin-server-"));
const users = new UserStore(join(serverDir, "gateway.sqlite"));
const token = users.add("alice", "member");
const store = new Store(":memory:");
const http = createSharedServer(
	{ stats: new Stats(), store, dataDir: serverDir },
	users,
	// Off, as on a server listening on 127.0.0.1: the light client must still be served.
	false,
);
await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
const remote = {
	server: `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
	token,
};
/** Nothing listens there: the thin client must fall back to the local mode. */
const deadRemote = { server: "http://127.0.0.1:9", token };
afterAll(() => http.close());

/** A project with a team Protect rule, and a big file. */
const project = mkdtempSync(join(tmpdir(), "fc-thin-project-"));
mkdirSync(join(project, ".free-context"));
writeFileSync(
	join(project, ".free-context", "protect.json"),
	JSON.stringify({
		rules: [
			{
				id: "no-forbidden",
				kind: "shell",
				command: "echo forbidden",
				action: "deny",
				message: "Team rule.",
			},
		],
	}),
);
writeFileSync(join(project, "big.log"), "x".repeat(80_000));

const bigOutput = "console.log('line of output\\n'.repeat(1000))";

describe("thin client connected to a shared server", () => {
	it("hides the internal field and still offers local execution", async () => {
		const client = await connect(thinServerFactory(remote)() as never);
		const tools = (await client.listTools()).tools;
		const execute = tools.find((t) => t.name === "ctx_execute");
		expect(execute).toBeDefined();
		expect(JSON.stringify(execute?.inputSchema)).not.toContain("precomputed");
	});

	it("runs the command here and indexes its output on the server", async () => {
		const client = await connect(thinServerFactory(remote)() as never);
		const answer = await call(client, "ctx_execute", {
			language: "javascript",
			code: bigOutput,
			intent: "line of output",
		});
		expect(answer.text).toMatch(/indexed under/);
		// The output lives in the server's index, not on this machine.
		expect(store.search("line of output").length).toBeGreaterThan(0);
	});

	it("keeps a member's command outputs to that member", () => {
		expect(
			store.search("line of output", 5, undefined, "", "alice").length,
		).toBeGreaterThan(0);
		expect(store.search("line of output", 5, undefined, "", "bob")).toEqual([]);
	});

	it("reads a file to index on this machine, not on the server", async () => {
		writeFileSync(join(project, "notes.txt"), "the local flamingo notes");
		vi.stubEnv("CLAUDE_PROJECT_DIR", project);
		try {
			const client = await connect(thinServerFactory(remote)() as never);
			const answer = await call(client, "ctx_index", {
				source: "notes",
				path: join(project, "notes.txt"),
			});
			expect(answer.isError).toBeFalsy();
			expect(
				store.search("flamingo", 1, undefined, "", "alice")[0]?.body,
			).toContain("local flamingo");
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it("applies the project's team rules before running anything", async () => {
		const client = await connect(thinServerFactory(remote)() as never);
		const answer = await call(client, "ctx_execute", {
			language: "shell",
			code: "echo forbidden",
			cwd: project,
		});
		expect(answer.isError).toBe(true);
		expect(answer.text).toContain("no-forbidden");
	});

	it("relays hooks with the file sizes measured here", async () => {
		const output = await hookOutput(
			"claude-code",
			{
				session_id: "s1",
				cwd: project,
				hook_event_name: "PreToolUse",
				tool_name: "Bash",
				tool_input: { command: "cat big.log" },
				tool_use_id: "t1",
			},
			remote,
		);
		expect(output).toContain("deny");
		expect(output).toContain("80 KB");
	});
});

describe("thin client when the server is down", () => {
	it("switches to the all-local mode", async () => {
		const client = await connect(thinServerFactory(deadRemote)() as never);
		const answer = await call(client, "ctx_execute", {
			language: "javascript",
			code: "console.log('still works')",
		});
		expect(answer.text).toContain("still works");
	});

	it("still answers hooks locally", async () => {
		const output = await hookOutput(
			"claude-code",
			{
				session_id: "s1",
				cwd: project,
				hook_event_name: "PreToolUse",
				tool_name: "Bash",
				tool_input: { command: "cat big.log" },
				tool_use_id: "t1",
			},
			deadRemote,
		);
		expect(output).toContain("deny");
	});
});
