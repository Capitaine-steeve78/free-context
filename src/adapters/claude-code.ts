// Claude Code adapter, written from the public hooks documentation:
// https://code.claude.com/docs/en/hooks
import { z } from "zod";
import type { Decision, Event, ToolAction } from "../core/events.js";
import { install, refresh, uninstall } from "./claude-code-install.js";
import { detectCommand } from "./detect.js";
import { ADAPTER_API_VERSION, type AgentAdapter } from "./types.js";

const base = {
	session_id: z.string(),
	cwd: z.string(),
	/** Only inside a subagent. */
	agent_id: z.string().optional(),
};
const toolCall = {
	...base,
	tool_name: z.string(),
	tool_input: z.record(z.string(), z.unknown()),
};

const hookInput = z.discriminatedUnion("hook_event_name", [
	z.object({
		...base,
		hook_event_name: z.literal("SessionStart"),
		source: z.string(),
	}),
	z.object({
		...base,
		hook_event_name: z.literal("UserPromptSubmit"),
		prompt: z.string(),
	}),
	z.object({
		...toolCall,
		hook_event_name: z.literal("PreToolUse"),
	}),
	z.object({
		...toolCall,
		hook_event_name: z.literal("PostToolUse"),
		tool_response: z.unknown(),
	}),
	z.object({
		...base,
		hook_event_name: z.literal("PreCompact"),
		trigger: z.enum(["manual", "auto"]),
	}),
	z.object({ ...base, hook_event_name: z.literal("Stop") }),
]);

const sessionSources = ["startup", "resume", "clear", "compact"] as const;

function parseEvent(raw: unknown): Event {
	const input = hookInput.parse(raw);
	const common = {
		sessionId: input.session_id,
		cwd: input.cwd,
		...(input.agent_id ? { subagent: true } : {}),
	};
	switch (input.hook_event_name) {
		case "SessionStart": {
			const known = sessionSources.find((s) => s === input.source);
			return { ...common, type: "session_start", source: known ?? "other" };
		}
		case "UserPromptSubmit":
			return { ...common, type: "user_prompt", prompt: input.prompt };
		case "PreToolUse":
			return {
				...common,
				type: "pre_tool_use",
				tool: input.tool_name,
				args: input.tool_input,
				action: toolAction(input.tool_name, input.tool_input),
			};
		case "PostToolUse":
			return {
				...common,
				type: "post_tool_use",
				tool: input.tool_name,
				args: input.tool_input,
				action: toolAction(input.tool_name, input.tool_input),
				result: input.tool_response,
			};
		case "PreCompact":
			return { ...common, type: "pre_compact", trigger: input.trigger };
		case "Stop":
			return { ...common, type: "stop" };
	}
}

/** Translates a Claude Code tool call into the core's common vocabulary. */
function toolAction(tool: string, args: Record<string, unknown>): ToolAction {
	// On Windows, PowerShell is the main one.
	if (
		(tool === "Bash" || tool === "PowerShell") &&
		typeof args.command === "string"
	)
		return { kind: "shell", command: args.command };
	if (tool === "Read" && typeof args.file_path === "string") {
		const partial = args.offset !== undefined || args.limit !== undefined;
		return { kind: "read_file", path: args.file_path, partial };
	}
	const writesFile =
		tool === "Write" || tool === "Edit" || tool === "MultiEdit";
	if (writesFile && typeof args.file_path === "string")
		return { kind: "write_file", path: args.file_path };
	if (tool === "NotebookEdit" && typeof args.notebook_path === "string") {
		return { kind: "write_file", path: args.notebook_path };
	}
	return { kind: "other" };
}

/** Event name as Claude Code expects it in hookSpecificOutput. */
const hookEventName = {
	session_start: "SessionStart",
	user_prompt: "UserPromptSubmit",
	pre_tool_use: "PreToolUse",
	post_tool_use: "PostToolUse",
	pre_compact: "PreCompact",
	stop: "Stop",
} as const;

function renderDecision(event: Event, decision: Decision): string | undefined {
	const json = (value: unknown) => JSON.stringify(value);

	// "allow" must write nothing: an explicit permissionDecision "allow" would skip
	// the user's permission prompts, which Free-Context must never do.
	if (decision.type === "allow") return undefined;

	if (event.type === "pre_tool_use") {
		const output = { hookEventName: "PreToolUse" };
		switch (decision.type) {
			case "deny":
			case "ask":
				return json({
					hookSpecificOutput: {
						...output,
						permissionDecision: decision.type,
						permissionDecisionReason: decision.message,
					},
				});
			case "rewrite":
				// "ask" rather than "allow": the user keeps control over the modified command.
				return json({
					hookSpecificOutput: {
						...output,
						permissionDecision: "ask",
						updatedInput: decision.args,
					},
				});
			case "inject":
				return json({
					hookSpecificOutput: { ...output, additionalContext: decision.text },
				});
		}
	}

	if (event.type === "post_tool_use" && decision.type === "replace_output") {
		// Same shape as the Bash result: Claude Code refuses an output of another shape.
		const result = event.result as Record<string, unknown>;
		return json({
			hookSpecificOutput: {
				hookEventName: "PostToolUse",
				updatedToolOutput: { ...result, stdout: decision.text, stderr: "" },
			},
		});
	}

	if (decision.type === "notify_user")
		return json({ systemMessage: decision.text });

	if (decision.type === "deny")
		return json({ decision: "block", reason: decision.message });

	if (decision.type === "inject") {
		// For PreCompact, Claude Code reads the raw output as summary instructions.
		if (event.type === "pre_compact") return decision.text;
		return json({
			hookSpecificOutput: {
				hookEventName: hookEventName[event.type],
				additionalContext: decision.text,
			},
		});
	}

	throw new Error(
		`Claude Code cannot apply '${decision.type}' to the event ${event.type}`,
	);
}

function addContext(
	event: Event,
	output: string | undefined,
	texts: { agent: string; person: string },
): string {
	const answer = output ? JSON.parse(output) : {};
	const both = (...parts: unknown[]) => parts.filter(Boolean).join("\n\n");
	return JSON.stringify({
		...answer,
		systemMessage: both(answer.systemMessage, texts.person),
		hookSpecificOutput: {
			...answer.hookSpecificOutput,
			hookEventName: hookEventName[event.type],
			additionalContext: both(
				answer.hookSpecificOutput?.additionalContext,
				texts.agent,
			),
		},
	});
}

export const claudeCode: AgentAdapter = {
	info: {
		id: "claude-code",
		name: "Claude Code",
		apiVersion: ADAPTER_API_VERSION,
	},
	capabilities: {
		hooks: true,
		preToolHook: true,
		compactionHook: true,
		mcp: true,
		instructionsFile: true,
		baseUrlOverride: true,
		replaceToolOutput: true,
	},
	detect: () => detectCommand("claude"),
	parseEvent,
	renderDecision,
	addContext,
	install,
	refresh,
	uninstall,
};
