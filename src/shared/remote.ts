// Remote access: whether the shared server answers MCP clients other than the Free-Context
// light client, such as a custom connector in Claude.ai or the Claude mobile app.
// Off by default on a server that only listens on this machine, on by default otherwise
// ("server only" install). remote.json in the data folder overrides the default.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

export const REMOTE_FILE = "remote.json";
export const remoteFileSchema = z.object({ enabled: z.boolean() });

/** The default for a server listening on `host`: on unless it is only reachable from here. */
export function remoteByDefault(host: string): boolean {
	return !["127.0.0.1", "::1", "localhost"].includes(host);
}

/** Read at each request, so a change from the dashboard or the command line applies at once. */
export function remoteAccessEnabled(
	dataDir: string,
	byDefault: boolean,
): boolean {
	try {
		return remoteFileSchema.parse(
			JSON.parse(readFileSync(join(dataDir, REMOTE_FILE), "utf8")),
		).enabled;
	} catch {
		return byDefault; // no file, or an invalid one: the default
	}
}

export function setRemoteAccess(dataDir: string, enabled: boolean): void {
	writeFileSync(
		join(dataDir, REMOTE_FILE),
		`${JSON.stringify({ enabled }, null, "\t")}\n`,
	);
}
