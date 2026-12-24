// Dev mode: a detailed log of what Free-Context does, to find bugs. Off by default (dev.json, or
// Settings > General in the dashboard). It is one file of the data folder, debug.log, that nothing
// in Free-Context ever sends or serves: only the person can open it.
// Secrets of known shapes and the home folder's path are masked, in case the person shares it.
import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { format } from "node:util";
import { z } from "zod";
import { VERSION } from "../version.js";
import { readSettings } from "./config.js";
import { maskSecrets } from "./secrets.js";

export const DEV_FILE = "dev.json";
export const devFileSchema = z.object({
	enabled: z.boolean().default(false),
});
export const DEBUG_FILE = "debug.log";

/** Past this, the file becomes debug.log.old, in place of the one before: twice this at most. */
const MAX_FILE_BYTES = 5_000_000;
/** What is kept of each text, and of a whole line. */
const MAX_TEXT_CHARS = 2_000;
const MAX_LINE_CHARS = 50_000;

/** Fields whose value is never written, whatever it looks like. */
const SECRET_FIELD =
	/token$|password|passwd|pwd|secret|credential|authorization|cookie|(api|access|private|write)[_-]?key/i;

/** Undefined until startDebug: code used on its own (tests) writes nothing. */
let folder: string | undefined;

/** Adds a line to the log, if dev mode is on now. Never throws. */
export function debug(event: string, details: Record<string, unknown> = {}) {
	if (!folder) return;
	try {
		if (!readSettings(folder, DEV_FILE, devFileSchema).enabled) return;
		let line = JSON.stringify(
			{ at: new Date().toISOString(), pid: process.pid, event, ...details },
			clean,
		);
		if (line.length > MAX_LINE_CHARS)
			line = JSON.stringify({
				at: new Date().toISOString(),
				pid: process.pid,
				event,
				cut: line.slice(0, MAX_LINE_CHARS),
			});
		const file = join(folder, DEBUG_FILE);
		mkdirSync(folder, { recursive: true });
		if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > MAX_FILE_BYTES)
			renameSync(file, `${file}.old`);
		appendFileSync(file, `${line}\n`, { mode: 0o600 });
	} catch {
		// The log must never get in the way of the work.
	}
}

/** Runs `work` and logs how long it took, with its result or its error. */
export function traced<T>(
	event: string,
	details: Record<string, unknown>,
	work: () => T,
): T {
	const started = performance.now();
	const done = (outcome: Record<string, unknown>) =>
		debug(event, {
			...details,
			ms: Math.round(performance.now() - started),
			...outcome,
		});
	const failed = (error: unknown): never => {
		done({ error });
		throw error;
	};
	try {
		const result = work();
		if (result instanceof Promise)
			return result.then((value) => {
				done({ result: value });
				return value;
			}, failed) as T;
		done({ result });
		return result;
	} catch (error) {
		return failed(error);
	}
}

/** Called once by the command line: its start and end, its messages on stderr, and its crash. */
export function startDebug(dataDir: string, argv: readonly string[]): void {
	folder = dataDir;
	debug("start", {
		version: VERSION,
		command: argv[0] ?? "serve",
		// Names only: a value may be a token.
		options: argv.filter((a) => a.startsWith("--")).map((a) => a.split("=")[0]),
		variables: Object.keys(process.env).filter((name) =>
			name.startsWith("FREE_CONTEXT_"),
		),
		node: process.version,
		system: `${process.platform} ${process.arch}`,
		cwd: process.cwd(),
	});
	const write = console.error;
	console.error = (...args: unknown[]) => {
		write(...args);
		debug("stderr", { text: format(...args) });
	};
	process.on("uncaughtExceptionMonitor", (error) => debug("crash", { error }));
	process.on("exit", (code) =>
		debug("exit", { code, seconds: Math.round(process.uptime()) }),
	);
}

/** For JSON.stringify: masks, then shortens, every text. */
function clean(key: string, value: unknown): unknown {
	if (value instanceof Error) return cleanText(value.stack ?? value.message);
	if (value && SECRET_FIELD.test(key)) return "[masked]";
	return typeof value === "string" ? cleanText(value) : value;
}

function cleanText(text: string): string {
	// Masked before it is cut, so that half a secret is not left at the end. Ten times the limit
	// is enough for that, without going through an output of 30 MB.
	const masked = maskSecrets(
		// Quotes escaped in a JSON text: "password": "…" must still be recognized.
		text.slice(0, 10 * MAX_TEXT_CHARS).replace(/\\+"/g, '"'),
	).replace(HOME, "~");
	return masked.length > MAX_TEXT_CHARS || text.length > 10 * MAX_TEXT_CHARS
		? `${masked.slice(0, MAX_TEXT_CHARS)}… (${text.length} characters)`
		: masked;
}

/** The home folder, which often holds the person's name, however its separators are written. */
const HOME = new RegExp(
	`${homedir()
		.split(/[\\/]+/)
		.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
		.join("[\\\\/]+")}(?![\\w-])`,
	"gi",
);
