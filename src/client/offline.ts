// What a light client indexed while its team server was away, sent to the server once it is back,
// so the team finds it there. Only what was indexed here during the outage: the local index may
// hold older things (from before this machine joined a team) that never leave it.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { findSecret } from "../core/secrets.js";
import { Store } from "../core/store.js";

/** Where the outage started, or where an interrupted sending stopped: what is still to send. */
const STATE_FILE = "offline-sync.json";

/** The server went away: from now on, what is indexed here is to be sent. Kept if already set. */
export function markOffline(dataDir: string, now = Date.now()): void {
	const file = join(dataDir, STATE_FILE);
	if (!existsSync(file)) writeFileSync(file, JSON.stringify({ since: now }));
}

/** One indexed text, as ctx_index on the server takes it. */
export interface OfflineText {
	source: string;
	content: string;
	/** What is left of its lifetime (command outputs: a day). Absent: permanent. */
	ttlHours?: number;
}

export interface OfflineReport {
	sent: number;
	/** Kept here: refused by a Protect rule, or holding something that looks like a secret. */
	kept: string[];
}

/**
 * Sends, oldest first, what was indexed since the outage started. After each text the starting
 * point moves on, so that a server going away again only delays the rest; a text sent twice
 * replaces itself on the server. Once all is sent, nothing is left to send.
 */
export async function sendOffline(
	dataDir: string,
	send: (text: OfflineText) => Promise<void>,
	refusal: (source: string) => string | undefined,
	now = Date.now(),
): Promise<OfflineReport | undefined> {
	const file = join(dataDir, STATE_FILE);
	if (!existsSync(file)) return undefined;
	const { since } = JSON.parse(readFileSync(file, "utf8")) as { since: number };
	const store = new Store(join(dataDir, "index.sqlite"));
	const report: OfflineReport = { sent: 0, kept: [] };
	try {
		for (const text of store.indexedSince(since)) {
			if (text.expiresAt !== null && text.expiresAt <= now) continue;
			if (refusal(text.source) || findSecret(text.content))
				report.kept.push(text.source);
			else {
				await send({
					source: text.source,
					content: text.content,
					...(text.expiresAt === null
						? {}
						: { ttlHours: (text.expiresAt - now) / 3_600_000 }),
				});
				report.sent++;
			}
			writeFileSync(file, JSON.stringify({ since: text.indexedAt }));
		}
	} finally {
		store.close();
	}
	rmSync(file);
	return report;
}
