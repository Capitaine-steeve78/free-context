import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request as httpsRequest } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TLSSocket } from "node:tls";
import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { afterAll, describe, expect, it } from "vitest";
import { findExecutable } from "../src/core/sandbox.js";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { createDashboard } from "../src/dashboard/server.js";
import { ActivityLog } from "../src/gateway/activity.js";
import { createGateway } from "../src/gateway/server.js";
import { UserStore } from "../src/gateway/team.js";
import {
	createSharedServer,
	MCP_PATH,
	THIN_CLIENT_HEADER,
} from "../src/shared/http.js";
import {
	REMOTE_FILE,
	remoteByDefault,
	setRemoteAccess,
} from "../src/shared/remote.js";
import { call } from "./helpers.js";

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

async function connectAs(token: string) {
	const client = new Client({ name: "test", version: "0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL(url), {
			requestInit: { headers: { authorization: `Bearer ${token}` } },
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
