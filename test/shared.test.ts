import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request as httpsRequest } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TLSSocket } from "node:tls";
import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { findExecutable } from "../src/core/sandbox.js";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { createDashboard } from "../src/dashboard/server.js";
import { ActivityLog } from "../src/gateway/activity.js";
import { createGateway } from "../src/gateway/server.js";
import { UserStore } from "../src/gateway/team.js";
import { createServer } from "../src/server.js";
import {
	createSharedServer,
	MCP_PATH,
	THIN_CLIENT_HEADER,
} from "../src/shared/http.js";
import { fromLocalNetwork } from "../src/shared/network.js";
import {
	REMOTE_FILE,
	remoteByDefault,
	setRemoteAccess,
} from "../src/shared/remote.js";
import { call, connect } from "./helpers.js";

const dataDir = mkdtempSync(join(tmpdir(), "free-context-shared-"));
const users = new UserStore(join(dataDir, "gateway.sqlite"));
const aliceToken = users.add("alice", "member");
const bobToken = users.add("bob", "member");
const adminToken = users.add("root", "admin");
// ctx_update's updater, faked: what the team server was asked to do.
const updateCalls: boolean[] = [];

const server = createSharedServer(
	{
		stats: new Stats(),
		store: new Store(":memory:"),
		dataDir,
		update: async (_dir, options = {}) => {
			updateCalls.push(options.checkOnly === true);
			return { updated: false, latest: "v99.0.0", message: "available" };
		},
	},
	users,
	true,
);
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}${MCP_PATH}`;
afterAll(() => {
	server.close();
	users.close();
});

async function connectAs(token: string, headers: Record<string, string> = {}) {
	const client = new Client({ name: "test", version: "0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL(url), {
			requestInit: {
				headers: { authorization: `Bearer ${token}`, ...headers },
			},
		}),
	);
	return client;
}

describe("shared team server", () => {
	it("shows its version and updates only for an admin, checked at each call", async () => {
		const member = await call(await connectAs(aliceToken), "ctx_update", {
			install: true,
		});
		expect(member.isError).toBe(true);
		expect(member.text).toContain("Only an admin");
		expect(updateCalls).toEqual([]);
		const admin = await call(await connectAs(adminToken), "ctx_update");
		expect(admin.text).toContain("The team server (not this machine)");
		expect(updateCalls).toEqual([true]);
	});

	it("refuses requests without a team token", async () => {
		const response = await fetch(url, { method: "POST", body: "{}" });
		expect(response.status).toBe(401);
		await expect(connectAs("fc_wrong")).rejects.toThrow();
	});

	it("serves connectors only while remote access is on", async () => {
		// Claude.ai sends the header exactly as the user typed it: "Bearer fc_...".
		const initialize = (extra: Record<string, string> = {}) =>
			fetch(url, {
				method: "POST",
				headers: {
					authorization: `Bearer ${aliceToken}`,
					"content-type": "application/json",
					accept: "application/json, text/event-stream",
					...extra,
				},
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: 1,
					method: "initialize",
					params: {
						protocolVersion: "2025-06-18",
						capabilities: {},
						clientInfo: { name: "connector", version: "0" },
					},
				}),
			});
		try {
			setRemoteAccess(dataDir, false);
			const refused = await initialize();
			expect(refused.status).toBe(403);
			expect((await refused.json()).error).toContain("free-context remote on");
			// The team's light client is always served.
			expect((await initialize({ [THIN_CLIENT_HEADER]: "thin" })).status).toBe(
				200,
			);

			setRemoteAccess(dataDir, true);
			expect((await initialize()).status).toBe(200);
		} finally {
			rmSync(join(dataDir, REMOTE_FILE)); // back to the default given to the server: on
		}
	});

	it("does not read its own files for ctx_index", async () => {
		const client = await connectAs(aliceToken);
		const answer = await call(client, "ctx_index", {
			source: "server-file",
			path: join(dataDir, "gateway.sqlite"),
		});
		expect(answer.isError).toBe(true);
		expect(answer.text).toContain("cannot read files");
		await client.close();
	});

	it("only offers the tools that do not need the developer's files", async () => {
		const client = await connectAs(aliceToken);
		const names = (await client.listTools()).tools.map((t) => t.name);
		expect(names).toContain("ctx_search");
		expect(names).toContain("ctx_fetch_and_index");
		expect(names).toContain("ctx_crawl");
		expect(names).toContain("memory_save");
		expect(names).not.toContain("ctx_execute");
		expect(names).not.toContain("ctx_batch_execute");
		await client.close();
	});

	it("keeps what a member indexes to them; web pages and team notes are shared", async () => {
		const alice = await connectAs(aliceToken);
		await call(alice, "ctx_index", {
			source: "runbook",
			content: "# Deploy\nRun the blue-green switch with make deploy-prod.",
		});
		expect(
			(await call(alice, "ctx_search", { query: "deploy" })).text,
		).toContain("blue-green");
		const saved = await call(alice, "memory_save", {
			text: "Releases go out on Tuesdays",
		});
		expect(saved.text).toMatch(/team/);
		// Personal notes are filed per team member: only their author sees them.
		await call(alice, "memory_save", {
			text: "Alice's own reminder",
			scope: "personal",
		});
		await alice.close();

		const bob = await connectAs(bobToken);
		expect(
			(await call(bob, "ctx_search", { query: "deploy" })).text,
		).not.toContain("blue-green");
		// Same name, Bob's own text: Alice's stays as she wrote it.
		await call(bob, "ctx_index", {
			source: "runbook",
			content: "# Deploy\nPush straight to production on Fridays.",
		});
		const again = await connectAs(aliceToken);
		const aliceSees = (await call(again, "ctx_search", { query: "deploy" }))
			.text;
		expect(aliceSees).toContain("blue-green");
		expect(aliceSees).not.toContain("Fridays");
		await again.close();
		const bobNotes = (await call(bob, "memory_list")).text;
		expect(bobNotes).toContain("Tuesdays");
		expect(bobNotes).not.toContain("Alice's own reminder");
		await bob.close();
	});
});

describe("remote access restrictions", () => {
	const remote = (settings: unknown) =>
		writeFileSync(join(dataDir, REMOTE_FILE), JSON.stringify(settings));
	afterEach(() => rmSync(join(dataDir, REMOTE_FILE), { force: true }));
	const api = (path: string, headers: Record<string, string> = {}) =>
		fetch(new URL(path, url), {
			headers: { authorization: `Bearer ${adminToken}`, ...headers },
		});
	const fromTunnel = { "cf-connecting-ip": "93.184.216.34" };

	it("reserves the administration to the local network", async () => {
		expect((await api("/api/team", fromTunnel)).status).toBe(200);
		remote({ adminLocalOnly: true });
		expect((await api("/api/team")).status).toBe(200);
		const refused = await api("/api/team", fromTunnel);
		expect(refused.status).toBe(403);
		expect((await refused.json()).error).toContain("local network");
		const me = await (await api("/api/whoami", fromTunnel)).json();
		expect(me).toMatchObject({ name: "root", role: "member" });
		const update = await call(
			await connectAs(adminToken, fromTunnel),
			"ctx_update",
		);
		expect(update.text).toContain("Only an admin");
	});

	it("keeps the restrictions of a file it cannot read", async () => {
		writeFileSync(join(dataDir, REMOTE_FILE), "{ adminLocalOnly: tru");
		expect((await api("/api/team", fromTunnel)).status).toBe(403);
	});

	it("applies to the server's own dashboard too", async () => {
		remote({ adminLocalOnly: true });
		const dashboard = createDashboard({ dataDir, users });
		await new Promise<void>((done) => dashboard.listen(0, "127.0.0.1", done));
		const team = `http://127.0.0.1:${(dashboard.address() as AddressInfo).port}/api/team`;
		const authorization = `Bearer ${adminToken}`;
		try {
			expect((await fetch(team, { headers: { authorization } })).status).toBe(
				200,
			);
			expect(
				(await fetch(team, { headers: { authorization, ...fromTunnel } }))
					.status,
			).toBe(403);
		} finally {
			dashboard.close();
		}
	});

	it("tells a local request from one that a proxy brings", () => {
		const local = (
			remoteAddress: string,
			headers: Record<string, string> = {},
		) => fromLocalNetwork({ socket: { remoteAddress }, headers } as never);
		expect(local("127.0.0.1")).toBe(true);
		expect(local("::ffff:192.168.1.20")).toBe(true);
		expect(local("fe80::1%eth0")).toBe(true);
		expect(local("93.184.216.34")).toBe(false);
		expect(local("")).toBe(false);
		expect(local("127.0.0.1", { "x-forwarded-for": "192.168.1.20" })).toBe(
			true,
		);
		// The client wrote the first one, its proxy the second.
		expect(
			local("127.0.0.1", { "x-forwarded-for": "10.0.0.1, 93.184.216.34" }),
		).toBe(false);
		expect(local("127.0.0.1", { "x-forwarded-for": "unknown" })).toBe(false);
		expect(local("127.0.0.1", { forwarded: "for=10.0.0.1" })).toBe(false);
	});

	it("can leave the web tools out for connectors, not for the light client", async () => {
		remote({ noWebTools: true });
		const names = async (headers = {}) =>
			(await (await connectAs(aliceToken, headers)).listTools()).tools.map(
				(t) => t.name,
			);
		const connector = await names();
		expect(connector).toContain("ctx_search");
		expect(connector).not.toContain("ctx_fetch_and_index");
		expect(connector).not.toContain("ctx_crawl");
		expect(await names({ [THIN_CLIENT_HEADER]: "thin" })).toContain(
			"ctx_fetch_and_index",
		);
	});

	it("limits what each account keeps in the index, without losing an output", async () => {
		const store = new Store(":memory:", () => 10_000);
		const client = await connect(
			createServer({
				stats: new Stats(),
				store,
				dataDir,
				shared: true,
				thinClient: true,
				user: "alice",
				fetchPage: async (page) => ({
					url: page,
					contentType: "text/plain",
					body: "word ".repeat(1000),
				}),
			}),
		);
		const index = (source: string, chars: number) =>
			call(client, "ctx_index", { source, content: "x".repeat(chars) });
		expect((await index("a", 6000)).isError).toBe(false);
		expect((await index("a", 9000)).isError).toBe(false); // replaces itself
		const refused = await index("b", 2000);
		expect(refused.isError).toBe(true);
		expect(refused.text).toContain("alice would keep more than");
		// A web page is everyone's, but counts for who fetched it.
		const page = await call(client, "ctx_fetch_and_index", {
			url: "https://example.com/",
		});
		expect(page.isError).toBe(true);
		const result = {
			exitCode: 0,
			stdout: "y".repeat(5000),
			stderr: "",
			timedOut: false,
			truncated: false,
			durationMs: 1,
		};
		const run = await call(client, "ctx_execute", {
			language: "shell",
			code: "seq 1000",
			precomputed: { result },
		});
		expect(run.isError).toBe(false);
		expect(run.text).toContain("yyy");
		expect(run.text).toContain("not indexed: The account alice");
		const batch = await call(client, "ctx_batch_execute", {
			commands: [{ label: "one", language: "shell", code: "seq 1000" }],
			precomputed: [{ result }],
		});
		expect(batch.text).toContain("not indexed: The account alice");
		// Another account has its own room.
		store.index("b", "x".repeat(9000), { owner: "bob" });
	});

	it("gives the agent a hook's output whole when its account is full", async () => {
		remote({ accountMegabytes: 1 });
		const hook = async (stdout: string) => {
			const response = await fetch(new URL("/hook", url), {
				method: "POST",
				headers: { authorization: `Bearer ${aliceToken}` },
				body: JSON.stringify({
					agent: "claude-code",
					input: {
						session_id: "s",
						cwd: "/project",
						hook_event_name: "PostToolUse",
						tool_name: "Bash",
						tool_input: { command: "seq 1" },
						tool_response: { stdout, stderr: "" },
					},
				}),
			});
			expect(response.status).toBe(200);
			return (await response.json()).output;
		};
		expect(await hook("z\n".repeat(50_000))).toContain("indexed as");
		expect(await hook("z\n".repeat(600_000))).toBeNull();
	});
});

