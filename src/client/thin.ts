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
import { type CallToolResult, Server } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { mapWithConcurrency, withTimeout } from "../core/concurrency.js";
import { loadConfig } from "../core/config.js";
import { errorMessage } from "../core/errors.js";
import {
	insideProject,
	projectRoot,
	teamProtectFile,
} from "../core/project.js";
import {
	buildProtectConfig,
	loadProtectFile,
	loadTeamProtectFile,
	readRefusal,
	scriptRefusal,
} from "../core/protect.js";
import {
	BATCH_CONCURRENCY,
	type Language,
	type Outcome,
	runCommand,
} from "../core/sandbox.js";
import { whenToUse } from "../shared/when-to-use.js";
import { alertForAgent, watchUpdates } from "../update-watch.js";
import { VERSION } from "../version.js";
import { type RemoteConfig, readTeamProtect } from "./config.js";

/** Tools whose commands must run on this machine. */
const EXECUTION_TOOLS = new Set(["ctx_execute", "ctx_batch_execute"]);
/** Same value as the server's tools. */
const DEFAULT_TIMEOUT_SECONDS = 30;
/** Past this, an unreachable server must not delay the agent: go local. */
const CONNECT_TIMEOUT_MS = 5_000;

type Command = { language: Language; code: string };

interface Backend {
	client: Client;
	/** Protect verdict for each command: a refusal message, or null to run it. */
	check(commands: Command[], cwd: string): Promise<(string | null)[]>;
	/** Why the server's rules refuse reading this file, or undefined. This machine's are checked apart. */
	checkRead(path: string): Promise<string | undefined>;
	remote: boolean;
}

export function serve(remote: RemoteConfig): void {
	serveStdio(thinServerFactory(remote));
	watchUpdates(loadConfig().dataDir, true);
}

/**
 * Builds the MCP server Claude talks to. Every instance shares one backend (and its fallback),
 * since the SDK may create more than one per connection.
 */
export function thinServerFactory(remote: RemoteConfig): () => Server {
	let backend: Promise<Backend> | undefined;
	const current = () => {
		backend ??= withTimeout(
			connectRemote(remote),
			CONNECT_TIMEOUT_MS,
			"timeout",
		).catch((error) => connectLocal(error));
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
			{
				capabilities: { tools: {} },
				instructions: whenToUse({ runs: true, code: false }),
			},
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
		const callTool = async (
			name: string,
			args: Record<string, unknown>,
		): Promise<CallToolResult> => {
			if (name === "ctx_index" && typeof args.path === "string") {
				const { path, ...rest } = args;
				let content: string;
				try {
					const refusal =
						ownReadRefusal(path) ??
						(await withFallback((b) => b.checkRead(path)));
					if (refusal) return failure(refusal) as never;
					// Only files of the project, as the local server does.
					content = await readFile(insideProject(path), "utf8");
				} catch (error) {
					return failure(`Read failed: ${errorMessage(error)}`) as never;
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
			const outcomes = await mapWithConcurrency<Command, Outcome>(
				commands,
				BATCH_CONCURRENCY,
				async (command, i) => {
					const refused = refusals[i];
					return refused ? { refused } : runCommand(command, cwd, timeout);
				},
			);
			const precomputed = name === "ctx_execute" ? outcomes[0] : outcomes;
			return withFallback((b) =>
				b.client.callTool({ name, arguments: { ...args, precomputed } }),
			) as never;
		};
		server.setRequestHandler("tools/call", async ({ params }) => {
			const result = await callTool(params.name, params.arguments ?? {});
			// A critical update to announce goes with the first result that follows.
			const text = alertForAgent();
			return text
				? { ...result, content: [...result.content, { type: "text", text }] }
				: result;
		});
		return server;
	};
}

/** The rules of this machine: the project's, this user's and the default ones (a .env…). */
function ownReadRefusal(path: string): string | undefined {
	const personal = loadProtectFile(join(loadConfig().dataDir, "protect.json"));
	return readRefusal(
		path,
		projectRoot(),
		buildProtectConfig(loadTeamProtectFile(teamProtectFile()), personal),
	);
}

function failure(text: string) {
	return { content: [{ type: "text", text }], isError: true };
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
	const protectCheck = async (body: {
		commands: Command[];
		cwd: string;
		path?: string;
	}) => {
		const response = await fetch(`${remote.server}/protect-check`, {
			method: "POST",
			headers: { ...headers, "content-type": "application/json" },
			body: JSON.stringify({ ...body, teamProtect: readTeamProtect() }),
		});
		if (!response.ok)
			throw new Error(`Protect check failed (${response.status})`);
		return (await response.json()) as {
			refusals: (string | null)[];
			pathRefusal?: string;
		};
	};
	return {
		client,
		remote: true,
		check: async (commands, cwd) =>
			(await protectCheck({ commands, cwd })).refusals,
		checkRead: async (path) =>
			(await protectCheck({ commands: [], cwd: projectRoot(), path }))
				.pathRefusal,
	};
}

/** The all-local server, loaded only now so the client stays light while the server answers. */
async function connectLocal(reason: unknown): Promise<Backend> {
	// stderr: shown in the agent's MCP logs, never mixed with the protocol on stdout.
	console.error(
		`free-context: shared server unavailable (${errorMessage(reason)}), switching to local mode.`,
	);
	const [{ localDeps }, { createServer }] = await Promise.all([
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
			return commands.map((c) => scriptRefusal(c, cwd, protect) ?? null);
		},
		checkRead: async () => undefined,
	};
}
