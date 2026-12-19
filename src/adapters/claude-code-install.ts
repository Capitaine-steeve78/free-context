// Installation de Free-Context dans Claude Code : déclaration du serveur MCP (via la commande
// « claude mcp ») et ajout des hooks dans settings.json. Tout est réversible avec uninstall.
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
import type { InstallOptions } from "./types.js";

const MCP_NAME = "free-context";
/** Fin de la commande de hook : sert aussi à reconnaître nos entrées dans settings.json. */
const HOOK_SUFFIX = "hook --agent claude-code";
/**
 * Hooks installés. matcher filtre les outils (ou, pour SessionStart, la raison du démarrage).
 * - PreToolUse : règles Protect et lectures de gros fichiers (core/hooks.ts).
 * - UserPromptSubmit, PostToolUse : noter la session (core/session.ts).
 * - SessionStart après compaction : réinjecter le Session Guide.
 */
const HOOKS: { event: string; matcher?: string }[] = [
	{
		event: "PreToolUse",
		matcher: "Bash|Read|Write|Edit|MultiEdit|NotebookEdit",
	},
	{ event: "UserPromptSubmit" },
	{ event: "PostToolUse", matcher: "Bash|Write|Edit|MultiEdit|NotebookEdit" },
	{ event: "SessionStart" }, // every start: project memory; after a compaction: Session Guide too
];

interface HookEntry {
	matcher?: string;
	hooks: { type: string; command: string; timeout?: number }[];
}
type Settings = { hooks?: Record<string, HookEntry[]> } & Record<
	string,
	unknown
>;

export function settingsPath(
	options: Pick<InstallOptions, "scope" | "projectDir">,
): string {
	const base = options.scope === "user" ? homedir() : options.projectDir;
	return join(base, ".claude", "settings.json");
}

export function hookCommand(cliPath: string): string {
	return `node "${cliPath}" ${HOOK_SUFFIX}`;
}

const isOurs = (entry: HookEntry) =>
	entry.hooks.some((h) => h.command.endsWith(HOOK_SUFFIX));

/** Renvoie une copie des réglages sans aucune entrée de hook Free-Context. */
export function removeHooks(settings: Settings): Settings {
	const hooks: Record<string, HookEntry[]> = {};
	for (const [event, entries] of Object.entries(settings.hooks ?? {})) {
		const kept = entries.filter((entry) => !isOurs(entry));
		if (kept.length > 0) hooks[event] = kept;
	}
	const { hooks: _old, ...rest } = settings;
	return Object.keys(hooks).length > 0 ? { ...rest, hooks } : rest;
}

/** Renvoie une copie des réglages avec les hooks Free-Context (sans doublon si déjà présents). */
export function addHooks(settings: Settings, command: string): Settings {
	const clean = removeHooks(settings);
	const hooks = { ...clean.hooks };
	for (const { event, matcher } of HOOKS) {
		const entry: HookEntry = {
			hooks: [{ type: "command", command, timeout: 10 }],
		};
		if (matcher) entry.matcher = matcher;
		hooks[event] = [...(hooks[event] ?? []), entry];
	}
	return { ...clean, hooks };
}

/**
 * Modifie un fichier settings.json. Avant la toute première modification, une copie
 * de l'original est gardée à côté (settings.json.free-context.bak).
 */
export function updateSettingsFile(
	file: string,
	change: (settings: Settings) => Settings,
): void {
	const exists = existsSync(file);
	const backup = `${file}.free-context.bak`;
	if (exists && !existsSync(backup)) copyFileSync(file, backup);
	const current: Settings = exists
		? JSON.parse(readFileSync(file, "utf8"))
		: {};
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, `${JSON.stringify(change(current), null, 2)}\n`);
}

const run = promisify(exec);

export async function install(options: InstallOptions): Promise<string[]> {
	const file = settingsPath(options);
	updateSettingsFile(file, (s) => addHooks(s, hookCommand(options.cliPath)));

	// On retire d'abord une éventuelle ancienne déclaration, pour que l'installation soit rejouable.
	await run(`claude mcp remove ${MCP_NAME} --scope ${options.scope}`, {
		cwd: options.projectDir,
	}).catch(() => {});
	await run(
		`claude mcp add --scope ${options.scope} ${MCP_NAME} -- node "${options.cliPath}"`,
		{ cwd: options.projectDir },
	);

	return [
		`Hooks ajoutés dans ${file}`,
		`Serveur MCP « ${MCP_NAME} » déclaré (portée ${options.scope})`,
	];
}

export async function uninstall(options: InstallOptions): Promise<string[]> {
	const done: string[] = [];
	const file = settingsPath(options);
	if (existsSync(file)) {
		updateSettingsFile(file, removeHooks);
		done.push(`Hooks retirés de ${file}`);
	}
	try {
		await run(`claude mcp remove ${MCP_NAME} --scope ${options.scope}`, {
			cwd: options.projectDir,
		});
		done.push(`Serveur MCP « ${MCP_NAME} » retiré (portée ${options.scope})`);
	} catch {
		done.push(`Serveur MCP « ${MCP_NAME} » : rien à retirer`);
	}
	return done;
}