describe("remote access default", () => {
	it("is off on 127.0.0.1 and on elsewhere", () => {
		expect(remoteByDefault("127.0.0.1")).toBe(false);
		expect(remoteByDefault("localhost")).toBe(false);
		expect(remoteByDefault("0.0.0.0")).toBe(true);
		expect(remoteByDefault("192.168.1.20")).toBe(true);
	});
});

const openssl = findExecutable("openssl");
describe.skipIf(openssl === undefined)("HTTPS", () => {
	/** A fresh self-signed certificate for localhost, in its own folder. */
	const makeCert = (dir: string, name: string) => {
		execFileSync(
			openssl as string,
			[
				"req",
				"-x509",
				"-newkey",
				"rsa:2048",
				"-nodes",
				"-days",
				"1",
				"-subj",
				`/CN=${name}`,
				"-addext",
				"subjectAltName=IP:127.0.0.1",
				"-keyout",
				join(dir, "key.pem"),
				"-out",
				join(dir, "cert.pem"),
			],
			{ stdio: "ignore" },
		);
		return readFileSync(join(dir, "cert.pem"));
	};
	/** The subject of the certificate the server shows. */
	const served = (port: number, ca: Buffer) =>
		new Promise<string>((done, fail) => {
			const req = httpsRequest(
				{ host: "127.0.0.1", port, path: "/mcp", method: "POST", ca },
				(res) => {
					const cert = (res.socket as TLSSocket).getPeerCertificate();
					res.resume();
					done(String(cert.subject.CN));
				},
			);
			req.on("error", fail);
			req.end();
		});

	it("gives the gateway and the dashboard the same HTTPS", async () => {
		const dir = mkdtempSync(join(tmpdir(), "fc-tls-"));
		const ca = makeCert(dir, "team");
		const tls = { cert: join(dir, "cert.pem"), key: join(dir, "key.pem") };
		const servers = [
			createGateway({ activity: new ActivityLog(":memory:", {}), tls }),
			createDashboard({ dataDir, token: "t", tls }),
		];
		try {
			for (const server of servers) {
				await new Promise<void>((resolve) =>
					server.listen(0, "127.0.0.1", resolve),
				);
				const port = (server.address() as AddressInfo).port;
				expect(await served(port, ca)).toBe("team");
				// Plain HTTP gets no answer from an HTTPS port.
				await expect(
					fetch(`http://127.0.0.1:${port}/`, {
						signal: AbortSignal.timeout(3000),
					}),
				).rejects.toThrow();
			}
		} finally {
			for (const server of servers) server.close();
		}
	}, 20_000);

	it("serves HTTPS and picks up a renewed certificate without a restart", async () => {
		const dir = mkdtempSync(join(tmpdir(), "fc-tls-"));
		const first = makeCert(dir, "first");
		const https = createSharedServer(
			{ stats: new Stats(), store: new Store(":memory:"), dataDir },
			users,
			true,
			{ cert: join(dir, "cert.pem"), key: join(dir, "key.pem"), reloadMs: 100 },
		);
		await new Promise<void>((resolve) => https.listen(0, "127.0.0.1", resolve));
		const port = (https.address() as AddressInfo).port;
		try {
			expect(await served(port, first)).toBe("first");
			const second = makeCert(dir, "second");
			await new Promise((done) => setTimeout(done, 1500));
			expect(await served(port, second)).toBe("second");
		} finally {
			https.close();
		}
	}, 20_000);
});
