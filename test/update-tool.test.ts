import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { createServer } from "../src/server.js";
import type { update } from "../src/update.js";
import { VERSION } from "../src/version.js";
import { call, connect } from "./helpers.js";

// A fake updater: no network, and it records what it was asked.
function fakeUpdate(calls: boolean[]): typeof update {
	return async (_dir, options = {}) => {
		calls.push(options.checkOnly === true);
		return options.checkOnly
			? {
					updated: false,
					latest: "v99.0.0",
					message: "Free-Context v99.0.0 is available.",
				}
			: { updated: true, latest: "v99.0.0", message: "Free-Context updated." };
	};
}

async function server(dataDir: string, calls: boolean[], shared = false) {
	return connect(
		createServer({
			stats: new Stats(),
			store: new Store(":memory:"),
			dataDir,
			update: fakeUpdate(calls),
			shared,
		}),
	);
}

describe("ctx_update", () => {
	it("shows the versions, and installs only when asked, then asks for a restart", async () => {
		const dir = mkdtempSync(join(tmpdir(), "fc-update-tool-"));
		const calls: boolean[] = [];
		const client = await server(dir, calls);
		const check = (await call(client, "ctx_update")).text;
		expect(check).toContain(`Running: ${VERSION}`);
		expect(check).toContain("newest: v99.0.0");
		expect(check).not.toContain("restarted");
		const installed = (await call(client, "ctx_update", { install: true }))
			.text;
		expect(installed).toContain("Installed: 99.0.0");
		expect(installed).toContain("wait for their go-ahead before stopping");
		expect(calls).toEqual([true, false]);
	});

	it("refuses to install when the user does not allow it, and to team server members", async () => {
		const dir = mkdtempSync(join(tmpdir(), "fc-update-tool-"));
		writeFileSync(join(dir, "update.json"), JSON.stringify({ agent: false }));
		const calls: boolean[] = [];
		const refused = await call(await server(dir, calls), "ctx_update", {
			install: true,
		});
		expect(refused.isError).toBe(true);
		expect(calls).toEqual([]);
		// A team server member (not admin): refused, whatever the call.
		const team = await call(await server(dir, calls, true), "ctx_update");
		expect(team.text).toContain("Only an admin");
	});
});
