// Format interne commun à tous les agents. Les adaptateurs traduisent depuis et vers ce format ;
// le core ne voit jamais le JSON propre à un agent.

interface BaseEvent {
	sessionId: string;
	/** Dossier de travail de l'agent au moment de l'événement. */
	cwd: string;
}

/**
 * Ce que fait un appel d'outil, dans un vocabulaire commun à tous les agents.
 * Le core décide à partir de ça, sans connaître les noms d'outils propres à chaque agent.
 */
export type ToolAction =
	| { kind: "shell"; command: string }
	/** partial : l'agent ne lit qu'une partie du fichier (offset, limite…). */
	| { kind: "read_file"; path: string; partial: boolean }
	| { kind: "write_file"; path: string }
	| { kind: "other" };

export type Event =
	| (BaseEvent & {
			type: "session_start";
			source: "startup" | "resume" | "clear" | "compact" | "other";
	  })
	| (BaseEvent & { type: "user_prompt"; prompt: string })
	| (BaseEvent & {
			type: "pre_tool_use";
			tool: string;
			args: Record<string, unknown>;
			action: ToolAction;
	  })
	| (BaseEvent & {
			type: "post_tool_use";
			tool: string;
			args: Record<string, unknown>;
			action: ToolAction;
			result: unknown;
	  })
	| (BaseEvent & { type: "pre_compact"; trigger: "manual" | "auto" })
	| (BaseEvent & { type: "stop" });

/** Réponse du core à un événement. */
export type Decision =
	/** Aucune objection : l'agent suit son comportement normal (y compris ses propres demandes de permission). */
	| { type: "allow" }
	/** Bloquer, avec un message qui explique à l'agent quoi faire à la place. */
	| { type: "deny"; message: string }
	/** Demander une confirmation à l'utilisateur. */
	| { type: "ask"; message: string }
	/** Remplacer les arguments de l'appel d'outil. */
	| { type: "rewrite"; args: Record<string, unknown> }
	/** Ajouter du texte dans le contexte de l'agent. */
	| { type: "inject"; text: string };
