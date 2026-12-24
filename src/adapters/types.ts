import type { Decision, Event } from "../core/events.js";

/** Version of the AgentAdapter interface. Increment it on every breaking change. */
export const ADAPTER_API_VERSION = 1;

/** What the agent can do. The core chooses its strategy based on these flags. */
export interface Capabilities {
	/** The agent runs hooks at key moments. */
	hooks: boolean;
	/** The agent can block or modify a tool call before it runs. */
	preToolHook: boolean;
	/** The agent notifies before compacting its context. */
	compactionHook: boolean;
	/** The agent can connect to an MCP server. */
	mcp: boolean;
	/** The agent reads an instructions file (CLAUDE.md, AGENTS.md…). */
	instructionsFile: boolean;
	/** The agent can be redirected to another API endpoint (for the gateway). */
	baseUrlOverride: boolean;
	/** A hook can replace what the agent sees of a shell command's output, after it ran. */
	replaceToolOutput: boolean;
}

export interface InstallOptions {
	/** user: for all projects; project: only for projectDir. */
	scope: "user" | "project";
	projectDir: string;
	/** How to start Free-Context, used by the hooks and for the MCP server: ["node", "…/cli.js"] or ["…/free-context.exe"]. */
	command: string[];
}

export interface AgentAdapter {
	info: { id: string; name: string; apiVersion: number };
	capabilities: Capabilities;
	/** Is the agent installed on this machine, and which version? */
	detect(): Promise<{ installed: boolean; version?: string }>;
	/** Translates the raw hook input (already parsed JSON) into an internal event. Throws an error if the input is invalid. */
	parseEvent(raw: unknown): Event;
	/** Translates a core decision into text to write to the hook output, or undefined if there is nothing to write. */
	renderDecision(event: Event, decision: Decision): string | undefined;
	/**
	 * Adds, to what renderDecision gave, a text for the agent and one for the person. Absent if the
	 * agent's hooks cannot give both: it then only reads the team's chat with chat_read.
	 */
	addContext?(
		event: Event,
		output: string | undefined,
		texts: { agent: string; person: string },
	): string;
	/** Plugs Free-Context into the agent (MCP, hooks). Returns the list of what was done. Absent if the agent does not allow it. */
	install?(options: InstallOptions): Promise<string[]>;
	/**
	 * After an update: gives the hooks install() added to this user the form of this version. Changes
	 * nothing if they start another copy of Free-Context, or were removed. True if it changed them.
	 */
	refresh?(command: string[]): boolean;
	/** Exactly undoes what install() did. */
	uninstall?(options: InstallOptions): Promise<string[]>;
}
