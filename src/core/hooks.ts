// Traitement des hooks d'agents :
// - règles Protect (protect.ts) : bloquer ou faire confirmer les actions dangereuses ;
// - interception : avant qu'un agent ne déverse un gros fichier dans son contexte, on le bloque
//   avec un message qui lui indique l'outil Free-Context à utiliser à la place ;
// - continuité de session (session.ts).
import { statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { Decision, Event, ToolAction } from "./events.js";
import type { Memory } from "./memory.js";
import { buildProtectConfig, findRule, type ProtectConfig } from "./protect.js";
import { buildSessionGuide, recordEvent, type SessionLog } from "./session.js";

export interface HookOptions {
	/** Au-delà de cette taille, lire un fichier en entier est redirigé vers l'index. */
	maxReadBytes: number;
	/** Règles Protect (équipe, personnel, défaut). */
	protect: ProtectConfig;
	/** Appelé en mode audit pour chaque action qui aurait été bloquée ou soumise à confirmation. */
	/** Project memory, summarised when a session starts. */
	memory?: Memory;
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

/** Commandes shell qui affichent un fichier entier : cat, type, more, less, Get-Content (gc), avec un seul fichier. */
const DUMP_FILE_COMMAND =
	/^\s*(?:cat|type|more|less|get-content|gc)\s+(?:"([^"]+)"|'([^']+)'|([^\s"'|;&<>]+))\s*$/i;

/**
 * Point d'entrée du core pour les hooks d'agents.
 * @param log journal de session : si on le donne, l'événement y est noté et le Session Guide est
 *            réinjecté après une compaction.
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
			// Les règles Protect passent d'abord : la sécurité prime sur l'économie de contexte.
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

/** Bloque la lecture complète d'un fichier trop gros et propose l'index à la place. */
function checkFileRead(
	action: ToolAction,
	cwd: string,
	options: HookOptions,
): Decision {
	const path = fileReadInFull(action);
	if (path === undefined) return { type: "allow" };

	const size = fileSize(isAbsolute(path) ? path : join(cwd, path));
	if (size === undefined || size <= options.maxReadBytes)
		return { type: "allow" };

	return {
		type: "deny",
		message:
			`Le fichier « ${path} » fait ${Math.round(size / 1000)} Ko : le lire en entier remplirait le contexte. ` +
			"Indexe-le avec l'outil ctx_index de Free-Context (paramètre path), puis retrouve les passages utiles avec ctx_search. " +
			"Tu peux aussi n'en lire qu'une partie.",
	};
}

/** Le chemin du fichier si l'action le lit en entier, sinon undefined. */
function fileReadInFull(action: ToolAction): string | undefined {
	if (action.kind === "read_file")
		return action.partial ? undefined : action.path;
	if (action.kind === "shell") {
		const match = DUMP_FILE_COMMAND.exec(action.command);
		return match ? (match[1] ?? match[2] ?? match[3]) : undefined;
	}
	return undefined;
}

function fileSize(path: string): number | undefined {
	try {
		return statSync(path).size;
	} catch {
		return undefined; // fichier absent : ce n'est pas à nous de bloquer, l'agent verra l'erreur normale
	}
}
