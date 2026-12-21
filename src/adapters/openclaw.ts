// OpenClaw adapter, written from OpenClaw's public plugin documentation:
// https://docs.openclaw.ai/plugins/hooks and https://docs.openclaw.ai/tools
//
// OpenClaw hooks run inside OpenClaw's own process (plugins registered with api.on). The small
// plugin in integrations/openclaw/ forwards each hook to `free-context hook --agent openclaw` as JSON:
//   { "hook": "<OpenClaw hook name>", "event": { ... }, "ctx": { ... }, "cwd": "<plugin's cwd>" }
// and turns the printed JSON back into the hook's return value.
import { exec } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import type { Decision, Event, ToolAction } from "../core/events.js";
import { ADAPTER_API_VERSION, type AgentAdapter } from "./types.js";

const params = z.record(z.string(), z.unknown());
const context = z
	.object({
		sessionId: z.string().optional(),
		sessionKey: z.string().optional(),
	})
	.loose();

const hookInput = z.object({
	hook: z.string(),
	event: z.record(z.string(), z.unknown()),
	ctx: context.default({}),
	cwd: z.string(),
});

const toolEvent = z
	.object({ toolName: z.string(), params: params.default({}) })
	.loose();

function parseEvent(raw: unknown): Event {
	const input = hookInput.parse(raw);
	const common = {
		sessionId: input.ctx.sessionId ?? input.ctx.sessionKey ?? "unknown",
		cwd: input.cwd,
	};

	switch (input.hook) {
		case "before_tool_call": {
			const { toolName, params } = toolEvent.parse(input.event);
			return {
				...common,
				type: "pre_tool_use",
				tool: toolName,
				args: params,
				action: toolAction(toolName, params),
			};
		}
		case "after_tool_call": {
			const event = toolEvent
				.extend({ result: z.unknown() })
				.parse(input.event);
			return {
				...common,
				type: "post_tool_use",
				tool: event.toolName,
				args: event.params,
				action: toolAction(event.toolName, event.params),
				result: event.result,
			};
		}
		case "message_received": {
			const { content } = z
				.object({ content: z.string() })
				.loose()
				.parse(input.event);
			return { ...common, type: "user_prompt", prompt: content };
		}
		case "session_start": {
			const resumed = input.event.resumedFrom !== undefined;
			return {
				...common,
				type: "session_start",
				source: resumed ? "resume" : "startup",
			};
		}
		case "before_compaction":
			return { ...common, type: "pre_compact", trigger: "auto" };
		// OpenClaw cannot inject text when compaction ends: the plugin keeps the answer to this
		// event and adds it to the next prompt (before_prompt_build).
		case "after_compaction":
			return { ...common, type: "session_start", source: "compact" };
		default:
			throw new Error(`Unsupported OpenClaw hook: ${input.hook}`);
	}
}

/** Translates an OpenClaw tool call into the core's shared vocabulary. */
function toolAction(tool: string, args: Record<string, unknown>): ToolAction {
	if (tool === "exec" && typeof args.command === "string")
		return { kind: "shell", command: args.command };
	// The documentation does not name read/write/edit parameters: "path" is the likely name, "file_path" a fallback.
	const path =
		typeof args.path === "string"
			? args.path
			: typeof args.file_path === "string"
				? args.file_path
				: undefined;
	if (tool === "read" && path) {
		const partial = args.offset !== undefined || args.limit !== undefined;
		return { kind: "read_file", path, partial };
	}
	if ((tool === "write" || tool === "edit") && path)
		return { kind: "write_file", path };
	if (tool === "apply_patch" && typeof args.input === "string") {
		// shortcut: only the first file of a multi-file patch is checked. Check every file
		// (ToolAction with a list of paths) if multi-file patches turn out to be common.
		const first = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/m.exec(
			args.input,
		)?.[1];
		if (first) return { kind: "write_file", path: first.trim() };
	}
	return { kind: "other" };
}

function renderDecision(event: Event, decision: Decision): string | undefined {
	if (decision.type === "allow") return undefined;
	const json = (value: unknown) => JSON.stringify(value);

	if (event.type === "pre_tool_use") {
		switch (decision.type) {
			case "deny":
				return json({ block: true, blockReason: decision.message });
			case "ask":
				return json({
					requireApproval: {
						title: "Free-Context Protect",
						description: decision.message,
						severity: "warning",
					},
				});
			case "rewrite":
				return json({ params: decision.args });
			case "inject":
				break; // before_tool_call cannot add context
		}
	}
	if (event.type === "session_start" && decision.type === "inject") {
		return json({ prependContext: decision.text });
	}
	throw new Error(
		`OpenClaw cannot apply "${decision.type}" to event ${event.type}`,
	);
}

async function detect() {
	try {
		const { stdout } = await promisify(exec)("openclaw --version", {
			timeout: 5000,
		});
		return { installed: true, version: stdout.trim() };
	} catch {
		return { installed: false };
	}
}

export const openclaw: AgentAdapter = {
	info: { id: "openclaw", name: "OpenClaw", apiVersion: ADAPTER_API_VERSION },
	capabilities: {
		hooks: true,
		preToolHook: true,
		// Compaction hooks exist but only observe: the Session Guide arrives with the next prompt.
		compactionHook: true,
		mcp: false,
		instructionsFile: false,
		baseUrlOverride: false,
		replaceToolOutput: false,
	},
	detect,
	parseEvent,
	renderDecision,
};
