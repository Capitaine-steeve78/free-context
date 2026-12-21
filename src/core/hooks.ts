// Agent hook processing:
// - Protect rules (protect.ts): block or ask for confirmation on dangerous actions;
// - interception: before an agent dumps a large file into its context, it is blocked
//   with a message pointing to the Free-Context tool to use instead;
// - session continuity (session.ts).
import { statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { Decision, Event, ToolAction } from "./events.js";
import type { Memory } from "./memory.js";
import { buildProtectConfig, findRule, type ProtectConfig } from "./protect.js";
import { buildSessionGuide, recordEvent, type SessionLog } from "./session.js";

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
	/** Project memory, summarised when a session starts. */
	memory?: Memory;
	/** Called in audit mode for each action that would have been blocked or sent for confirmation. */
	onAudit?: (entry: {
		rule: string;
		level: string;
		action: ToolAction;
		decision: "deny" | "ask";
	}) => void;
}

export const DEFAULT_HOOK_OPTIONS: HookOptions = {
	maxReadBytes: 50_000,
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
				parts.push(buildSessionGuide(log.entries(event.sessionId)));
			const text = parts.filter((p) => p !== undefined).join("\n\n");
			return text ? { type: "inject", text } : { type: "allow" };
		}
		case "pre_tool_use": {
			// Protect rules run first: safety takes precedence over context savings.
			const protect = checkProtect(event.action, event.cwd, options);
			return protect.type === "allow"
				? checkFileRead(event.action, event.cwd, options)
				: protect;
		}
		default:
			return { type: "allow" };
	}
}

function checkProtect(
	action: ToolAction,
	cwd: string,
	options: HookOptions,
): Decision {
	const match = findRule(action, cwd, options.protect);
	if (!match || match.rule.action === "allow") return { type: "allow" };

	const decision = match.rule.action;
	if (options.protect.mode === "audit") {
		options.onAudit?.({
			rule: match.rule.id,
			level: match.level,
			action,
			decision,
		});
		return { type: "allow" };
	}
	const message = `[Free-Context Protect · ${match.rule.id} (${match.level})] ${match.rule.message}`;
	return { type: decision, message };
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
			"Index it with the Free-Context ctx_index tool (path parameter), then find the useful passages with ctx_search. " +
			"You can also read only part of it.",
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
