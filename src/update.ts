// Updates the standalone binary from GitHub Releases: `free-context update`, the dashboard's
// Update button, and a check at most once a day when the MCP server starts.
// The new binary must match the SHA-256 published next to it by the release workflow.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	chmodSync,
	existsSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { isStandalone } from "./assets.js";
import { writeJson } from "./core/config.js";
import { errorMessage } from "./core/errors.js";
import { VERSION } from "./version.js";

const REPO = "Capitaine-steeve78/free-context";
const API = `https://api.github.com/repos/${REPO}/releases`;
const DAY_MS = 24 * 60 * 60 * 1000;

/** update.json in the data folder (written by the install scripts, editable in the dashboard). */
export const updateFileSchema = z.object({
	/** stable: full releases (the newest pre-release when there is none); prerelease: the newest
	 *  release of all; main: built from source, so not updated from here. */
	channel: z.enum(["stable", "prerelease", "main"]).default("stable"),
	/** Check, and install, once a day. */
	auto: z.boolean().default(true),
	/** The agent may install the update itself (ctx_update). */
	agent: z.boolean().default(true),
});
export type UpdateSettings = z.infer<typeof updateFileSchema>;
export const UPDATE_FILE = "update.json";
/** When the last daily check ran, kept apart from the settings the user edits. */
const LAST_CHECK_FILE = "update-last-check.txt";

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

/**
 * -1, 0 or 1, comparing versions as semver does: "v1.2.3" by its numbers, and a test version
 * comes before its final one, in the order of its label (0.5.2-dev001 < 0.5.2-dev002 < 0.5.2).
 */
export function compareVersions(a: string, b: string): number {
	const parse = (v: string) => {
		const [core = "", ...label] = v.replace(/^v/, "").split("-");
		return {
			numbers: core.split(".").map((n) => Number.parseInt(n, 10) || 0),
			label: label.join("-"), // "" for a final version
		};
	};
	const [x, y] = [parse(a), parse(b)];
	for (let i = 0; i < 3; i++) {
		const diff = (x.numbers[i] ?? 0) - (y.numbers[i] ?? 0);
		if (diff !== 0) return Math.sign(diff);
	}
	if (x.label === y.label) return 0;
	if (!x.label) return 1; // the final version comes after its test versions
	if (!y.label) return -1;
	// Dot-separated parts: numbers by value, and before words; words in ASCII order.
	const [p, q] = [x.label.split("."), y.label.split(".")];
	for (let i = 0; i < Math.max(p.length, q.length); i++) {
		const [m, n] = [p[i], q[i]];
		if (m === undefined) return -1;
		if (n === undefined) return 1;
		const [mNum, nNum] = [/^\d+$/.test(m), /^\d+$/.test(n)];
		if (mNum && nNum && Number(m) !== Number(n))
			return Math.sign(Number(m) - Number(n));
		if (mNum !== nNum) return mNum ? -1 : 1;
		if (m !== n) return m < n ? -1 : 1;
	}
	return 0;
}

type Fetch = typeof fetch;

async function github(url: string, fetchFn: Fetch): Promise<Response> {
	const headers: Record<string, string> = {
		"user-agent": "free-context-updater",
		accept: "application/vnd.github+json",
	};
	if (process.env.GITHUB_TOKEN)
		headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
	return fetchFn(url, { headers, signal: AbortSignal.timeout(60_000) });
}

interface Release {
	tag_name: string;
	/** Not published yet: only listed to a GITHUB_TOKEN that can write to the repository. */
	draft?: boolean;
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
): Promise<Release | undefined> {
	// Only tags v1.2.3 are versions of Free-Context: other releases hold files it downloads (the
	// embedding model, for one). Highest version first: GitHub does not list them in that order
	// (v0.5.2-dev002 came before v0.5.2).
	const all = await github(`${API}?per_page=30`, fetchFn);
	if (!all.ok) throw new Error(`GitHub answered ${all.status}.`);
	const versions = ((await all.json()) as Release[])
		.filter((r) => !r.draft && /^v\d/.test(r.tag_name))
		.sort((a, b) => compareVersions(b.tag_name, a.tag_name));
	// stable: the newest full release, or the newest pre-release when there is none.
	if (channel === "stable")
		return versions.find((r) => !r.prerelease) ?? versions[0];
	return versions[0];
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
}

/**
 * Checks the channel's release and, unless `checkOnly`, replaces this binary with it. The new
 * version is used from the next start.
 */
