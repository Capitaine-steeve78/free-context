// What a light client indexed while its team server was away, sent to the server once it is back,
// so the team finds it there. Only what was indexed here during the outage: the local index may
// hold older things (from before this machine joined a team) that never leave it.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { findSecret } from "../core/secrets.js";
import { Store } from "../core/store.js";

/**
 * Which server went away and since when, then the last text sent if a sending was interrupted:
 * what is still to send, and to whom. Never to another server: the person may have changed team.
 */
export const OFFLINE_FILE = "offline-sync.json";

interface State {
	server: string;
	since: number;
	/** The last text sent (its number in the index): the sending goes on after it. */
	afterId?: number;
}

function readState(dataDir: string): State | undefined {
	try {
		return JSON.parse(readFileSync(join(dataDir, OFFLINE_FILE), "utf8"));
	} catch {
		return undefined;
	}
}

/**
 * `server` went away: from now on, what is indexed here is to be sent to it. An outage of the
 * same server that is still to send keeps its start; another server's is replaced.
 */
export function markOffline(
	dataDir: string,
	server: string,
	now = Date.now(),
): void {
	if (readState(dataDir)?.server === server) return;
	writeFileSync(
		join(dataDir, OFFLINE_FILE),
		JSON.stringify({ server, since: now } satisfies State),
	);
}

/** Nothing is to be sent any more (this machine joins another server, or leaves its team). */
export function forgetOffline(dataDir: string): void {
	rmSync(join(dataDir, OFFLINE_FILE), { force: true });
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
	server: string,
	send: (text: OfflineText) => Promise<void>,
	/** Why a Protect rule refuses reading this file (or this source name), or undefined. */
	refusal: (path: string) => Promise<string | undefined>,
	now = Date.now(),
): Promise<OfflineReport | undefined> {
	const file = join(dataDir, OFFLINE_FILE);
	const state = readState(dataDir);
	if (!state) return undefined;
	if (state.server !== server) {
		forgetOffline(dataDir);
		return undefined;
	}
	const store = new Store(join(dataDir, "index.sqlite"));
	const report: OfflineReport = { sent: 0, kept: [] };
	try {
		for (const text of store.indexedSince(state.since, state.afterId)) {
			if (text.expiresAt !== null && text.expiresAt <= now) continue;
			if (
				findSecret(text.content) ||
				(await refusal(text.source)) ||
				(text.path !== null && (await refusal(text.path)))
			)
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
			writeFileSync(
				file,
				JSON.stringify({
					server,
					since: text.indexedAt,
					afterId: text.id,
				} satisfies State),
			);
		}
	} finally {
		store.close();
	}
	rmSync(file);
	return report;
}
