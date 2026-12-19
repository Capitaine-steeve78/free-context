import { mkdtempSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { createDashboard } from "../src/dashboard/server.js";

const dataDir = mkdtempSync(join(tmpdir(), "free-context-dashboard-"));
const stats = new Stats(join(dataDir, "stats.sqlite"));
stats.record("ctx_execute", 10_000, 500);
new Store(join(dataDir, "index.sqlite")).index(
	"build.log",
	"# Build\\nall good",
);

const servers: Server[] = [];
async function start(token?: string): Promise<string> {
	const server = createDashboard({ dataDir, ...(token ? { token } : {}) });
	servers.push(server);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
afterAll(() => {
	for (const server of servers) server.close();
});

describe("Insight dashboard", () => {
	it("serves the page", async () => {
		const response = await fetch(await start());
		expect(await response.text()).toContain("Free-Context Insight");
	});

	it("returns the overview from the local databases", async () => {
		const overview = await (
			await fetch(`${await start()}/api/overview`)
		).json();
		expect(overview.savingsByTool[0]).toMatchObject({
			tool: "ctx_execute",
			rawBytes: 10_000,
			returnedBytes: 500,
		});
		expect(overview.indexedSources[0]).toMatchObject({
			label: "build.log",
			chunks: 1,
		});
		expect(overview.gatewayByDay).toEqual([]); // gateway never used: empty, not an error
	});

	it("requires the token when one is set", async () => {
		const base = await start("s3cret");
		expect((await fetch(`${base}/api/overview`)).status).toBe(401);
		expect((await fetch(`${base}/api/overview?token=s3cret`)).status).toBe(200);
		expect(
			(
				await fetch(`${base}/api/overview`, {
					headers: { authorization: "Bearer s3cret" },
				})
			).status,
		).toBe(200);
	});
});
