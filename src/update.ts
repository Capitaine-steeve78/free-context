// Updates the standalone binary from GitHub Releases: `free-context update`, the dashboard's
// Update button, and by itself while Free-Context runs (update-watch.ts).
// The new binary must match the SHA-256 that GitHub computed for it.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { builtFrom, isStandalone } from "./assets.js";
import { writeJson } from "./core/config.js";
import { traced } from "./core/debug.js";
import { VERSION } from "./version.js";
import { changeVersion, compareVersions, readVersions } from "./versions.js";

const REPO = "Capitaine-steeve78/free-context";
const API = `https://api.github.com/repos/${REPO}/releases`;

/** update.json in the data folder (written by the install scripts, editable in the dashboard). */
export const updateFileSchema = z.object({
	/** stable: full releases (the newest pre-release when there is none); prerelease: the newest
	 *  release of all; main: built from source, so not updated from here. */
	channel: z.enum(["stable", "prerelease", "main"]).default("stable"),
	/** Install the new versions by itself (update-watch.ts). */
	auto: z.boolean().default(true),
	/** The agent may install the update itself (ctx_update). */
	agent: z.boolean().default(true),
});
export type UpdateSettings = z.infer<typeof updateFileSchema>;
export const UPDATE_FILE = "update.json";

export function readUpdateSettings(dataDir: string): UpdateSettings {
	const file = join(dataDir, UPDATE_FILE);
	if (!existsSync(file)) return updateFileSchema.parse({});
	try {
		return updateFileSchema.parse(JSON.parse(readFileSync(file, "utf8")));
	} catch {
		// It may have said no to automatic updates: until it is repaired, only the user installs one.
		console.error(
			`free-context: ${file} is not valid, automatic updates are off until it is fixed.`,
		);
		return updateFileSchema.parse({ auto: false, agent: false });
	}
}

export function saveUpdateSettings(
	dataDir: string,
	change: { [K in keyof UpdateSettings]?: UpdateSettings[K] | undefined },
): UpdateSettings {
	const settings = updateFileSchema.parse({
		...readUpdateSettings(dataDir),
		...change,
	});
	writeJson(join(dataDir, UPDATE_FILE), settings);
	return settings;
}

/** The binary built by .github/workflows/release.yml for this system, if there is one. */
export function assetName(
	platform = process.platform,
	arch = process.arch,
): string | undefined {
	const names: Record<string, string> = {
		"linux-x64": "free-context-linux-x64",
		"linux-arm64": "free-context-linux-arm64",
		"darwin-arm64": "free-context-macos-arm64",
		"win32-x64": "free-context-windows-x64.exe",
	};
	return names[`${platform}-${arch}`];
}

type Fetch = typeof fetch;

async function github(url: string, fetchFn: Fetch): Promise<Response> {
	const headers = {
		"user-agent": "free-context-updater",
		accept: "application/vnd.github+json",
	};
	const ask = (more = {}) =>
		fetchFn(url, {
			headers: { ...headers, ...more },
			signal: AbortSignal.timeout(60_000),
		});
	const token = process.env.GITHUB_TOKEN;
	if (token) {
		const response = await ask({ authorization: `Bearer ${token}` });
		if (response.ok) return response;
	}
	// The repository is public: an expired token, or one for something else, must not stop updates.
	return ask();
}

interface Release {
	tag_name: string;
	/** Not published yet: only listed to a GITHUB_TOKEN that can write to the repository. */
	draft?: boolean;
	published_at?: string | null;
	prerelease?: boolean;
	assets: {
		name: string;
		browser_download_url: string;
		/** "sha256:<hex>", computed by GitHub for each file of a release. */
		digest?: string | null;
	}[];
}

/** The release the channel points to, or undefined when there is none. */
export async function findRelease(
	channel: UpdateSettings["channel"],
	fetchFn: Fetch = fetch,
	/** The newest one up to this version. */
	upTo?: string,
): Promise<Release | undefined> {
	// Only tags v1.2.3 are versions of Free-Context. Highest version first: GitHub does not list
	// them in that order (v0.5.2-dev002 came before v0.5.2).
	const all = await github(`${API}?per_page=30`, fetchFn);
	if (!all.ok) throw new Error(`GitHub answered ${all.status}.`);
	const versions = ((await all.json()) as Release[])
		.filter((r) => !r.draft && /^v\d/.test(r.tag_name))
		.sort((a, b) => compareVersions(b.tag_name, a.tag_name));
	// stable: the newest full release, or the newest pre-release when there is none.
	const full = versions.filter((r) => !r.prerelease);
	const offered = channel === "stable" && full.length > 0 ? full : versions;
	return offered.find(
		(r) => upTo === undefined || compareVersions(r.tag_name, upTo) <= 0,
	);
}

/**
 * The version of the binary on disk, which an update replaces while this process keeps running
 * the old one. Without a standalone binary (npm), the version running.
 */
export function installedVersion(): string {
	if (!isStandalone()) return VERSION;
	try {
		const out = execFileSync(process.execPath, ["--version"], {
			encoding: "utf8",
			timeout: 15_000,
		});
		return /Free-Context v?(\S+)/.exec(out)?.[1] ?? VERSION;
	} catch {
		return VERSION;
	}
}

