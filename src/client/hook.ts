// Thin client, hook side: forwards the agent's hook JSON to the shared server and prints its
// answer. Only reads file sizes and the project's team rules locally; the server decides.
// If the server cannot be reached, the hook runs locally as in the all-local mode.
import { statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { text } from "node:stream/consumers";
import { withWholeOutput } from "../adapters/claude-code-output.js";
import { contextTokens } from "../adapters/claude-code-transcript.js";
import { loadConfig } from "../core/config.js";
import { type RemoteConfig, readTeamProtect } from "./config.js";

/** A hook must not slow the agent down for long when the server is unreachable. */
const HOOK_TIMEOUT_MS = 5_000;
/** Longest shell output sent whole: the server indexes it before it answers. */
const MAX_SENT_BYTES = 2_000_000;

export async function runHook(
	argv: string[],
	remote: RemoteConfig,
): Promise<void> {
	const agent = argv[argv.indexOf("--agent") + 1];
	if (!argv.includes("--agent") || !agent) {
		console.error("Missing --agent.");
		process.exit(2);
	}
	let input: unknown;
	try {
		input = JSON.parse(await text(process.stdin));
		const output = await hookOutput(agent, input, remote);
		if (output !== null) process.stdout.write(output);
	} catch (error) {
		// As in the all-local mode: logged, and the agent goes on, unless it is before a tool call.
		const { hookFailed } = await import("../hook-runner.js");
		process.exit(hookFailed(error, input, agent, loadConfig().dataDir));
	}
}

/** What the agent must receive for this hook input: the server's answer, or the local one. */
export async function hookOutput(
	agent: string,
	input: unknown,
	remote: RemoteConfig,
): Promise<string | null> {
	const cwd =
		typeof (input as { cwd?: unknown }).cwd === "string"
			? (input as { cwd: string }).cwd
			: process.cwd();
	const tokens = contextTokens(input);
	try {
		return await forward(remote, {
			agent,
			input: withWholeOutput(input, MAX_SENT_BYTES),
			teamProtect: readTeamProtect(cwd),
			fileSizes: fileSizes(input, cwd),
			...(tokens === undefined ? {} : { contextTokens: tokens }),
		});
	} catch {
		// Server down: same decision as the all-local mode, from this machine's data.
		const { processHook } = await import("../hook-runner.js");
		// What a hook indexes now (a long output) is sent to the server once it is back.
		if (remote.sendOffline !== false)
			(await import("./offline.js")).markOffline(
				loadConfig().dataDir,
				remote.server,
			);
		return (
			processHook(agent, withWholeOutput(input, MAX_SENT_BYTES), {
				dataDir: loadConfig().dataDir,
				contextTokens: tokens,
			}) ?? null
		);
	}
}

async function forward(
	remote: RemoteConfig,
	body: Record<string, unknown>,
): Promise<string | null> {
	const response = await fetch(`${remote.server}/hook`, {
		method: "POST",
		headers: {
			authorization: `Bearer ${remote.token}`,
			"content-type": "application/json",
		},
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(HOOK_TIMEOUT_MS),
	});
	if (!response.ok) throw new Error(`server answered ${response.status}`);
	return ((await response.json()) as { output: string | null }).output;
}

/**
 * Sizes of the files the hook input may name: every string, and every word of every string
 * (for shell commands such as `cat big.log`). The server only needs the ones the action reads.
 * Knows nothing about any agent's format on purpose.
 */
export function fileSizes(input: unknown, cwd: string): Record<string, number> {
	const candidates = new Set<string>();
	const visit = (value: unknown): void => {
		if (typeof value === "string") {
			if (value.length > 1024) return;
			candidates.add(value);
			for (const word of value.split(/\s+/))
				candidates.add(word.replace(/^["']|["']$/g, ""));
		} else if (value && typeof value === "object")
			for (const child of Object.values(value)) visit(child);
	};
	visit(input);

	const sizes: Record<string, number> = {};
	let checked = 0;
	for (const path of candidates) {
		if (!path || ++checked > 64) break;
		try {
			const stat = statSync(isAbsolute(path) ? path : join(cwd, path));
			if (stat.isFile()) sizes[path] = stat.size;
		} catch {
			// not a file: nothing to report
		}
	}
	return sizes;
}
