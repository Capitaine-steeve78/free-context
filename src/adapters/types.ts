import type { Decision, Event } from "../core/events.js";

/** Version de l'interface AgentAdapter. À incrémenter à chaque changement incompatible. */
export const ADAPTER_API_VERSION = 1;

/** Ce que l'agent sait faire. Le core choisit sa stratégie en fonction de ces drapeaux. */
export interface Capabilities {
	/** L'agent exécute des hooks à des moments clés. */
	hooks: boolean;
	/** L'agent peut bloquer ou modifier un appel d'outil avant son exécution. */
	preToolHook: boolean;
	/** L'agent prévient avant de compacter son contexte. */
	compactionHook: boolean;
	/** L'agent sait se connecter à un serveur MCP. */
	mcp: boolean;
	/** L'agent lit un fichier d'instructions (CLAUDE.md, AGENTS.md…). */
	instructionsFile: boolean;
	/** On peut rediriger l'agent vers un autre point d'accès API (pour le gateway). */
	baseUrlOverride: boolean;
}

export interface AgentAdapter {
	info: { id: string; name: string; apiVersion: number };
	capabilities: Capabilities;
	/** L'agent est-il installé sur cette machine, et en quelle version ? */
	detect(): Promise<{ installed: boolean; version?: string }>;
	/** Traduit l'entrée brute d'un hook (JSON déjà parsé) en événement interne. Lève une erreur si l'entrée est invalide. */
	parseEvent(raw: unknown): Event;
	/** Traduit une décision du core en texte à écrire sur la sortie du hook, ou undefined s'il n'y a rien à écrire. */
	renderDecision(event: Event, decision: Decision): string | undefined;
	// install(), uninstall() et doctor() arriveront avec l'idée 8 (premier adaptateur installable).
}
