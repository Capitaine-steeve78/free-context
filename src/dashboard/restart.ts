// The dashboard goes on with the new version by itself. The program running is watched: once an
// update, or a return to an earlier version, has replaced it, the port is freed and the new one is
// started with the same arguments, in the same terminal.
//
// The process a person started stays, waiting, so that Ctrl+C and the terminal work as before. The
// one it starts does the same job, and asks it for the next restart: never more than two processes.
// Those signed in stay so: their sessions go through a private channel between the two, never
// through the environment or a file, which other programs of this machine could read.
import { type ChildProcess, spawn } from "node:child_process";
import { unwatchFile, watchFile } from "node:fs";
import type { Server } from "node:http";
import type { Server as HttpsServer } from "node:https";
import { isStandalone } from "../assets.js";
import { installedVersion } from "../update.js";
import { VERSION } from "../version.js";

/** Session id → the token it was opened with, or null for the one-use link. */
export type Sessions = Map<string, { token: string | null; expires: number }>;
type SessionList = [string, { token: string | null; expires: number }][];

/** Tells the new process that another one started it, and will send it the sessions. */
const STARTED_BY = "FREE_CONTEXT_DASHBOARD_RESTARTED";
/** Time left to the requests being answered. */
const CLOSE_MS = 5_000;

/** on: a new version is started by itself. failed: it did not start, this one goes on. */
let state: "on" | "failed" | undefined;
export const restartState = () => state;

/** In a process started by a restart: the sessions of the one before. Otherwise undefined. */
export function handedOver(): Promise<Sessions | undefined> {
	const started = process.env[STARTED_BY] !== undefined && process.connected;
	delete process.env[STARTED_BY]; // not for the programs started from here
	if (!started) return Promise.resolve(undefined);
	// Nobody is left at the terminal: no dashboard stays behind.
	process.on("disconnect", () => process.exit());
	return new Promise((resolve) =>
		process.once("message", (sessions) =>
			resolve(new Map(sessions as SessionList)),
		),
	);
}

interface Restart {
	server: Server | HttpsServer;
	sessions: Sessions;
	/** This process was started by a restart (handedOver). */
	restarted: boolean;
	/** Starts listening again, when the new version did not start. */
	resume: () => void;
	/** Replaced in tests, where there is no standalone binary. */
	program?: {
		file: string;
		args: string[];
		watched: string;
		changed: () => boolean;
	};
	watchMs?: number;
}

/** Call once the dashboard listens. */
export function restartOnNewVersion(options: Restart): void {
	const { server, sessions, restarted, resume, watchMs = 2_000 } = options;
	const program =
		options.program ??
		(isStandalone()
			? {
					file: process.execPath,
					args: process.argv.slice(2),
					watched: process.execPath,
					// It also runs the new program once: a broken one is not switched to.
					changed: () => installedVersion() !== VERSION,
				}
			: undefined);
	if (restarted) process.send?.("ready");
	if (!program) return; // built from source: nothing replaces it while it runs
	const { file, args, watched, changed } = program;
	state = "on";

	const watch = () => watchFile(watched, { interval: watchMs }, check);
	const check = () => {
		if (!changed()) return;
		unwatchFile(watched, check);
		state = "on";
		console.log("Free-Context changed version: the dashboard restarts.");
		server.close(() => {
			clearTimeout(late);
			if (restarted)
				process.send?.([...sessions], undefined, {}, () => process.exit());
			else start([...sessions]);
		});
		const late = setTimeout(() => server.closeAllConnections(), CLOSE_MS);
	};

	let child: ChildProcess | undefined;
	const start = (list: SessionList) => {
		// An earlier version does not stop by itself with this process.
		if (!child)
			for (const signal of ["SIGTERM", "SIGHUP"] as const)
				process.on(signal, () => {
					child?.kill();
					process.exit();
				});
		child = spawn(file, args, {
			stdio: ["inherit", "inherit", "inherit", "ipc"],
			env: { ...process.env, [STARTED_BY]: "1" },
		});
		let ready = false;
		let next: SessionList | undefined;
		let ended = false;
		const end = (code: number | null) => {
			if (ended) return;
			ended = true;
			if (next) return start(next);
			// Stopped, or an earlier version, which does not say that it is ready.
			if (ready || code === 0) return process.exit(code ?? 1);
			state = "failed";
			console.error(
				"The new version of the dashboard did not start: this one goes on.",
			);
			sessions.clear();
			for (const [id, session] of list) sessions.set(id, session);
			resume();
			watch(); // the next version may start
		};
		child.on("message", (message) => {
			if (message === "ready") ready = true;
			else next = message as SessionList;
		});
		child.on("error", (error) => {
			console.error(error.message);
			end(1);
		});
		child.on("exit", end);
		child.send(list, () => {}); // a failure is seen by its exit
	};
	watch();
}
