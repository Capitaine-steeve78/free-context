// Runs one agent hook from its raw JSON input to the text the agent expects on stdout.
// Used by `free-context hook` on the developer's machine, and by the shared server for thin clients.
import { spawn } from "node:child_process";
import {
	appendFileSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { text } from "node:stream/consumers";
import { withWholeOutput } from "./adapters/claude-code-output.js";
import { contextTokens } from "./adapters/claude-code-transcript.js";
import { getAdapter } from "./adapters/index.js";
import { isStandalone, ownCommand } from "./assets.js";
import { loadConfig, readSettings } from "./core/config.js";
import { traced } from "./core/debug.js";
import { errorMessage } from "./core/errors.js";
import type { Event } from "./core/events.js";
import { DEFAULT_HOOK_OPTIONS, handleEvent } from "./core/hooks.js";
import { addToJournal } from "./core/journal.js";
import { Memory } from "./core/memory.js";
import { teamProtectFile } from "./core/project.js";
import {
	buildProtectConfig,
	loadProtectFile,
	loadTeamProtectFile,
	type ProtectFile,
} from "./core/protect.js";
import { SessionLog } from "./core/session.js";
import { SESSION_FILE, sessionFileSchema } from "./core/session-settings.js";
import { Stats } from "./core/stats.js";
import { Store } from "./core/store.js";
import { accountBytes } from "./shared/remote.js";

export interface HookSources {
	/** Data folder: personal Protect rules, audit log and session journal. */
	dataDir: string;
	/** Default: personal and team notes of the project the agent works in. */
	memory?: (projectDir: string) => Memory;
	/** Team rules. Default: read from the project's .free-context/protect.json. */
	teamProtect?: ProtectFile | undefined;
	fileSize?: (path: string, cwd: string) => number | undefined;
	/** Tokens the session holds, measured on the developer's machine (contextTokens). */
	contextTokens?: number | undefined;
	/** See HookOptions. Not on a team server: its index is not on the agent's machine. */
	searchCommand?: string;
	/** Index and stats files in dataDir where long shell outputs go. Default: the local server's. */
	outputFiles?: { index: string; stats: string };
	/** Team server: the member whose shell outputs these are, the only one to find them. */
	owner?: string;
	/** Team server: the messages of other agents to add now, for the agent and for the person. */
	messages?: (event: Event) => { agent: string; person: string } | undefined;
	/** Indexes a very long output once the hook has answered. Default: at once, in the hook. */
	indexLater?: (source: string, text: string) => void;
}

export function processHook(
	agentId: string,
	input: unknown,
	sources: HookSources,
): string | undefined {
	return traced("hook", { agent: agentId, user: sources.owner, input }, () =>
		answerHook(agentId, input, sources),
	);
}

function answerHook(
	agentId: string,
	input: unknown,
	sources: HookSources,
): string | undefined {
	const { dataDir } = sources;
	const adapter = getAdapter(agentId);
	const event = adapter.parseEvent(input);
	const teamProtect =
		"teamProtect" in sources
			? sources.teamProtect
			: loadTeamProtectFile(teamProtectFile(event.cwd));
	// A file that cannot be opened (damaged, locked too long) must not stop the hook: the
	// journal is then kept in memory, and the output passes as it is. The error is logged.
	const attempt = <T>(file: string, open: () => T): T | undefined => {
		try {
			return open();
		} catch (error) {
			logHookError(dataDir, `${join(dataDir, file)}: ${errorMessage(error)}`);
			return undefined;
		}
	};
	const log =
		attempt(
			"sessions.sqlite",
			() => new SessionLog(join(dataDir, "sessions.sqlite")),
		) ?? new SessionLog(":memory:");
	// Opened only when a shell output may have to be indexed, to keep the other hooks quick.
	const files = sources.outputFiles ?? {
		index: "index.sqlite",
		stats: "stats.sqlite",
	};
	const outputs =
		event.type === "post_tool_use" &&
		event.action.kind === "shell" &&
		adapter.capabilities.replaceToolOutput
			? attempt(files.index, () => ({
					// On the shared server, each account's texts have a limit.
					store: new Store(
						join(dataDir, files.index),
						sources.owner === undefined
							? undefined
							: () => accountBytes(dataDir),
					),
					stats: new Stats(join(dataDir, files.stats), sources.owner),
					owner: sources.owner,
					...(sources.indexLater ? { indexLater: sources.indexLater } : {}),
				}))
			: undefined;
	const personal = loadProtectFile(join(dataDir, "protect.json"));
	try {
		const decision = handleEvent(event, log, {
			...DEFAULT_HOOK_OPTIONS,
			memory: (sources.memory ?? ((dir) => new Memory(dataDir, dir)))(
				event.cwd,
			),
			contextTokens: sources.contextTokens,
			searchCommand: sources.searchCommand,
			alertTokens: readSettings(dataDir, SESSION_FILE, sessionFileSchema)
				.alertTokens,
			// Team rules: versioned in the project. Personal rules: in the data directory.
			protect: buildProtectConfig(
				teamProtect,
				personal,
				// Sent by a member to the shared server: their patterns must not block it.
				{ guardTeam: "teamProtect" in sources },
			),
			...(sources.fileSize ? { fileSize: sources.fileSize } : {}),
			...(outputs ? { outputs } : {}),
			onRule: ({ action, ...entry }) => {
				// A team server only notes what its audit mode lets through, not its members' refusals.
				if (action.kind === "other" || (sources.owner && !entry.audit)) return;
				// A journal that cannot be written must not lift the rule.
				attempt("protect-audit.jsonl", () =>
					addToJournal(
						dataDir,
						{
							at: new Date().toISOString(),
							...entry,
							session: event.sessionId,
							project: event.cwd,
							action,
						},
						sources.owner ? undefined : personal?.journal,
					),
				);
			},
		});
		const output = adapter.renderDecision(event, decision);
		// Not to a subagent: the main agent would never see them. Taken last, and only when they can
		// be shown, since taking them marks them as received.
		const messages =
			adapter.addContext && !event.subagent
				? attempt("chat.sqlite", () => sources.messages?.(event))
				: undefined;
		return messages && adapter.addContext
			? adapter.addContext(event, output, messages)
			: output;
	} finally {
		log.close();
		outputs?.store.close();
		outputs?.stats.close();
	}
}

/** `free-context hook --agent <id>`: reads the hook JSON on stdin, writes the answer on stdout. */
export async function runHookCommand(
	agentId: string | undefined,
): Promise<void> {
	if (!agentId) {
		console.error("Missing --agent.");
		process.exit(2);
	}
	const { dataDir } = loadConfig();
	let input: unknown;
	try {
		input = JSON.parse(await text(process.stdin));
		const output = processHook(agentId, withWholeOutput(input), {
			dataDir,
			contextTokens: contextTokens(input),
			searchCommand: searchCommand(input),
			indexLater: (source, text) => indexInBackground(dataDir, source, text),
		});
		if (output !== undefined) process.stdout.write(output);
	} catch (error) {
		process.exit(hookFailed(error, input, agentId, dataDir));
	}
}

/** `free-context search`, as the shell the agent just used runs it: Free-Context may not be on its PATH. */
function searchCommand(input: unknown): string {
	const words = ownCommand().map((word) => word.replaceAll("\\", "/"));
	const quoted = words.map((word) => (/\s/.test(word) ? `"${word}"` : word));
	// PowerShell only shows a quoted text, unless told to run it.
	const run =
		quoted[0]?.startsWith('"') &&
		(input as { tool_name?: unknown } | null)?.tool_name === "PowerShell"
			? "& "
			: "";
	return `${run}${quoted.join(" ")} search`;
}

/**
 * The hook answers the agent at once; another process, detached, indexes the output: the text
 * waits in pending/<source>.txt, which `free-context index-pending` reads, indexes and deletes.
 */
function indexInBackground(dataDir: string, source: string, text: string) {
	const file = join(dataDir, "pending", `${source.replaceAll(":", "-")}.txt`);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, `${source}\n${text}`);
	const self = isStandalone() ? [] : [process.argv[1] ?? ""];
	spawn(process.execPath, [...self, "index-pending", file], {
		detached: true,
		stdio: "ignore",
		windowsHide: true,
	}).unref();
}