export interface UpdateResult {
	/** What happened, in one sentence for a person. */
	message: string;
	updated: boolean;
	latest?: string | undefined;
	/** `latest` is newer than the version installed. */
	available?: boolean;
}

export interface UpdateOptions {
	checkOnly?: boolean;
	fetchFn?: Fetch;
	executable?: string;
	/** Leaves a version published less than this ago: it may still be withdrawn. */
	minAgeMs?: number;
	/** The version that fixes a critical flaw: up to it, a release does not wait for its age. */
	urgent?: string | undefined;
	/** Called as the binary arrives: bytes received, and the total (0 when unknown). */
	onProgress?: (received: number, total: number) => void;
}

/**
 * Checks the channel's release and, unless `checkOnly`, replaces this binary with it. The new
 * version is used from the next start.
 */
export function update(
	dataDir: string,
	options: UpdateOptions = {},
): Promise<UpdateResult> {
	return traced("update", { checkOnly: options.checkOnly }, () =>
		checkAndInstall(dataDir, options),
	);
}

async function checkAndInstall(
	dataDir: string,
	options: UpdateOptions,
): Promise<UpdateResult> {
	const fetchFn = options.fetchFn ?? fetch;
	const unchanged = (message: string, latest?: string, available = false) => ({
		updated: false,
		latest,
		available,
		message,
	});
	const { channel } = readUpdateSettings(dataDir);
	const executable = options.executable ?? process.execPath;
	const fromSource =
		channel === "main" || (!options.executable && !isStandalone());
	if (fromSource && !options.checkOnly)
		return unchanged(
			"Built from source: run the install script again to update.",
		);
	const name = assetName();
	if (!name && !fromSource)
		return unchanged("No binary is published for this system.");
	// This process may be older than the binary on disk: another one may have updated it.
	const current = options.executable ? VERSION : installedVersion();

	const { minAgeMs, urgent } = options;
	const tooRecent = (r: Release) =>
		minAgeMs !== undefined &&
		(urgent === undefined || compareVersions(r.tag_name, urgent) > 0) &&
		Date.now() - Date.parse(r.published_at ?? "") < minAgeMs;
	let release = await findRelease(channel, fetchFn);
	// A normal version came out just after the critical one: that one first.
	if (release && urgent !== undefined && tooRecent(release))
		release = (await findRelease(channel, fetchFn, urgent)) ?? release;
	const newer = (a: string, b: string) => compareVersions(a, b) > 0;
	if (!release || !newer(release.tag_name, current))
		return unchanged(
			`Free-Context ${current} is up to date (${channel} channel).`,
			release?.tag_name,
		);
	if (options.checkOnly)
		return unchanged(
			fromSource
				? `Free-Context ${release.tag_name} is available (you have ${builtFrom() ?? VERSION}, built from source): run the install script again.`
				: `Free-Context ${release.tag_name} is available (you have ${current}): run free-context update.`,
			release.tag_name,
			true,
		);
	if (tooRecent(release))
		return unchanged(
			`${release.tag_name} has just been released: it will be installed a little later.`,
			release.tag_name,
			true,
		);

	const { left } = readVersions(dataDir);
	// minAgeMs: this install was not asked for by a person.
	if (minAgeMs !== undefined && left && !newer(release.tag_name, left))
		return unchanged(
			`You went back from ${left} to ${current}: only a newer version installs itself.`,
			release.tag_name,
			true,
		);

	const asset = release.assets.find((a) => a.name === name);
	const expected = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest ?? "")?.[1];
	if (!asset || !expected)
		return unchanged(
			`${release.tag_name} has no ${asset ? "checksum" : "binary"} for this system yet: try again later.`,
			release.tag_name,
		);
	const url = asset.browser_download_url;
	const response = await fetchFn(url, {
		headers: { "user-agent": "free-context-updater" },
		signal: AbortSignal.timeout(600_000),
	});
	if (!response.ok || !response.body)
		throw new Error(`Download failed (HTTP ${response.status}): ${url}`);
	const total = Number(response.headers.get("content-length")) || 0;
	const parts: Uint8Array[] = [];
	let received = 0;
	for await (const part of response.body) {
		parts.push(part);
		received += part.length;
		options.onProgress?.(received, total);
	}
	const binary = Buffer.concat(parts);
	const actual = createHash("sha256").update(binary).digest("hex");
	if (actual !== expected)
		throw new Error(
			`The downloaded binary does not match its published SHA-256: nothing was changed.`,
		);

	// Another Free-Context may have installed it during the download.
	if (!options.executable && installedVersion() !== current)
		return unchanged(
			"Free-Context was updated by another of its processes meanwhile.",
			release.tag_name,
		);
	changeVersion(
		dataDir,
		executable,
		binary,
		current,
		release.tag_name.replace(/^v/, ""),
	);
	return {
		updated: true,
		latest: release.tag_name,
		message: `Free-Context updated from ${current} to ${release.tag_name}: restart your agent (and the dashboard) to use it.`,
	};
}
