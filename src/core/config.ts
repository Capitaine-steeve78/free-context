import {
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { z } from "zod";

export interface Config {
	/** Folder where the SQLite databases are stored. */
	dataDir: string;
}

/** Reads the configuration from environment variables, with per-OS default values. */
export function loadConfig(
	env: NodeJS.ProcessEnv = process.env,
	platform = process.platform,
): Config {
	return {
		dataDir: env.FREE_CONTEXT_DATA_DIR ?? defaultDataDir(env, platform),
	};
}

function defaultDataDir(
	env: NodeJS.ProcessEnv,
	platform: NodeJS.Platform,
): string {
	if (platform === "win32") {
		// Not under AppData: the Claude desktop app (an MSIX package) redirects what the programs it
		// starts write there into its own private copy, so the agent's MCP server and a dashboard
		// started from a terminal would each see different data.
		const dir = join(env.USERPROFILE ?? homedir(), ".free-context");
		moveFromAppData(oldWindowsDir(env), dir);
		return dir;
	}
	if (platform === "darwin")
		return join(homedir(), "Library", "Application Support", "free-context");
	return join(
		env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"),
		"free-context",
	);
}

const oldWindowsDir = (env: NodeJS.ProcessEnv) =>
	join(env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "free-context");

/**
 * Every folder that holds data, for an uninstall. The old Windows one comes first: left behind
 * alone, it would be copied again by the next install.
 */
export function dataFolders(
	env: NodeJS.ProcessEnv = process.env,
	platform = process.platform,
): string[] {
	const { dataDir } = loadConfig(env, platform);
	const old =
		platform === "win32" && !env.FREE_CONTEXT_DATA_DIR
			? [oldWindowsDir(env)]
			: [];
	return [...old.filter((dir) => existsSync(dir)), resolve(dataDir)];
}

const MOVED_MARKER = "moved-from-appdata.txt";

/**
 * Before version 0.3.0 the Windows data folder was %LOCALAPPDATA%\free-context: it is copied
 * once into the new one (the old one is left as it was).
 */
function moveFromAppData(oldDir: string, newDir: string): void {
	const marker = join(newDir, MOVED_MARKER);
	if (existsSync(marker) || !existsSync(oldDir)) return;
	try {
		cpSync(oldDir, newDir, {
			recursive: true,
			force: false,
			errorOnExist: false,
		});
		writeFileSync(
			marker,
			`Copied from ${oldDir} on ${new Date().toISOString()}.\n`,
		);
	} catch {
		// Not worth stopping for: the next start tries again.
	}
}

/** A settings file of the data folder. Missing or broken: the schema's defaults. */
export function readSettings<T extends z.ZodType>(
	dataDir: string,
	file: string,
	schema: T,
): z.output<T> {
	try {
		return schema.parse(JSON.parse(readFileSync(join(dataDir, file), "utf8")));
	} catch {
		// A broken file is shown in the dashboard.
		return schema.parse({});
	}
}

/** Writes a file a person may read and edit: indented JSON. Creates its folder when needed. */
export function writeJson(
	file: string,
	value: unknown,
	options: { mode?: number } = {},
): void {
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, `${JSON.stringify(value, null, "\t")}\n`, options);
}
