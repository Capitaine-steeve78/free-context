// `free-context install --connect <url> --token <t>`: makes this machine a thin client.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { loadConfig, writeJson } from "../core/config.js";
import { errorMessage } from "../core/errors.js";
import { baseAddress, CLIENT_FILE } from "./config.js";
import { forgetOffline } from "./offline.js";

/**
 * Turns this machine into a thin client of a shared server: saves the address and the token in
 * client.json. The agent setup that follows is the same; `serve` and `hook` read that file.
 */
export async function connectToServer(
	url: string,
	token: string | undefined,
): Promise<void> {
	if (!token || /\s/.test(token)) {
		console.error(
			"--connect needs your team token (one word, fc_...): --token, or FREE_CONTEXT_TOKEN.",
		);
		process.exit(2);
	}
	let server: string;
	try {
		server = baseAddress(new URL(url).href);
	} catch {
		console.error(`Not a valid address: ${url}`);
		process.exit(2);
	}
	// An empty Protect check is the cheapest call that proves the token is accepted.
	try {
		const response = await fetch(`${server}/protect-check`, {
			method: "POST",
			headers: {
				authorization: `Bearer ${token}`,
				"content-type": "application/json",
			},
			body: JSON.stringify({ commands: [], cwd: "." }),
			signal: AbortSignal.timeout(10_000),
		});
		if (response.status === 401) {
			console.error("The server refused this token.");
			process.exit(1);
		}
		if (!response.ok) throw new Error(`answered ${response.status}`);
		console.log(`✓ Connected to ${server}`);
	} catch (error) {
		console.error(
			`! ${server} cannot be reached now (${errorMessage(error)}). ` +
				"Saved anyway: until it answers, Free-Context works in local mode.",
		);
	}
	const { dataDir } = loadConfig();
	mkdirSync(dataDir, { recursive: true });
	// The token is a secret: readable by this user only (ignored on Windows, where the profile is private).
	writeJson(join(dataDir, CLIENT_FILE), { server, token }, { mode: 0o600 });
	// What was indexed during an outage of the previous server is not for this one.
	forgetOffline(dataDir);
}
