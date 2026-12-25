// Agent hook processing:
// - Protect rules (protect.ts): block or ask for confirmation on dangerous actions;
// - interception: before an agent dumps a large file into its context, it is blocked
//   with a message pointing to the Free-Context tool to use instead;
// - long shell outputs: once the command ran, its output goes to the index and the agent only
//   sees its start, its end and the lines that look like problems;
// - session continuity (session.ts).
import { statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { errorMessage } from "./errors.js";
import type { Decision, Event, ToolAction } from "./events.js";
import type { Memory } from "./memory.js";
import {
	howToSearch,
	isIndexSearch,
	problemLines,
	showsSource,
} from "./output.js";
import {
	buildProtectConfig,
	findRule,
	type ProtectConfig,
	type ProtectLevel,
	ruleMessage,
} from "./protect.js";
import {
	buildSessionGuide,
	KEEP_WHEN_COMPACTING,
	recordEvent,
	type SessionLog,
	sessionAlert,
} from "./session.js";
import { SHORTENED_ANYWAY_BYTES, type Stats } from "./stats.js";
import type { Store } from "./store.js";

export interface HookOptions {
	/** Above this size, reading a whole file is redirected to the index. */
	maxReadBytes: number;
	/** Protect rules (team, personal, default). */
	protect: ProtectConfig;
	/**
	 * Size of a file the agent wants to read, as written in the action (relative to `cwd` or absolute).
	 * Default: the local file system. The shared server receives the sizes from the developer's machine.
	 */
	fileSize?: (path: string, cwd: string) => number | undefined;
	/** Above this size, a shell command's output goes to the index instead of the context. */
	maxShellOutputBytes: number;
	/** Tokens the session holds now, when the agent tells. */
	contextTokens?: number | undefined;
	/** Above this many tokens, the person is advised to compact the session. 0: never. */
	alertTokens: number;
	/** Where long shell outputs go, and where the savings are counted. Absent: outputs are left alone. */
	outputs?: {
		store: Store;
		stats: Stats;
		owner?: string | undefined;
		/**
		 * Indexes a very long output after the hook has answered (see INDEX_NOW_BYTES). Absent: at once.
		 */
		indexLater?: (source: string, text: string) => void;
	};
	/** The shell command that searches the index, for an agent without the MCP tools. */
	searchCommand?: string | undefined;
	/** Project memory, summarised when a session starts. */
	memory?: Memory;
	/** Called for each action a rule blocks or sends for confirmation, or would have (audit mode). */
	onRule?: (entry: {
		rule: string;
		level: ProtectLevel;
		action: ToolAction;
		decision: "deny" | "ask";
		/** Noted, but not applied. */
		audit: boolean;
	}) => void;
}

export const DEFAULT_HOOK_OPTIONS: HookOptions = {
	maxReadBytes: 50_000,
	maxShellOutputBytes: 10_000,
	alertTokens: 120_000,
	protect: buildProtectConfig(undefined, undefined),
};

/** Shell commands that display a whole file: cat, type, more, less, Get-Content (gc), with a single file. */
const DUMP_FILE_COMMAND =
	/^\s*(?:cat|type|more|less|get-content|gc)\s+(?:"([^"]+)"|'([^']+)'|([^\s"'|;&<>]+))\s*$/i;

/**
 * Entry point of the core for agent hooks.
 * @param log session journal: if given, the event is recorded there and the Session Guide is
 *            re-injected after a compaction.
 */
export function handleEvent(
	event: Event,
	log?: SessionLog,
	options: HookOptions = DEFAULT_HOOK_OPTIONS,
): Decision {
	if (log) recordEvent(log, event);

	switch (event.type) {
		case "session_start": {
			// Project memory on every start; the Session Guide only after a compaction.
			const parts = [options.memory?.summary()];
			if (event.source === "compact" && log)
				parts.push(
					buildSessionGuide(
						log.entries(event.sessionId),
						options.searchCommand,
					),
				);
			const text = parts.filter((p) => p !== undefined).join("\n\n");
			return text ? { type: "inject", text } : { type: "allow" };
		}
		case "user_prompt": {
			const text =
				log &&
				sessionAlert(
					log,
					event.sessionId,
					options.contextTokens,
					options.alertTokens,
				);
			return text ? { type: "notify_user", text } : { type: "allow" };
		}
		case "pre_compact":
			return { type: "inject", text: KEEP_WHEN_COMPACTING };
		case "pre_tool_use": {
			// Protect rules run first: safety takes precedence over context savings.
			const protect = checkProtect(event.action, event.cwd, options);
			return protect.type === "allow"
				? checkFileRead(event.action, event.cwd, options)
				: protect;
		}
		case "post_tool_use":
			return options.outputs
				? keepShellOutput(
						event.action,
						event.result,
						options,
						options.outputs,
						(source, command) =>
							log?.record(event.sessionId, {
								kind: "long_output",
								source,
								command: command.slice(0, 200),
							}),
					)
				: { type: "allow" };
		default:
			return { type: "allow" };
	}
}

