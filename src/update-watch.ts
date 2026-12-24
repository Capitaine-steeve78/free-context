// Updates that install themselves. While Free-Context runs, it reads every five minutes a small file
// of the repository (docs/updates.json, written by the release workflow): the newest version of each
// channel, and the oldest one without a known critical flaw.
//   - a critical security update is installed at once;
//   - another version about an hour after its release, which leaves time to withdraw a bad one.
// The file only says when to look: what is installed is always the channel's official release, checked
// by update(). With automatic updates off, or a program built from source, a critical update is only
// announced, to the agent and in the dashboard.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { isStandalone } from "./assets.js";
import { writeJson } from "./core/config.js";
import { errorMessage } from "./core/errors.js";
import {
	installedVersion,
	readUpdateSettings,
	type UpdateResult,
	update,
} from "./update.js";
import { VERSION } from "./version.js";
import { compareVersions, readVersions } from "./versions.js";

const ANNOUNCED_URL =
	"https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/docs/updates.json";
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const LOOK_EVERY_MS = 5 * MINUTE_MS;

const version = z.string().regex(/^\d+\.\d+\.\d+$/);
const channel = z.object({ version, publishedAt: z.iso.datetime() });
export const announcedSchema = z.object({
	stable: channel,
	prerelease: channel,
	/** Every version before this one has a critical flaw. */
	security: version,
});

/** Shared by every Free-Context running on this machine, so that only one of them asks each time. */
const STATE_FILE = "update-state.json";
const stateSchema = z.object({
	lookedAt: z.number().default(0),
	triedAt: z.number().default(0),
	/** The version that attempt was for. */
	triedFor: z.string().default(""),
	announced: announcedSchema.optional(),
});

function readState(file: string): z.infer<typeof stateSchema> {
	if (existsSync(file))
		try {
			return stateSchema.parse(JSON.parse(readFileSync(file, "utf8")));
		} catch {} // half written or damaged: looked up again
	return stateSchema.parse({});
}

let alert: string | undefined;
/** Does this process answer the person's own agent? */
let toAgent = false;
/** The last alert given to it. */
let told: string | undefined;

/** Is a critical flaw known in this version, from the last look at docs/updates.json? */
export function hasKnownFlaw(dataDir: string, version: string): boolean {
	const { announced } = readState(join(dataDir, STATE_FILE));
	return (
		announced !== undefined && compareVersions(version, announced.security) < 0
	);
}

/** What the person must know about a critical update, or undefined. */
export const updateAlert = (): string | undefined => alert;

/** The same for the agent, once: added to the first tool result that follows. */
export function alertForAgent(): string | undefined {
	if (!toAgent || !alert || alert === told) return undefined;
	told = alert;
	return `[Free-Context] ${alert} Tell the user now. Never stop or restart the agent yourself.`;
}

function setAlert(text: string | undefined): void {
	// stderr: the agent's MCP log, or the team server's.
	if (text && text !== alert) console.error(`free-context: ${text}`);
	alert = text;
}

/** One look, and the install if it is time for it. */
export async function lookForUpdate(
	dataDir: string,
	options: {
		fetchFn?: typeof fetch;
		now?: number;
		/** Can this program replace itself? */
		installable?: boolean;
		install?: (urgent?: string) => Promise<UpdateResult>;
		installed?: () => string;
	} = {},
): Promise<void> {
	const now = options.now ?? Date.now();
	const installed = options.installed ?? installedVersion;
	const file = join(dataDir, STATE_FILE);
	const state = readState(file);
	// Math.abs: a clock set back must not stop the updates.
	const since = (time: number) => Math.abs(now - time);
	// A little less than the time between two looks, which is never exact.
	if (since(state.lookedAt) > LOOK_EVERY_MS - MINUTE_MS) {
		state.lookedAt = now;
		writeJson(file, state); // first, so that another process does not ask too
		try {
			const response = await (options.fetchFn ?? fetch)(ANNOUNCED_URL, {
				headers: { "user-agent": "free-context-updater" },
				signal: AbortSignal.timeout(15_000),
			});
			if (response.ok) {
				state.announced = announcedSchema.parse(await response.json());
				writeJson(file, state);
			}
		} catch {} // offline: the last answer still holds
	}

	const { announced } = state;
	const settings = readUpdateSettings(dataDir);
	const automatic =
		settings.auto &&
		settings.channel !== "main" &&
		(options.installable ?? isStandalone());
	const newer = (v: string) => compareVersions(v, VERSION) > 0;
	const latest =
		announced?.[settings.channel === "stable" ? "stable" : "prerelease"];
	const critical = announced !== undefined && newer(announced.security);
	const safe = () =>
		announced !== undefined &&
		compareVersions(installed(), announced.security) >= 0;

	if (automatic && !(critical && safe())) {
		const { left } = readVersions(dataDir);
		// The person went back to an older version: only one newer than the version left.
		const wantedAgain = (v: string) => !left || compareVersions(v, left) > 0;
		const due =
			(critical && wantedAgain(announced.security)) ||
			(latest !== undefined &&
				newer(latest.version) &&
				wantedAgain(latest.version) &&
				now - Date.parse(latest.publishedAt) >= HOUR_MS) ||
			// Once a day anyway, in case the file is out of reach or out of date.
			since(state.triedAt) >= 24 * HOUR_MS;
		// Another process may be at it, and a failed install must not download again at each look.
		const wanted = (critical ? announced.security : latest?.version) ?? "";
		if (
			due &&
			state.triedFor === wanted &&
			since(state.triedAt) < (critical ? 15 * MINUTE_MS : HOUR_MS)
		)
			return;
		if (due) {
			writeJson(file, { ...state, triedAt: now, triedFor: wanted });
			const install =
				options.install ??
				((urgent) => update(dataDir, { minAgeMs: HOUR_MS, urgent }));
			try {
				const result = await install(critical ? announced.security : undefined);
				if (result.updated) console.error(`free-context: ${result.message}`);
			} catch (error) {
				console.error(`free-context: update failed: ${errorMessage(error)}`);
			}
		}
	}

	if (!critical) return setAlert(undefined);
	setAlert(
		safe()
			? `Critical security update installed (you still run ${VERSION}): restart your agent (and the dashboard) to use it.`
			: `Free-Context ${VERSION} has a critical security flaw, fixed in ${announced.security}: run free-context update, or the install script again if it was built from source.`,
	);
}

/** Looks now, then every five minutes, until the function returned is called. `tellAgent`: this process answers the person's own agent. */
export function watchUpdates(dataDir: string, tellAgent = false): () => void {
	toAgent = tellAgent;
	if (process.env.CI) return () => {}; // no network in CI
	const look = () =>
		lookForUpdate(dataDir).catch((error) =>
			console.error(
				`free-context: looking for updates failed: ${errorMessage(error)}`,
			),
		);
	void look();
	const timer = setInterval(look, LOOK_EVERY_MS).unref();
	return () => clearInterval(timer);
}
