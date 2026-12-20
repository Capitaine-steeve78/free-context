import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { afterAll, describe, expect, it } from "vitest";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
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

const server = createSharedServer(
	{
		stats: new Stats(),
		store: new Store(":memory:"),
		dataDir,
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

	it("only offers the tools that do not need the developer's files", async () => {
		const client = await connectAs(aliceToken);
		const names = (await client.listTools()).tools.map((t) => t.name);
		expect(names).toContain("ctx_search");
		expect(names).toContain("ctx_fetch_and_index");
		expect(names).toContain("memory_save");
		expect(names).not.toContain("ctx_execute");
		expect(names).not.toContain("ctx_batch_execute");
		await client.close();
	});

	it("shares the index and the team memory between developers", async () => {
		const alice = await connectAs(aliceToken);
		await call(alice, "ctx_index", {
			source: "runbook",
			content: "# Deploy\nRun the blue-green switch with make deploy-prod.",
		});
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
		expect((await call(bob, "ctx_search", { query: "deploy" })).text).toContain(
			"blue-green",
		);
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
