// Thin client, MCP side: what Claude starts as its "free-context" MCP server when this machine
// is connected to a shared server. It holds no index and no business logic:
//   - tool lists and calls are relayed to the shared server;
//   - ctx_execute / ctx_batch_execute: the commands run here (that is where the project is),
//     after the server's Protect verdict, and only their raw outcome is sent to the server;
//   - ctx_index with a file: the file is read here and its content sent.
// If the server cannot be reached, it switches to the all-local mode for the rest of the session.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
	Client,
	InMemoryTransport,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { Server } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { insideProject, projectRoot } from "../core/project.js";
import {
	buildProtectConfig,
	loadTeamProtectFile,
	readRefusal,
} from "../core/protect.js";
import { execute, type Language } from "../core/sandbox.js";
import type { Outcome } from "../server.js";
import { VERSION } from "../version.js";
import { type RemoteConfig, readTeamProtect } from "./config.js";

/** Tools whose commands must run on this machine. */
const EXECUTION_TOOLS = new Set(["ctx_execute", "ctx_batch_execute"]);
/** Same values as the server's tools. */
const DEFAULT_TIMEOUT_SECONDS = 30;
const BATCH_CONCURRENCY = 4;
/** Past this, an unreachable server must not delay the agent: go local. */
const CONNECT_TIMEOUT_MS = 5_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
	return Promise.race([
		promise,
		new Promise<never>((_, reject) =>
			setTimeout(() => reject(new Error("timeout")), ms).unref(),
		),
	]);
}

type Command = { language: Language; code: string };

interface Backend {
	client: Client;
	/** Protect verdict for each command: a refusal message, or null to run it. */
	check(commands: Command[], cwd: string): Promise<(string | null)[]>;
	remote: boolean;
}

export function serve(remote: RemoteConfig): void {
	serveStdio(thinServerFactory(remote));
}

/**
 * Builds the MCP server Claude talks to. Every instance shares one backend (and its fallback),
 * since the SDK may create more than one per connection.
 */
export function thinServerFactory(remote: RemoteConfig): () => Server {
	let backend: Promise<Backend> | undefined;
	const current = () => {
		backend ??= withTimeout(connectRemote(remote), CONNECT_TIMEOUT_MS).catch(
			(error) => connectLocal(error),
		);
		return backend;
	};
	/** Runs `work` on the server; if the server fails, switches to local mode and runs it there. */
	const withFallback = async <T>(work: (b: Backend) => Promise<T>) => {
		const b = await current();
		try {
			return await work(b);
		} catch (error) {
			if (!b.remote) throw error;
			// shortcut: once local, the session stays local; restart the agent to use the server again.
			backend = connectLocal(error);
			return work(await backend);
		}
	};

	return () => {
		const server = new Server(
			{ name: "free-context", version: VERSION },
			{ capabilities: { tools: {} } },
		);
		server.setRequestHandler("tools/list", async () => {
			const { tools } = await withFallback((b) => b.client.listTools());
			// `precomputed` is filled in here, never by the model.
			for (const tool of tools) {
				const schema = tool.inputSchema as {
					properties?: Record<string, unknown>;
					required?: string[];
				};
				delete schema.properties?.precomputed;
				if (schema.required)
					schema.required = schema.required.filter((r) => r !== "precomputed");
			}
			return { tools };
		});
		server.setRequestHandler("tools/call", async (request) => {
			const { name, arguments: args = {} } = request.params;
			if (name === "ctx_index" && typeof args.path === "string") {
				const { path, ...rest } = args;
				// The project's team rules and the default ones (a .env asks for confirmation).
				const refusal = readRefusal(
					path,
					projectRoot(),
					buildProtectConfig(
						loadTeamProtectFile(
							join(projectRoot(), ".free-context", "protect.json"),
						),
						undefined,
					),
				);
				if (refusal)
					return {
						content: [{ type: "text", text: refusal }],
						isError: true,
					} as never;
				let content: string;
				try {
					// Only files of the project, as the local server does.
					content = await readFile(insideProject(path), "utf8");
				} catch (error) {
					return {
						content: [
							{
								type: "text",
								text: `Read failed: ${error instanceof Error ? error.message : error}`,
							},
						],
						isError: true,
					} as never;
				}
				return withFallback((b) =>
					b.client.callTool({ name, arguments: { ...rest, content } }),
				) as never;
			}
			if (!EXECUTION_TOOLS.has(name))
				return withFallback((b) =>
					b.client.callTool({ name, arguments: args }),
				) as never;

			// Run once, here, then let whichever backend answers process the outcome:
			// a failing server must never make a command run twice.
			const cwd = typeof args.cwd === "string" ? args.cwd : undefined;
			const commands: Command[] =
				name === "ctx_execute"
					? [args as unknown as Command]
					: (args.commands as Command[]);
			const refusals = await withFallback((b) =>
				b.check(commands, cwd ?? process.cwd()),
			);
			const timeout = Number(args.timeout_seconds ?? DEFAULT_TIMEOUT_SECONDS);
			const outcomes = await mapLimited(commands, (command, i) =>
				runHere(command, refusals[i] ?? null, cwd, timeout),
			);
			const precomputed = name === "ctx_execute" ? outcomes[0] : outcomes;
			return withFallback((b) =>
				b.client.callTool({ name, arguments: { ...args, precomputed } }),
			) as never;
		});
		return server;
	};
}

