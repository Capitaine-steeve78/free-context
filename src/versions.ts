// The versions of the standalone binary on this machine: the one installed, and the last few it
// replaced, kept in the data folder so that an admin can go back to one from the dashboard.
import { createHash } from "node:crypto";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { zstdCompressSync, zstdDecompressSync } from "node:zlib";
import { z } from "zod";
import { isStandalone } from "./assets.js";
import { readSettings, writeJson } from "./core/config.js";
import { errorMessage } from "./core/errors.js";

/** How many earlier versions are kept, besides the one installed. */
const KEPT_VERSIONS = 3;
/** In the data folder: the binaries, and the list of them. */
const FOLDER = "versions";
const LIST_FILE = join(FOLDER, "versions.json");

const listSchema = z.object({
	/** Newest first, by the date they were replaced. */
	kept: z
		.array(
			z.object({
				// Also a file name: nothing that could lead out of the folder.
				version: z.string().regex(/^\d+\.\d+\.\d+(-[\w.-]+)?$/),
				sha256: z.string(),
				replacedAt: z.number(),
			}),
		)
		.default([]),
	/** The person went back from this version: up to it, no update installs itself. */
	left: z.string().optional(),
});

export const readVersions = (dataDir: string) =>
	readSettings(dataDir, LIST_FILE, listSchema);

const sha256 = (data: Buffer) =>
	createHash("sha256").update(data).digest("hex");

const keptFile = (dataDir: string, version: string) =>
	join(dataDir, FOLDER, `free-context-${version}.zst`);

function discard(file: string): void {
	try {
		rmSync(file, { force: true });
	} catch {} // it stays, and the next change of version tries again
}

/**
 * Installs `binary`, version `to`, in place of `executable`, version `from`, which is kept. Going
 * back to an older version is remembered until a version at least as new is installed again.
 */
export function changeVersion(
	dataDir: string,
	executable: string,
	binary: Buffer,
	from: string,
	to: string,
): void {
	const list = readVersions(dataDir);
	const others = list.kept.filter(
		({ version }) => version !== from && version !== to,
	);
	const file = keptFile(dataDir, from);
	let replaced: typeof list.kept = [];
	try {
		const old = readFileSync(executable);
		mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
		// 50 MB instead of 176, in about a second.
		writeFileSync(file, zstdCompressSync(old), { mode: 0o600 });
		replaced = [{ version: from, sha256: sha256(old), replacedAt: Date.now() }];
	} catch (error) {
		// A full disk must not stop an update, which may fix a security flaw.
		console.error(
			`free-context: version ${from} could not be kept: ${errorMessage(error)}`,
		);
		discard(file);
	}
	try {
		replaceExecutable(executable, binary);
	} catch (error) {
		if (!list.kept.some(({ version }) => version === from)) discard(file);
		throw error;
	}

	const kept = [...replaced, ...others].slice(0, KEPT_VERSIONS);
	const newest =
		list.left && compareVersions(list.left, from) > 0 ? list.left : from;
	try {
		writeJson(join(dataDir, LIST_FILE), {
			kept,
			...(compareVersions(to, newest) < 0 ? { left: newest } : {}),
		});
		const names = kept.map(({ version }) =>
			basename(keptFile(dataDir, version)),
		);
		for (const name of readdirSync(join(dataDir, FOLDER)))
			if (name.startsWith("free-context-") && !names.includes(name))
				rmSync(join(dataDir, FOLDER, name), { force: true });
	} catch (error) {
		console.error(
			`free-context: the list of kept versions could not be written: ${errorMessage(error)}`,
		);
	}
}

/** Goes back to a kept version, used from the next start. Returns what happened, for a person. */
export function restoreVersion(
	dataDir: string,
	version: string,
	installed: string,
	executable = process.execPath,
): string {
	// Without the standalone binary, the program running is Node.js itself.
	if (executable === process.execPath && !isStandalone())
		throw new Error(
			"Built from source: run the install script with the version you want.",
		);
	const entry = readVersions(dataDir).kept.find((k) => k.version === version);
	const file = keptFile(dataDir, version);
	if (!entry || !existsSync(file))
		throw new Error(`Version ${version} is not kept on this machine.`);
	let binary: Buffer | undefined;
	try {
		binary = zstdDecompressSync(readFileSync(file));
	} catch {} // damaged: said below
	if (!binary || sha256(binary) !== entry.sha256)
		throw new Error(
			`The kept file of version ${version} is damaged: nothing was changed.`,
		);
	changeVersion(dataDir, executable, binary, installed, version);
	return `Free-Context went back from ${installed} to ${version}: restart your agent (and the dashboard) to use it.`;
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
