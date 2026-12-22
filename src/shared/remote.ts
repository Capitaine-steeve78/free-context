// Remote access: whether the shared server answers MCP clients other than the Free-Context
// light client, such as a custom connector in Claude.ai or the Claude mobile app.
// Off by default on a server that only listens on this machine, on by default otherwise
// ("server only" install). remote.json in the data folder overrides the default.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { writeJson } from "../core/config.js";

export const REMOTE_FILE = "remote.json";
export const remoteFileSchema = z.object({
	/** Not set: the default for the server's address (remoteByDefault). */
	enabled: z.boolean().optional(),
	/** The team server's own dashboard (port 8788), where each person signs in with their token. */
	dashboard: z.boolean().optional(),
});
type RemoteFile = z.infer<typeof remoteFileSchema>;

function readRemoteFile(dataDir: string): RemoteFile | undefined {
	try {
		return remoteFileSchema.parse(
			JSON.parse(readFileSync(join(dataDir, REMOTE_FILE), "utf8")),
		);
	} catch {
		return undefined; // no file, or an invalid one: the defaults
	}
}

/** The default for a server listening on `host`: on unless it is only reachable from here. */
export function remoteByDefault(host: string): boolean {
	return !isLoopback(host);
}

/** True for the names of this machine itself. */
export function isLoopback(host: string): boolean {
	return host === "127.0.0.1" || host === "::1" || host === "localhost";
}

/** The name in a Host header, without the port. */
export function hostname(host: string | undefined): string {
	if (!host) return "";
	// "[::1]:8788" → "::1", "localhost:8788" → "localhost"
	return host.startsWith("[")
		? host.slice(1, host.indexOf("]"))
		: (host.split(":")[0] ?? "");
}

/** Read at each request, so a change from the dashboard or the command line applies at once. */
export function remoteAccessEnabled(
	dataDir: string,
	byDefault: boolean,
): boolean {
	return readRemoteFile(dataDir)?.enabled ?? byDefault;
}

export function setRemoteAccess(dataDir: string, enabled: boolean): void {
	writeJson(join(dataDir, REMOTE_FILE), {
		...readRemoteFile(dataDir),
		enabled,
	});
}

/**
 * The team server's dashboard: off unless turned on (undefined: never chosen, so that a server
 * from before 0.7.0 can say why its dashboard no longer starts).
 */
export function serverDashboard(dataDir: string): boolean | undefined {
	return readRemoteFile(dataDir)?.dashboard;
}

export function setServerDashboard(dataDir: string, enabled: boolean): void {
	writeJson(join(dataDir, REMOTE_FILE), {
		...readRemoteFile(dataDir),
		dashboard: enabled,
	});
}
