import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { main } from "../src/commands.js";
import {
	assetName,
	findRelease,
	readUpdateSettings,
	saveUpdateSettings,
	update,
} from "../src/update.js";
import { compareVersions } from "../src/versions.js";

// A fake GitHub: no network in tests.
// published: what GitHub computed its digest from.
function fakeGitHub(tag: string, binary: string, published = binary) {
	const name = assetName() ?? "free-context-linux-x64";
	const sha = createHash("sha256").update(published).digest("hex");
	const release = {
		tag_name: tag,
		assets: [
			{
				name,
				browser_download_url: "https://x/bin",
				digest: `sha256:${sha}`,
			},
		],
	};
	return (async (url: string | URL | Request) => {
		const u = String(url);
		// The newest release is not a version: never taken for one.
		if (u.endsWith("?per_page=30"))
			return Response.json([{ tag_name: "other-files", assets: [] }, release]);
		if (u === "https://x/bin") return new Response(binary);
		return new Response("", { status: 404 });
	}) as typeof fetch;
}

function setup() {
	const dir = mkdtempSync(join(tmpdir(), "fc-update-"));
	const executable = join(dir, "free-context.exe");
	writeFileSync(executable, "old binary");
	return { dir, executable };
}

describe.skipIf(assetName() === undefined)("update", () => {
	it("compares versions by their numbers", () => {
		expect(compareVersions("v0.10.0", "0.9.9")).toBe(1);
		expect(compareVersions("v0.2.0", "0.2.0")).toBe(0);
		expect(compareVersions("v0.2.0-beta", "0.2.1")).toBe(-1);
		// Test versions: before their final version, in the order of their label.
		expect(compareVersions("v0.5.2-dev002", "0.5.2-dev001")).toBe(1);
		expect(compareVersions("v0.5.2", "0.5.2-dev001")).toBe(1);
		expect(compareVersions("v0.5.2-dev001", "0.5.1")).toBe(1);
		expect(compareVersions("v0.5.2-dev001", "0.5.2-dev001")).toBe(0);
		expect(compareVersions("v1.0.0-rc.2", "1.0.0-rc.10")).toBe(-1);
	});

	it("takes the highest version, whatever GitHub's order", async () => {
		const listed = [
			{ tag_name: "v0.5.2-dev002", prerelease: true, assets: [] },
			{ tag_name: "v0.5.2-dev001", prerelease: true, assets: [] },
			{ tag_name: "v0.5.2", prerelease: false, assets: [] },
			{ tag_name: "v0.5.3-dev001", prerelease: true, assets: [] },
			{ tag_name: "v0.5.1", prerelease: false, assets: [] },
			{ tag_name: "v0.6.0", draft: true, prerelease: false, assets: [] },
		];
		const github = (async () => Response.json(listed)) as typeof fetch;
		expect((await findRelease("stable", github))?.tag_name).toBe("v0.5.2");
		expect((await findRelease("prerelease", github))?.tag_name).toBe(
			"v0.5.3-dev001",
		);
	});

	it("does without a GITHUB_TOKEN that GitHub refuses", async () => {
		vi.stubEnv("GITHUB_TOKEN", "expired");
		try {
			const github = (async (_url, init) =>
				new Headers(init?.headers).has("authorization")
					? new Response("", { status: 401 })
					: Response.json([
							{ tag_name: "v1.0.0", assets: [] },
						])) as typeof fetch;
			expect((await findRelease("stable", github))?.tag_name).toBe("v1.0.0");
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it("replaces the binary with a newer one whose SHA-256 matches", async () => {
		const { dir, executable } = setup();
		const received: number[] = [];
		const result = await update(dir, {
			executable,
			fetchFn: fakeGitHub("v99.0.0", "new binary"),
			onProgress: (bytes) => received.push(bytes),
		});
		expect(result.updated).toBe(true);
		// The dashboard shows a percentage from this.
		expect(received.at(-1)).toBe("new binary".length);
		expect(readFileSync(executable, "utf8")).toBe("new binary");
		// Windows: the running program was moved aside, not overwritten.
		if (process.platform === "win32")
			expect(
				readdirSync(dir).filter((f) => f.startsWith("free-context.exe.old")),
			).toHaveLength(1);
	});

	it("changes nothing when the download does not match its checksum", async () => {
		const { dir, executable } = setup();
		await expect(
			update(dir, {
				executable,
				fetchFn: fakeGitHub("v99.0.0", "tampered", "new binary"),
			}),
		).rejects.toThrow(/SHA-256/);
		expect(readFileSync(executable, "utf8")).toBe("old binary");
		expect(readdirSync(dir)).toEqual(["free-context.exe"]);
	});

	it("says when it is up to date, only checks with checkOnly, and leaves main alone", async () => {
		const { dir, executable } = setup();
		const old = await update(dir, {
			executable,
			fetchFn: fakeGitHub("v0.0.0", "x"),
		});
		expect(old.updated).toBe(false);
		expect(old.message).toMatch(/up to date/);
		const check = await update(dir, {
			executable,
			checkOnly: true,
			fetchFn: fakeGitHub("v99.0.0", "x"),
		});
		expect(check.message).toMatch(/v99\.0\.0 is available/);
		expect(readFileSync(executable, "utf8")).toBe("old binary");
		saveUpdateSettings(dir, { channel: "main" });
		expect((await update(dir, { executable })).message).toMatch(/from source/);
	});

	it("goes straight to the newest version, however many were skipped", async () => {
		const { dir, executable } = setup();
		const name = assetName() as string;
		const downloads: string[] = [];
		const github = (async (url: string | URL | Request) => {
			const u = String(url);
			if (!u.endsWith("?per_page=30")) {
				downloads.push(u);
				return new Response(`binary of ${u}`);
			}
			return Response.json(
				["v97.0.0", "v99.1.0", "v98.0.0", "v99.0.0"].map((tag) => ({
					tag_name: tag,
					published_at: new Date().toISOString(),
					assets: [
						{
							name,
							browser_download_url: tag,
							digest: `sha256:${createHash("sha256").update(`binary of ${tag}`).digest("hex")}`,
						},
					],
				})),
			);
		}) as typeof fetch;
		// By itself: not in the hour after its release.
		const early = await update(dir, {
			executable,
			fetchFn: github,
			minAgeMs: 60_000,
		});
		expect(early).toMatchObject({ updated: false, latest: "v99.1.0" });
		// A critical one does not wait, but a normal one released just after it does.
		await update(dir, {
			executable,
			fetchFn: github,
			minAgeMs: 60_000,
			urgent: "99.0.0",
		});
		expect(downloads.splice(0)).toEqual(["v99.0.0"]);
		await update(dir, { executable, fetchFn: github });
		expect(downloads).toEqual(["v99.1.0"]);
		expect(readFileSync(executable, "utf8")).toBe("binary of v99.1.0");
	});

	it("does not update by itself while update.json is broken", () => {
		const { dir } = setup();
		writeFileSync(join(dir, "update.json"), '{ "auto": false, ');
		expect(readUpdateSettings(dir)).toMatchObject({
			auto: false,
			agent: false,
		});
	});

	it("changes only the setting named on the command line", async () => {
		const { dir } = setup();
		vi.stubEnv("FREE_CONTEXT_DATA_DIR", dir);
		vi.spyOn(console, "log").mockImplementation(() => {});
		await main(["update", "channel", "prerelease"]);
		await main(["update", "auto", "off"]);
		// What the install scripts run again.
		await main(["update", "channel", "prerelease"]);
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
		expect(readUpdateSettings(dir)).toMatchObject({
			channel: "prerelease",
			auto: false,
		});
	});

	it("keeps the channel and the daily check in update.json", () => {
		const { dir } = setup();
		expect(readUpdateSettings(dir)).toEqual({
			channel: "stable",
			auto: true,
			agent: true,
		});
		saveUpdateSettings(dir, { channel: "prerelease" });
		saveUpdateSettings(dir, { auto: false });
		expect(readUpdateSettings(dir)).toEqual({
			channel: "prerelease",
			auto: false,
			agent: true,
		});
	});
});
