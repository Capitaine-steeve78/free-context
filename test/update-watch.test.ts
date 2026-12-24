import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { compareVersions, saveUpdateSettings } from "../src/update.js";
import {
	alertForAgent,
	announcedSchema,
	lookForUpdate,
	updateAlert,
	watchUpdates,
} from "../src/update-watch.js";

const MINUTE = 60_000;
const START = Date.parse("2030-01-01T12:00:00Z");

/** A machine, the file the repository publishes, and what gets installed. */
function setup() {
	const dir = mkdtempSync(join(tmpdir(), "fc-watch-"));
	const old = { version: "0.0.1", publishedAt: "2029-01-01T00:00:00Z" };
	const machine = {
		dir,
		file: { stable: old, prerelease: old, security: "0.0.0" },
		/** For each install: the critical version asked for, if any. */
		installs: [] as (string | undefined)[],
		looks: 0,
		installed: "0.0.2",
		/** What an install does. */
		result: "99.0.0" as string | Error,
		async at(minutes: number, installable = true) {
			await lookForUpdate(dir, {
				now: START + minutes * MINUTE,
				installable,
				installed: () => machine.installed,
				fetchFn: (async () => {
					machine.looks++;
					return Response.json(machine.file);
				}) as typeof fetch,
				install: async (urgent) => {
					machine.installs.push(urgent);
					if (machine.result instanceof Error) throw machine.result;
					machine.installed = machine.result;
					return { updated: true, message: "updated" };
				},
			});
		},
	};
	return machine;
}

describe("updates by themselves", () => {
	let machine: ReturnType<typeof setup>;
	beforeEach(async () => {
		machine = setup();
		await machine.at(0); // the look of every day
		machine.installs.length = 0;
		machine.installed = "0.0.2";
	});

	it("installs a normal version an hour after its release, once", async () => {
		machine.file.stable = {
			version: "99.0.0",
			publishedAt: new Date(START + 5 * MINUTE).toISOString(),
		};
		await machine.at(10);
		await machine.at(60);
		expect(machine.installs).toEqual([]);
		await machine.at(66);
		await machine.at(71);
		expect(machine.installs).toEqual([undefined]);
		expect(updateAlert()).toBeUndefined();
	});

	it("follows the channel: a stable user does not get a pre-release", async () => {
		machine.file.prerelease = {
			version: "99.0.0",
			publishedAt: "2029-12-31T00:00:00Z",
		};
		await machine.at(10);
		expect(machine.installs).toEqual([]);
		saveUpdateSettings(machine.dir, { channel: "prerelease" });
		await machine.at(15);
		expect(machine.installs).toHaveLength(1);
	});

	it("installs a critical update at once, then asks for a restart", async () => {
		machine.file.security = "99.0.0";
		await machine.at(5);
		await machine.at(10);
		expect(machine.installs).toEqual(["99.0.0"]);
		expect(updateAlert()).toMatch(/^Critical security update installed/);
	});

	it("tries a failed critical update again after a quarter of an hour", async () => {
		machine.file.security = "99.0.0";
		machine.result = new Error("no network");
		for (const minute of [5, 10, 15, 21]) await machine.at(minute);
		expect(machine.installs).toEqual(["99.0.0", "99.0.0"]);
		expect(updateAlert()).toContain("fixed in 99.0.0");
	});

	it("only announces a critical update when it may not install it", async () => {
		machine.file.security = "99.0.0";
		await machine.at(5, false); // built from source
		expect(updateAlert()).toContain("fixed in 99.0.0");
		saveUpdateSettings(machine.dir, { auto: false });
		await machine.at(10);
		expect(updateAlert()).toContain("fixed in 99.0.0");
		expect(machine.installs).toEqual([]);
	});

	it("tells the person's own agent, once", async () => {
		machine.file.security = "99.0.0";
		await machine.at(5, false);
		expect(alertForAgent()).toBeUndefined(); // a team server: not its members' business
		process.env.CI ??= "1"; // no look of its own
		watchUpdates(machine.dir, true);
		expect(alertForAgent()).toContain("Tell the user now");
		expect(alertForAgent()).toBeUndefined();
	});

	it("looks before Free-Context was ever used: no data folder yet", async () => {
		rmSync(machine.dir, { recursive: true });
		machine.file.security = "99.0.0";
		await machine.at(5);
		expect(machine.installs).toEqual(["99.0.0"]);
	});

	it("asks once for every process of the machine, and survives a wrong answer", async () => {
		const looks = machine.looks;
		await Promise.all([machine.at(5), machine.at(5), machine.at(6)]);
		expect(machine.looks).toBe(looks + 1);
		machine.file = { security: "tampered" } as never;
		await machine.at(11);
		expect(machine.installs).toEqual([]);
	});
});

const hasJq = spawnSync("jq", ["--version"]).status === 0;
it.skipIf(!hasJq)(
	"the release workflow writes the file from the releases",
	() => {
		const release = (tag_name: string, more = {}) => ({
			tag_name,
			published_at: "2030-01-01T00:00:00Z",
			prerelease: true,
			assets: [
				{ name: "free-context-linux-x64", digest: "sha256:ab12" },
				{ name: "free-context-linux-x64.sha256", digest: "sha256:cd34" },
			],
			...more,
		});
		const run = (releases: object[]) =>
			JSON.parse(
				spawnSync("jq", ["-f", "scripts/updates.jq"], {
					input: JSON.stringify(releases),
					encoding: "utf8",
				}).stdout,
			);
		const releases = [
			release("v0.9.0", { body: "**Critical security update.** Notes" }),
			release("v0.10.0", { body: null }),
			release("v0.11.0", { draft: true }),
			release("v0.12.0-test"),
			release("other-files"),
		];
		expect(run(releases)).toMatchObject({
			stable: {
				version: "0.10.0",
				files: { "free-context-linux-x64": "ab12" }, // for the install scripts
			}, // no full release yet
			prerelease: { version: "0.10.0" },
			security: "0.9.0",
		});
		releases.push(release("v0.8.0", { prerelease: false }));
		expect(run(releases).stable.version).toBe("0.8.0");
	},
);

it("the published file is valid", () => {
	const { stable, prerelease, security } = announcedSchema.parse(
		JSON.parse(readFileSync("docs/updates.json", "utf8")),
	);
	expect(
		compareVersions(prerelease.version, stable.version),
	).toBeGreaterThanOrEqual(0);
	expect(compareVersions(security, prerelease.version)).toBeLessThanOrEqual(0);
});
