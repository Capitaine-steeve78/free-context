// Installs Free-Context into Claude Code: declares the MCP server (via the "claude mcp"
// command), adds the hooks to settings.json and the /free-context command. Everything is
// reversible with uninstall.
import { exec } from "node:child_process";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { loadConfig } from "../core/config.js";
import { isolatesEverything, readSandboxSettings } from "../core/isolation.js";
import { isolationTools } from "../core/sandbox.js";
import { addCommand, removeCommand } from "./claude-code-command.js";
import {
	askPermission,
	confirmRun,
	hasPermissions,
	isPermission,
	PERMISSIONS,
	setPermissions,
} from "./claude-code-permissions.js";
import type { InstallOptions } from "./types.js";

const MCP_NAME = "free-context";
const HOOK_ARGS = ["hook", "--agent", "claude-code"];
/** End of the hook command: also used to recognize our entries in settings.json. */
const HOOK_SUFFIX = HOOK_ARGS.join(" ");
/**
 * Installed hooks. matcher filters the tools (or, for SessionStart, the start reason).
 * - PreToolUse: Protect rules and reads of large files (core/hooks.ts).
 * - UserPromptSubmit, PostToolUse: record the session (core/session.ts).
 * - SessionStart after compaction: re-inject the Session Guide.
 */
const HOOKS: { event: string; matcher?: string }[] = [
	{
		event: "PreToolUse",
		matcher: "Bash|PowerShell|Read|Write|Edit|MultiEdit|NotebookEdit",
	},
	{ event: "UserPromptSubmit" },
	{
		event: "PostToolUse",
		matcher: "Bash|PowerShell|Write|Edit|MultiEdit|NotebookEdit",
	},
	{ event: "PreCompact" }, // what the summary must keep
	{ event: "SessionStart" }, // every start: project memory; after a compaction: Session Guide too
];

interface Hook {
	type: string;
	command: string;
	args?: string[];
	timeout?: number;
}
interface HookEntry {
	matcher?: string;
	hooks: Hook[];
}
export type Settings = {
	hooks?: Record<string, HookEntry[]>;
	permissions?: { allow?: string[] };
} & Record<string, unknown>;

export function settingsPath(
	options: Pick<InstallOptions, "scope" | "projectDir">,
): string {
	const base = options.scope === "user" ? homedir() : options.projectDir;
	return join(base, ".claude", "settings.json");
}

/**
 * With args, Claude Code starts the program itself. As one line of text, it would go through Git
 * Bash or, when that is missing, PowerShell, where a quoted path is not run but is a syntax error.
 */
function hookCommand([command = "", ...args]: string[]): Pick<
	Hook,
	"command" | "args"
> {
	return { command, args: [...args, ...HOOK_ARGS] };
}

/** Up to v0.9.6, everything was in "command", with quotes. */
const wholeCommand = ({ command, args = [] }: Hook) =>
	[command, ...args].join(" ");

const isOurs = (entry: HookEntry) =>
	entry.hooks.some((h) => wholeCommand(h).endsWith(HOOK_SUFFIX));

/** Our hooks of these settings, whatever their place among the others. */
const ourHooks = (settings: Settings) =>
	JSON.stringify(
		Object.entries(settings.hooks ?? {})
			.flatMap(([event, entries]) =>
				entries
					.filter(isOurs)
					.map(({ matcher, hooks }) => [
						event,
						matcher ?? "",
						...hooks.map((h) => [h.command, h.args ?? []]),
					]),
			)
			.sort(),
	);

/** Returns a copy of the settings without any Free-Context hook entry. */
export function removeHooks(settings: Settings): Settings {
	const hooks: Record<string, HookEntry[]> = {};
	for (const [event, entries] of Object.entries(settings.hooks ?? {})) {
		const kept = entries.filter((entry) => !isOurs(entry));
		if (kept.length > 0) hooks[event] = kept;
	}
	const { hooks: _old, ...rest } = settings;
	return Object.keys(hooks).length > 0 ? { ...rest, hooks } : rest;
}

/** Returns a copy of the settings with the Free-Context hooks (no duplicates if already present). */
export function addHooks(settings: Settings, command: string[]): Settings {
	const clean = removeHooks(settings);
	const hooks = { ...clean.hooks };
	for (const { event, matcher } of HOOKS) {
		const entry: HookEntry = {
			hooks: [{ type: "command", ...hookCommand(command), timeout: 10 }],
		};
		if (matcher) entry.matcher = matcher;
		hooks[event] = [...(hooks[event] ?? []), entry];
	}
	return { ...clean, hooks };
}

