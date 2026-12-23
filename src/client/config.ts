// Is this machine connected to a shared server? Read by cli.ts at every start, so it stays tiny.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../core/config.js";
import { teamProtectFile } from "../core/project.js";

export interface RemoteConfig {
	/** Base address of the shared server, e.g. http://server:8789 */
	server: string;
	/** The developer's team token. */
	token: string;
	/**
	 * When the server is back after an outage, send it what was indexed here meanwhile, so the
	 * team finds it. Default: yes; `"sendOffline": false` in client.json keeps it here.
	 */
	sendOffline?: boolean;
}

/** client.json in the data folder, written by `free-context install --connect`. */
export const CLIENT_FILE = "client.json";

/** The shared server to use, or undefined for the all-local mode (the default). */
export function readClientConfig(
	env: NodeJS.ProcessEnv = process.env,
): RemoteConfig | undefined {
	let config: Partial<RemoteConfig> = {};
	try {
		config = JSON.parse(
			readFileSync(join(loadConfig(env).dataDir, CLIENT_FILE), "utf8"),
		);
	} catch {
		// no file: all-local, unless the variables say otherwise
	}
	const server = env.FREE_CONTEXT_SERVER ?? config.server;
	const token = env.FREE_CONTEXT_TOKEN ?? config.token;
	if (!server || !token) return undefined;
	return {
		server: baseAddress(server),
		token,
		...(config.sendOffline === false ? { sendOffline: false } : {}),
	};
}

/** The server's address, accepted with or without the /mcp path. */
export const baseAddress = (url: string): string =>
	url.replace(/\/+$/, "").replace(/\/mcp$/, "");

/** The project's team Protect rules as raw text, for the server to check. */
export function readTeamProtect(cwd?: string): string | undefined {
	try {
		return readFileSync(teamProtectFile(cwd), "utf8");
	} catch {
		return undefined;
	}
}
