// Internal format shared by all agents. Adapters translate from and to this format;
// the core never sees an agent's own JSON.

interface BaseEvent {
	sessionId: string;
	/** Agent's working directory at the time of the event. */
	cwd: string;
	/** The event comes from a subagent, which shares its session with the main agent. */
	subagent?: boolean;
}

/**
 * What a tool call does, in a vocabulary shared by all agents.
 * The core decides from this, without knowing each agent's tool names.
 */
export type ToolAction =
	| { kind: "shell"; command: string }
	/** partial: the agent only reads part of the file (offset, limit...). */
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

/** The core's response to an event. */
export type Decision =
	/** No objection: the agent follows its normal behavior (including its own permission requests). */
	| { type: "allow" }
	/** Block, with a message explaining to the agent what to do instead. */
	| { type: "deny"; message: string }
	/** Ask the user for confirmation. */
	| { type: "ask"; message: string }
	/** Replace the tool call's arguments. */
	| { type: "rewrite"; args: Record<string, unknown> }
	/** Add text to the agent's context. */
	| { type: "inject"; text: string }
	/** Show text to the person, without adding it to the agent's context. */
	| { type: "notify_user"; text: string }
	/** After a tool ran: what the agent sees instead of its output. */
	| { type: "replace_output"; text: string };
