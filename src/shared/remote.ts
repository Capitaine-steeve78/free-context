// Remote access: whether the shared server answers MCP clients other than the Free-Context
// light client, such as a custom connector in Claude.ai or the Claude mobile app.
// Off by default on a server that only listens on this machine, on by default otherwise
// ("server only" install). remote.json in the data folder overrides the default.
import { existsSync, readFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { z } from "zod";
import { writeJson } from "../core/config.js";
import { fromLocalNetwork } from "./network.js";

export const REMOTE_FILE = "remote.json";
export const remoteFileSchema = z.object({
	/** Not set: the default for the server's address (remoteByDefault). */
	enabled: z.boolean().optional(),
	/** The team server's own dashboard (port 8788), where each person signs in with their token. */
	dashboard: z.boolean().optional(),
	/** An admin's token only gives a member's rights to a request from outside the local network. */
	adminLocalOnly: z.boolean().optional(),
	/** Connectors are not given the tools that read web pages. */
	noWebTools: z.boolean().optional(),
	/** Text each account may keep in the index. Not set: DEFAULT_ACCOUNT_MEGABYTES. */
	accountMegabytes: z.number().int().positive().optional(),
});
/** About ten times as much on the disk, with the search indexes. */
export const DEFAULT_ACCOUNT_MEGABYTES = 200;
type RemoteFile = z.infer<typeof remoteFileSchema>;

function readRemoteFile(dataDir: string): RemoteFile | undefined {
	const file = join(dataDir, REMOTE_FILE);
	try {
		return remoteFileSchema.parse(JSON.parse(readFileSync(file, "utf8")));
	} catch {
		// No file: the defaults. An invalid one may have held restrictions: they stay on.
		return existsSync(file)
			? { adminLocalOnly: true, noWebTools: true }
			: undefined;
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

/**
 * A team account, with the rights it has where the request comes from: an admin outside the local
 * network is a member when remote.json reserves the administration to it.
 */
export function accountFrom<T extends { role: "admin" | "member" }>(
	req: IncomingMessage,
	dataDir: string,
	account: T,
): T & { away?: boolean } {
	return account.role === "admin" && refusesAdmin(req, dataDir)
		? { ...account, role: "member", away: true }
		: account;
}

/** Whether the administration is refused to this request because of where it comes from. */
export function refusesAdmin(req: IncomingMessage, dataDir: string): boolean {
	return (
		readRemoteFile(dataDir)?.adminLocalOnly === true && !fromLocalNetwork(req)
	);
}

export function webToolsForConnectors(dataDir: string): boolean {
	return readRemoteFile(dataDir)?.noWebTools !== true;
}

/** The most text an account may keep in the shared index, in bytes. */
export function accountBytes(dataDir: string): number {
	return (
		(readRemoteFile(dataDir)?.accountMegabytes ?? DEFAULT_ACCOUNT_MEGABYTES) *
		1_000_000
	);
}