export async function update(
	dataDir: string,
	options: {
		checkOnly?: boolean;
		fetchFn?: Fetch;
		executable?: string;
		/** Called as the binary arrives: bytes received, and the total (0 when unknown). */
		onProgress?: (received: number, total: number) => void;
	} = {},
): Promise<UpdateResult> {
	const fetchFn = options.fetchFn ?? fetch;
	const unchanged = (message: string, latest?: string) => ({
		updated: false,
		latest,
		message,
	});
	const { channel } = readUpdateSettings(dataDir);
	if (channel === "main")
		return unchanged(
			"Installed from the main branch: run the install script again to update.",
		);
	const executable = options.executable ?? process.execPath;
	if (!options.executable && !isStandalone())
		return unchanged(
			"Installed with npm: run the install script again, or npm install -g, to update.",
		);
	const name = assetName();
	if (!name) return unchanged("No binary is published for this system.");

	const release = await findRelease(channel, fetchFn);
	if (!release || compareVersions(release.tag_name, VERSION) <= 0)
		return unchanged(
			`Free-Context ${VERSION} is up to date (${channel} channel).`,
			release?.tag_name,
		);
	if (options.checkOnly)
		return unchanged(
			`Free-Context ${release.tag_name} is available (you have ${VERSION}): run free-context update.`,
			release.tag_name,
		);

	const asset = release.assets.find((a) => a.name === name);
	// GitHub's own digest of the binary; the .sha256 file next to it for releases without one.
	const digest = /^sha256:([0-9a-f]{64})$/i.exec(asset?.digest ?? "")?.[1];
	const sum = release.assets.find((a) => a.name === `${name}.sha256`);
	if (!asset || (!digest && !sum))
		return unchanged(
			`${release.tag_name} has no ${asset ? "checksum" : "binary"} for this system yet: try again later.`,
			release.tag_name,
		);
	const download = async (
		url: string,
		onProgress?: (received: number, total: number) => void,
	) => {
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
			onProgress?.(received, total);
		}
		return Buffer.concat(parts);
	};
	const expected = (
		digest ??
		(await download(sum?.browser_download_url ?? ""))
			.toString("utf8")
			.trim()
			.split(/\s+/)[0]
	)?.toLowerCase();
	const binary = await download(asset.browser_download_url, options.onProgress);
	const actual = createHash("sha256").update(binary).digest("hex");
	if (actual !== expected)
		throw new Error(
			`The downloaded binary does not match its published SHA-256: nothing was changed.`,
		);

	replaceExecutable(executable, binary);
	return {
		updated: true,
		latest: release.tag_name,
		message: `Free-Context updated from ${VERSION} to ${release.tag_name}: restart your agent (and the dashboard) to use it.`,
	};
}

/**
 * Puts `binary` in place of `executable`. A running program cannot be overwritten on Windows but
 * can be renamed, so the old one is moved aside first; on Unix a rename replaces the name only.
 */
function replaceExecutable(executable: string, binary: Buffer): void {
	// One per process: two updates at the same time must not write the same file.
	const fresh = `${executable}.new-${process.pid}`;
	try {
		writeFileSync(fresh, binary);
		if (process.platform !== "win32") {
			chmodSync(fresh, 0o755);
			renameSync(fresh, executable);
			return;
		}
		// Old copies left by earlier updates; one still running cannot be deleted and stays.
		const folder = dirname(executable);
		for (const name of readdirSync(folder))
			if (name.startsWith(`${basename(executable)}.old`))
				try {
					rmSync(join(folder, name), { force: true });
				} catch {}
		const old = `${executable}.old-${Date.now()}`;
		renameSync(executable, old);
		try {
			renameSync(fresh, executable);
		} catch (error) {
			// An antivirus or a lock: without the old one back, there would be no program left.
			renameSync(old, executable);
			throw error;
		}
	} catch (error) {
		rmSync(fresh, { force: true });
		throw error;
	}
}

/**
 * The daily check, started in the background by the MCP server. Never throws, never waits:
 * a failed check (no network...) just tries again the next day.
 */
export function updateDaily(dataDir: string): void {
	const settings = readUpdateSettings(dataDir);
	// No network in CI, and only the standalone binary updates itself.
	if (!settings.auto || process.env.CI || !isStandalone()) return;
	const stamp = join(dataDir, LAST_CHECK_FILE);
	const last = existsSync(stamp) ? Number(readFileSync(stamp, "utf8")) : 0;
	if (Date.now() - last < DAY_MS) return;
	writeFileSync(stamp, String(Date.now()));
	update(dataDir)
		.then((result) => {
			if (result.updated) console.error(`free-context: ${result.message}`);
		})
		.catch((error) =>
			console.error(`free-context: update failed: ${errorMessage(error)}`),
		);
}
