import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { hookOutput } from "../src/client/hook.js";
import { thinServerFactory } from "../src/client/thin.js";
import { localDeps } from "../src/commands.js";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { UserStore } from "../src/gateway/team.js";
import { createServer } from "../src/server.js";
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
		// Shown to the agent from the start, not only by name.
		expect(execute?._meta).toEqual({ "anthropic/alwaysLoad": true });
		expect(client.getInstructions()).toContain("ctx_execute");
		expect(client.getInstructions()).not.toContain("code_context");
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

	it("applies the project's team rules before running anything, whatever the folder", async () => {
		mkdirSync(join(project, "sub"), { recursive: true });
		vi.stubEnv("CLAUDE_PROJECT_DIR", project);
		try {
			const client = await connect(thinServerFactory(remote)() as never);
			for (const cwd of [undefined, project, join(project, "sub")]) {
				const answer = await call(client, "ctx_execute", {
					language: "shell",
					code: "echo forbidden",
					...(cwd ? { cwd } : {}),
				});
				expect(answer.isError).toBe(true);
				expect(answer.text).toContain("no-forbidden");
			}
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it("applies the personal rules of the server and of this machine to an indexed file", async () => {
		const rule = (id: string, path: string) =>
			JSON.stringify({
				rules: [
					{ id, kind: "read_file", path, action: "deny", message: "No." },
				],
			});
		const files = [
			[serverDir, "server-rule", "secret-a.txt"],
			[process.env.FREE_CONTEXT_DATA_DIR as string, "own-rule", "secret-b.txt"],
		] as const;
		vi.stubEnv("CLAUDE_PROJECT_DIR", project);
		try {
			for (const [dir, id, name] of files) {
				writeFileSync(join(dir, "protect.json"), rule(id, `**/${name}`));
				writeFileSync(join(project, name), "harmless");
			}
			const client = await connect(thinServerFactory(remote)() as never);
			for (const [, id, name] of files) {
				const answer = await call(client, "ctx_index", {
					source: name,
					path: name,
				});
				expect(answer.isError, name).toBe(true);
				expect(answer.text).toContain(id);
			}
		} finally {
			vi.unstubAllEnvs();
			for (const [dir] of files) rmSync(join(dir, "protect.json"));
		}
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

	it("answers the very first search, on a data folder never used", async () => {
		const before = process.env.FREE_CONTEXT_DATA_DIR;
		process.env.FREE_CONTEXT_DATA_DIR = mkdtempSync(
			join(tmpdir(), "fc-thin-first-"),
		);
		try {
			const client = await connect(thinServerFactory(deadRemote)() as never);
			const answer = await call(client, "ctx_search", { query: "anything" });
			expect(answer.isError ?? false).toBe(false);
			expect(answer.text).not.toContain("no such table");
		} finally {
			vi.unstubAllEnvs();
			rmSync(join(serverDir, "protect.json"), { force: true });
			process.env.FREE_CONTEXT_DATA_DIR = before;
		}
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

	it("reads the team rules of the project, not of the folder it started in", async () => {
		vi.stubEnv("CLAUDE_PROJECT_DIR", project);
		try {
			const client = await connect(createServer(localDeps()));
			const answer = await call(client, "ctx_execute", {
				language: "shell",
				code: "echo forbidden",
			});
			expect(answer.isError).toBe(true);
			expect(answer.text).toContain("no-forbidden");
			// The hooks too, once the agent has moved to a subfolder.
			const hook = {
				session_id: "s1",
				cwd: join(project, "sub"),
				hook_event_name: "PreToolUse",
				tool_name: "Bash",
				tool_input: { command: "echo forbidden" },
				tool_use_id: "t1",
			};
			for (const server of [remote, deadRemote])
				expect(await hookOutput("claude-code", hook, server)).toContain(
					"no-forbidden",
				);
		} finally {
			vi.unstubAllEnvs();
		}
	});
});

describe("what was indexed while the server was away", () => {
	it("is sent once, oldest first, never what was there before, nor what rules or secrets keep", async () => {
		const { markOffline, sendOffline } = await import(
			"../src/client/offline.js"
		);
		const dataDir = mkdtempSync(join(tmpdir(), "fc-offline-"));
		const local = new Store(join(dataDir, "index.sqlite"));
		local.index("before-the-outage", "# Old\nfrom the all-local days");
		await new Promise((done) => setTimeout(done, 5));
		markOffline(dataDir, "http://a");
		markOffline(dataDir, "http://a"); // a second outage before sending keeps the first start
		local.index("notes", "# Build\nthe build needs node 24");
		local.index(".env", "# Env\nnothing");
		local.index("keys", "# Key\nAKIAABCDEFGHIJKLMNOP is the key");
		local.indexOutput("shell-1", "$ npm test\nall green");
		local.close();

		const sent: { source: string; ttlHours?: number }[] = [];
		// The server goes away again after the first text: the rest waits, nothing is lost.
		await expect(
			sendOffline(
				dataDir,
				"http://a",
				async (text) => {
					if (sent.length === 1) throw new Error("gone again");
					sent.push(text);
				},
				async (path) => (path === ".env" ? "refused" : undefined),
			),
		).rejects.toThrow("gone again");
		const report = await sendOffline(
			dataDir,
			"http://a",
			async (text) => {
				sent.push(text);
			},
			async (path) => (path === ".env" ? "refused" : undefined),
		);
		expect(sent.map((t) => t.source)).toEqual(["notes", "shell-1"]);
		expect(sent[1]?.ttlHours).toBeGreaterThan(23);
		// .env and keys were kept by the first try; this one went on from where it stopped.
		expect(report).toEqual({ sent: 1, kept: [] });
		// All sent: nothing left for next time.
		expect(
			await sendOffline(
				dataDir,
				"http://a",
				async () => {},
				async () => undefined,
			),
		).toBeUndefined();
	});

	it("never goes to another server than the one that was away", async () => {
		const { markOffline, sendOffline } = await import(
			"../src/client/offline.js"
		);
		const dataDir = mkdtempSync(join(tmpdir(), "fc-offline-team-"));
		markOffline(dataDir, "http://team-a");
		const local = new Store(join(dataDir, "index.sqlite"));
		local.index("while-alone", "# Mine\nindexed after leaving team A");
		local.close();
		await new Promise((done) => setTimeout(done, 5)); // not in the same millisecond as team B's outage
		// Team B goes away: its outage replaces team A's, from now on.
		markOffline(dataDir, "http://team-b");
		const sent: string[] = [];
		await sendOffline(
			dataDir,
			"http://team-b",
			async (text) => {
				sent.push(text.source);
			},
			async () => undefined,
		);
		expect(sent).toEqual([]);
		// And team A's outage is never sent to team B.
		markOffline(dataDir, "http://team-a");
		expect(
			await sendOffline(
				dataDir,
				"http://team-b",
				async () => {},
				async () => undefined,
			),
		).toBeUndefined();
	});

	it("goes back to the server once it answers steadily, and sends it", async () => {
		const dataDir = mkdtempSync(join(tmpdir(), "fc-offline-back-"));
		const before = process.env.FREE_CONTEXT_DATA_DIR;
		process.env.FREE_CONTEXT_DATA_DIR = dataDir;
		// A port where the server will come back.
		const probe = createNetServer().listen(0, "127.0.0.1");
		await new Promise((done) => probe.once("listening", done));
		const port = (probe.address() as AddressInfo).port;
		await new Promise((done) => probe.close(done));
		const away = { server: `http://127.0.0.1:${port}`, token };
		vi.stubEnv("CLAUDE_PROJECT_DIR", project);
		try {
			const client = await connect(thinServerFactory(away, 100)() as never);
			await call(client, "ctx_index", {
				source: "offline-notes",
				content: "# Notes\nthe walrus migration",
			});
			// A file under another name, which only the server's rules refuse.
			writeFileSync(join(project, "plans.txt"), "the walrus plans");
			writeFileSync(
				join(serverDir, "protect.json"),
				JSON.stringify({
					rules: [
						{
							id: "plans",
							kind: "read_file",
							path: "**/plans.txt",
							action: "deny",
							message: "Not read by agents.",
						},
					],
				}),
			);
			await call(client, "ctx_index", {
				source: "innocent",
				path: "plans.txt",
			});

			const serverStore = new Store(":memory:");
			const back = createSharedServer(
				{ stats: new Stats(), store: serverStore, dataDir: serverDir },
				users,
				false,
			);
			await new Promise<void>((done) => back.listen(port, "127.0.0.1", done));
			try {
				let answer = "";
				for (let i = 0; i < 50 && !answer.includes("server is back"); i++) {
					await new Promise((done) => setTimeout(done, 200));
					const { content } = (await client.callTool({
						name: "ctx_stats",
						arguments: {},
					})) as { content: { text: string }[] };
					answer = content.map((c) => c.text).join("\n");
				}
				expect(answer).toContain("1 text(s)");
				expect(answer).toMatch(/Kept on this machine only .*: innocent\./);
				expect(serverStore.hasSource("innocent", "alice")).toBe(false);
				expect(
					serverStore.search("walrus", 1, undefined, "", "alice")[0]?.source,
				).toBe("offline-notes");
			} finally {
				back.close();
			}
		} finally {
			vi.unstubAllEnvs();
			rmSync(join(serverDir, "protect.json"), { force: true });
			process.env.FREE_CONTEXT_DATA_DIR = before;
		}
	}, 30_000);
});