/**
 * Modifies a settings.json file. Before the very first change, a copy
 * of the original is kept next to it (settings.json.free-context.bak).
 */
export function updateSettingsFile(
	file: string,
	change: (settings: Settings) => Settings,
): void {
	const exists = existsSync(file);
	const backup = `${file}.free-context.bak`;
	if (exists && !existsSync(backup)) copyFileSync(file, backup);
	const current = readSettings(file);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, `${JSON.stringify(change(current), null, 2)}\n`);
}

const readSettings = (file: string): Settings =>
	existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};

/**
 * Saves which tools Claude Code may use without asking, for every project, or asks for a choice in
 * a terminal. Allowing more needs a terminal: the agent must not do it for the person.
 * `onlyIfUnset`: keep tools already allowed.
 */
export async function choosePermissions(
	choice?: string,
	onlyIfUnset = false,
): Promise<void> {
	const file = settingsPath({ scope: "user", projectDir: "" });
	if (onlyIfUnset && hasPermissions(readSettings(file))) return;
	const terminal = process.stdin.isTTY && process.stdout.isTTY;
	if (choice === undefined) {
		if (!terminal) return;
		choice = await askPermission();
	}
	if (!isPermission(choice)) {
		console.error(
			`Unknown choice "${choice}" (use ${Object.keys(PERMISSIONS).join(", ")}).`,
		);
		process.exit(2);
	}
	const permission = choice;
	if (permission !== "ask" && !terminal) {
		console.error(
			"Only you can allow this: run it yourself in a terminal (on Windows, PowerShell rather than Git Bash). Nothing changed.",
		);
		process.exit(2);
	}
	if (
		permission === "run" &&
		!isolatesEverything(
			readSandboxSettings(loadConfig().dataDir),
			isolationTools(),
		) &&
		!(await confirmRun())
	) {
		console.log("Nothing changed.");
		return;
	}
	updateSettingsFile(file, (s) => setPermissions(s, permission));
	console.log(
		`Permissions: ${PERMISSIONS[permission].label}. Saved in ${file}`,
	);
}

const run = promisify(exec);

const removeMcpServer = ({ scope, projectDir }: InstallOptions) =>
	run(`claude mcp remove ${MCP_NAME} --scope ${scope}`, { cwd: projectDir });

export async function install(options: InstallOptions): Promise<string[]> {
	const file = settingsPath(options);
	updateSettingsFile(file, (s) => addHooks(s, options.command));

	// Remove any previous declaration first, so that the installation can be re-run.
	await removeMcpServer(options).catch(() => {});
	await run(
		`claude mcp add --scope ${options.scope} ${MCP_NAME} -- ${options.command.map((part) => `"${part}"`).join(" ")}`,
		{ cwd: options.projectDir },
	);

	// Not in a project's settings: they are shared with the team, each person chooses for themself.
	if (options.scope === "user") await choosePermissions(undefined, true);

	return [
		`Hooks added to ${file}`,
		`MCP server '${MCP_NAME}' declared (scope ${options.scope})`,
		addCommand(dirname(file)),
	];
}

export function refresh(
	command: string[],
	file = settingsPath({ scope: "user", projectDir: "" }),
): boolean {
	const settings = readSettings(file);
	const own = wholeCommand({ type: "command", ...hookCommand(command) });
	const startsThis = Object.values(settings.hooks ?? {})
		.flat()
		.flatMap((entry) => entry.hooks)
		.some((h) => wholeCommand(h).replaceAll('"', "") === own);
	if (!startsThis) return false;
	if (ourHooks(addHooks(settings, command)) === ourHooks(settings))
		return false;
	updateSettingsFile(file, (s) => addHooks(s, command));
	return true;
}

export async function uninstall(options: InstallOptions): Promise<string[]> {
	const done: string[] = [];
	const file = settingsPath(options);
	if (existsSync(file)) {
		updateSettingsFile(file, (s) =>
			options.scope === "user"
				? setPermissions(removeHooks(s), "ask")
				: removeHooks(s),
		);
		done.push(`Hooks removed from ${file}`);
	}
	const command = removeCommand(dirname(file));
	if (command) done.push(command);
	try {
		await removeMcpServer(options);
		done.push(`MCP server '${MCP_NAME}' removed (scope ${options.scope})`);
	} catch (error) {
		// Claude Code's own words: not declared in this scope, or claude not found.
		const reason =
			(error as { stderr?: string }).stderr?.trim() || String(error);
		done.push(
			`MCP server '${MCP_NAME}' not removed (scope ${options.scope}): ${reason}`,
		);
	}
	return done;
}
