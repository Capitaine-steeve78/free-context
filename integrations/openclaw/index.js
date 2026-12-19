// Free-Context plugin for OpenClaw.
// It forwards OpenClaw hooks to the Free-Context CLI (`free-context hook --agent openclaw`), which
// applies the same rules as for every other agent: Protect rules, large-file redirection, session
// log, project memory. See src/adapters/openclaw.ts for the translation.
import { exec } from "node:child_process";
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";

/** How to run the CLI. Example: FREE_CONTEXT_CLI="node /path/to/free-context/dist/cli.js" */
const CLI = process.env.FREE_CONTEXT_CLI ?? "free-context";
const TIMEOUT_MS = 10_000;

/** Sends one hook to Free-Context and returns its answer (an object), or undefined for "no decision". */
function askFreeContext(hook, event, ctx) {
	const input = JSON.stringify({
		hook,
		event,
		ctx: { sessionId: ctx?.sessionId, sessionKey: ctx?.sessionKey },
		cwd: process.cwd(),
	});
	return new Promise((resolve) => {
		const child = exec(
			`${CLI} hook --agent openclaw`,
			{ timeout: TIMEOUT_MS },
			(error, stdout, stderr) => {
				// A Free-Context failure must never block the agent: report it and carry on.
				if (error) {
					console.warn(`[free-context] ${hook}: ${stderr || error.message}`);
					resolve(undefined);
					return;
				}
				resolve(stdout.trim() ? JSON.parse(stdout) : undefined);
			},
		);
		child.stdin.end(input);
	});
}

/** Text to add to the next prompt of a session (project memory, Session Guide after compaction). */
const pendingContext = new Map();
const sessionOf = (ctx) => ctx?.sessionId ?? ctx?.sessionKey ?? "unknown";

async function rememberContext(hook, event, ctx) {
	const answer = await askFreeContext(hook, event, ctx);
	if (answer?.prependContext)
		pendingContext.set(sessionOf(ctx), answer.prependContext);
}

export default definePluginEntry({
	id: "free-context",
	name: "Free-Context",
	description:
		"Keeps large tool outputs out of the context, applies Protect rules and remembers the session.",
	register(api) {
		const options = { timeoutMs: TIMEOUT_MS };
		api.on(
			"before_tool_call",
			(event, ctx) => askFreeContext("before_tool_call", event, ctx),
			options,
		);
		api.on(
			"after_tool_call",
			(event, ctx) => askFreeContext("after_tool_call", event, ctx),
			options,
		);
		api.on(
			"message_received",
			(event, ctx) => askFreeContext("message_received", event, ctx),
			options,
		);
		api.on(
			"before_compaction",
			(event, ctx) => askFreeContext("before_compaction", event, ctx),
			options,
		);
		api.on(
			"session_start",
			(event, ctx) => rememberContext("session_start", event, ctx),
			options,
		);
		api.on(
			"after_compaction",
			(event, ctx) => rememberContext("after_compaction", event, ctx),
			options,
		);
		api.on("before_prompt_build", (_event, ctx) => {
			const text = pendingContext.get(sessionOf(ctx));
			if (!text) return undefined;
			pendingContext.delete(sessionOf(ctx));
			return { prependContext: text };
		});
	},
});