async function runHere(
	command: Command,
	refusal: string | null,
	cwd: string | undefined,
	timeoutSeconds: number,
): Promise<Outcome> {
	if (refusal) return { refused: refusal };
	try {
		return {
			result: await execute({
				language: command.language,
				code: command.code,
				timeoutMs: timeoutSeconds * 1000,
				...(cwd === undefined ? {} : { cwd }),
			}),
		};
	} catch (error) {
		return { error: error instanceof Error ? error.message : String(error) };
	}
}

async function connectRemote(remote: RemoteConfig): Promise<Backend> {
	const headers = {
		authorization: `Bearer ${remote.token}`,
		"x-free-context-client": "thin",
	};
	const client = new Client({ name: "free-context-client", version: VERSION });
	await client.connect(
		new StreamableHTTPClientTransport(new URL(`${remote.server}/mcp`), {
			requestInit: { headers },
		}),
	);
	return {
		client,
		remote: true,
		async check(commands, cwd) {
			const response = await fetch(`${remote.server}/protect-check`, {
				method: "POST",
				headers: { ...headers, "content-type": "application/json" },
				body: JSON.stringify({
					commands,
					cwd,
					teamProtect: readTeamProtect(cwd),
				}),
			});
			if (!response.ok)
				throw new Error(`Protect check failed (${response.status})`);
			return ((await response.json()) as { refusals: (string | null)[] })
				.refusals;
		},
	};
}

/** The all-local server, loaded only now so the client stays light while the server answers. */
async function connectLocal(reason: unknown): Promise<Backend> {
	// stderr: shown in the agent's MCP logs, never mixed with the protocol on stdout.
	console.error(
		`free-context: shared server unavailable (${reason instanceof Error ? reason.message : reason}), switching to local mode.`,
	);
	const [{ localDeps }, { createServer, protectRefusal }] = await Promise.all([
		import("../commands.js"),
		import("../server.js"),
	]);
	const deps = localDeps();
	const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
	// thinClient: this process runs the commands and hands the outcomes over, as with the server.
	await createServer({ ...deps, thinClient: true }).connect(serverSide);
	const client = new Client({ name: "free-context-client", version: VERSION });
	await client.connect(clientSide);
	return {
		client,
		remote: false,
		async check(commands, cwd) {
			if (!deps.protect) return commands.map(() => null);
			const protect = deps.protect;
			return commands.map((c) =>
				c.language === "shell" || c.language === "powershell"
					? (protectRefusal(c.code, cwd, protect) ?? null)
					: null,
			);
		},
	};
}

/** Like Promise.all over items.map(work), with at most BATCH_CONCURRENCY at once. Keeps the order. */
async function mapLimited<T, R>(
	items: T[],
	work: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
	const results: R[] = new Array(items.length);
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const i = next++;
			results[i] = await work(items[i] as T, i);
		}
	};
	await Promise.all(Array.from({ length: BATCH_CONCURRENCY }, worker));
	return results;
}
