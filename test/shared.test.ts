import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { afterAll, describe, expect, it } from "vitest";
import { Memory } from "../src/core/memory.js";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { UserStore } from "../src/gateway/team.js";
import { createSharedServer, MCP_PATH } from "../src/shared/http.js";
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
		memory: new Memory(dataDir, join(dataDir, "shared")),
		shared: true,
	},
	users,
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
		// Personal notes would be visible to everyone here: the scope is not offered.
		expect(
			(await call(alice, "memory_save", { text: "x", scope: "personal" }))
				.isError,
		).toBe(true);
		await alice.close();

		const bob = await connectAs(bobToken);
		expect((await call(bob, "ctx_search", { query: "deploy" })).text).toContain(
			"blue-green",
		);
		expect((await call(bob, "memory_list")).text).toContain("Tuesdays");
		await bob.close();
	});
});