/** `free-context index-pending <file>`: indexes an output a hook left, then deletes it. */
export function indexPending(dataDir: string, file: string): void {
	// Only what a hook put aside: this command reads, then deletes, the file it is given.
	if (dirname(resolve(file)) !== resolve(dataDir, "pending"))
		throw new Error(`Not a pending output: ${file}`);
	const content = readFileSync(file, "utf8");
	const newline = content.indexOf("\n");
	const store = new Store(join(dataDir, "index.sqlite"));
	try {
		store.indexOutput(content.slice(0, newline), content.slice(newline + 1));
	} finally {
		store.close();
		rmSync(file);
	}
}

/** Errors of the hooks, which the agent does not show: one line each, the last megabyte or so. */
const HOOK_ERRORS_FILE = "hook-errors.log";

export function logHookError(dataDir: string, error: unknown): void {
	const file = join(dataDir, HOOK_ERRORS_FILE);
	try {
		if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > 1_000_000)
			renameSync(file, `${file}.old`);
		appendFileSync(
			file,
			`${new Date().toISOString()} ${errorMessage(error).replaceAll("\n", " ")}\n`,
		);
	} catch {
		// No log either: the agent still goes on.
	}
}

/**
 * What a failed hook does: the error goes to hook-errors.log and the agent goes on (exit 0).
 * Except before a tool call: an error must never let through what a Protect rule forbids, so
 * the call is refused with the reason (exit 2). Returns the exit code.
 */
export function hookFailed(
	error: unknown,
	input: unknown,
	agentId: string,
	dataDir: string,
): number {
	logHookError(dataDir, error);
	let beforeCall = false;
	try {
		beforeCall = getAdapter(agentId).parseEvent(input).type === "pre_tool_use";
	} catch {
		// Not an input we can read: nothing to protect.
	}
	if (!beforeCall) return 0;
	console.error(
		`Free-Context could not check this call against its Protect rules, so it refuses it: ${errorMessage(error)}. Details in ${join(dataDir, HOOK_ERRORS_FILE)}; free-context doctor checks the installation.`,
	);
	return 2;
}