/** Characters kept from the start and from the end of a long output. */
const KEPT_CHARS = 1500;
/** Claude Code shows only the first 2 KB of the answer when the output was very long. */
const KEPT_CHARS_SHORTENED = 400;
/**
 * Above this, indexing takes seconds (about half a second per megabyte), and the agent waits
 * for the hook at most 10: the agent gets its answer at once, and the output is indexed after.
 */
const INDEX_NOW_BYTES = 2_000_000;

/**
 * A long shell output goes to the index; the agent sees its start, its end, the lines that look
 * like problems, and how to search the rest. Short outputs are left untouched.
 */
function keepShellOutput(
	action: ToolAction,
	result: unknown,
	options: HookOptions,
	{ store, stats, owner, indexLater }: NonNullable<HookOptions["outputs"]>,
	onKept: (source: string, command: string) => void,
): Decision {
	if (action.kind !== "shell" || !result || typeof result !== "object")
		return { type: "allow" };
	const { stdout, stderr } = result as { stdout?: unknown; stderr?: unknown };
	if (typeof stdout !== "string") return { type: "allow" };
	const output =
		typeof stderr === "string" && stderr ? `${stdout}\n${stderr}` : stdout;
	const bytes = Buffer.byteLength(output);
	const maxBytes =
		showsSource(action.command) || isIndexSearch(action.command)
			? options.maxReadBytes
			: options.maxShellOutputBytes;
	if (bytes <= maxBytes) return { type: "allow" };

	const source = `shell-${new Date().toISOString()}`;
	const full = `$ ${action.command}\n${output}`;
	const later = indexLater && bytes > INDEX_NOW_BYTES;
	if (later) indexLater(source, full);
	else
		try {
			store.indexOutput(source, full, owner);
		} catch (error) {
			if (owner === undefined) throw error; // on this machine, the hook logs it
			// Over the team account's limit: kept nowhere, so the agent gets it whole.
			console.error(`free-context: not indexed (${errorMessage(error)})`);
			return { type: "allow" };
		}
	onKept(source, action.command);
	const problems = problemLines(output);
	const kept =
		bytes >= SHORTENED_ANYWAY_BYTES ? KEPT_CHARS_SHORTENED : KEPT_CHARS;
	const text = [
		output.slice(0, kept),
		`\n[… Free-Context: this output is ${bytes} bytes. All of it is ${later ? "being indexed (a few seconds)" : "indexed"} as '${source}' for 24 hours: ` +
			`${howToSearch(source, options.searchCommand)}. Its start and end are shown here …]\n`,
		output.slice(-kept),
		problems.length
			? `\n\nLines that look like problems:\n${problems.join("\n")}`
			: "",
	].join("\n");
	stats.record("Bash (hook)", bytes, Buffer.byteLength(text));
	return { type: "replace_output", text };
}

function checkProtect(
	action: ToolAction,
	cwd: string,
	options: HookOptions,
): Decision {
	const match = findRule(action, cwd, options.protect);
	if (!match || match.rule.action === "allow") return { type: "allow" };

	const decision = match.rule.action;
	options.onRule?.({
		rule: match.rule.id,
		level: match.level,
		action,
		decision,
		audit: match.audit,
	});
	if (match.audit) return { type: "allow" };
	return { type: decision, message: ruleMessage(match) };
}

/** Blocks reading a file that is too large in full and suggests the index instead. */
function checkFileRead(
	action: ToolAction,
	cwd: string,
	options: HookOptions,
): Decision {
	const path = fileReadInFull(action);
	if (path === undefined) return { type: "allow" };

	const size = (options.fileSize ?? localFileSize)(path, cwd);
	if (size === undefined || size <= options.maxReadBytes)
		return { type: "allow" };

	return {
		type: "deny",
		message:
			`The file "${path}" is ${Math.round(size / 1000)} KB: reading it in full would fill the context. ` +
			"Read only the part you need or, if you have Free-Context's ctx_index tool, index it (path parameter), " +
			"then find the useful passages with ctx_search.",
	};
}

/** Images and PDFs: the agent's reader shows them, they cannot be indexed as text. */
const NOT_TEXT = /\.(png|jpe?g|gif|webp|bmp|ico|pdf)$/i;

/** The file path if the action reads it in full, otherwise undefined. */
function fileReadInFull(action: ToolAction): string | undefined {
	if (action.kind === "read_file")
		return action.partial || NOT_TEXT.test(action.path)
			? undefined
			: action.path;
	if (action.kind === "shell") {
		const match = DUMP_FILE_COMMAND.exec(action.command);
		return match ? (match[1] ?? match[2] ?? match[3]) : undefined;
	}
	return undefined;
}

function localFileSize(path: string, cwd: string): number | undefined {
	try {
		return statSync(isAbsolute(path) ? path : join(cwd, path)).size;
	} catch {
		return undefined; // missing file: not ours to block, the agent will see the normal error
	}
}
