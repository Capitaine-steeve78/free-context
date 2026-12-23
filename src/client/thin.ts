// Thin client, MCP side: what Claude starts as its "free-context" MCP server when this machine
// is connected to a shared server. It holds no index and no business logic:
//   - tool lists and calls are relayed to the shared server;
//   - ctx_execute / ctx_batch_execute: the commands run here (that is where the project is),
//     after the server's Protect verdict, and only their raw outcome is sent to the server;
//   - ctx_index with a file: the file is read here and its content sent.
// If the server cannot be reached, it switches to the all-local mode, and goes back to the server
// once it answers again steadily, sending it what was indexed here meanwhile (offline.ts).

import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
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
import { markOffline, sendOffline } from "./offline.js";

/** Tools whose commands must run on this machine. */
const EXECUTION_TOOLS = new Set(["ctx_execute", "ctx_batch_execute"]);
/** Tools that need the team server: the local mode has no one to write to. */
const CHAT_TOOLS = new Set(["chat_send", "chat_read"]);
/** Same value as the server's tools. */
const DEFAULT_TIMEOUT_SECONDS = 30;
/** Past this, an unreachable server must not delay the agent: go local. */
const CONNECT_TIMEOUT_MS = 5_000;
/** While local, how often the server is tried again. */
const RETRY_MS = 60_000;
/** Answers in a row before going back: a server that comes and goes must not toss the session. */
const STEADY_ANSWERS = 2;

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
export function thinServerFactory(
	remote: RemoteConfig,
	retryMs = RETRY_MS,
): () => Server {
	let backend: Promise<Backend> | undefined;
	/** Told to the agent with the next result: what was sent once the server came back. */
	let notice: string | undefined;
	let retry: NodeJS.Timeout | undefined;
	const reach = () =>
		withTimeout(connectRemote(remote), CONNECT_TIMEOUT_MS, "timeout");
	const goLocal = (reason: unknown) => {
		backend = connectLocal(reason, remote);
		watchForServer();
		return backend;
	};
	const current = () => {
		backend ??= reach().catch(goLocal);
		return backend;
	};

	/** While local: tries the server again, and goes back to it once it answers steadily. */
	const watchForServer = () => {
		if (retry) return;
		let answers = 0;
		let trying = false;
		retry = setInterval(async () => {
			if (trying) return;
			trying = true;
			try {
				const back = await reach();
				if (++answers < STEADY_ANSWERS) await back.client.close();
				else {
					clearInterval(retry);
					retry = undefined;
					backend = Promise.resolve(back);
					console.error("free-context: the shared server is back.");
					sendWhatWasIndexed(back);
				}
			} catch {
				answers = 0;
			} finally {
				trying = false;
			}
		}, retryMs);
		retry.unref();
	};

	/** In the background: the agent goes on while the texts go to the server. */
	const sendWhatWasIndexed = (back: Backend) => {
		if (remote.sendOffline === false) return;
		sendOffline(
			loadConfig().dataDir,
			remote.server,
			async ({ source, content, ttlHours }) => {
				const result = await back.client.callTool({
					name: "ctx_index",
					arguments: {
						source,
						content,
						...(ttlHours === undefined ? {} : { ttl_hours: ttlHours }),
					},
				});
				if (result.isError) throw new Error(JSON.stringify(result.content));
			},
			// The server's rules too: they could not be asked while it was away.
			async (path) => ownReadRefusal(path) ?? (await back.checkRead(path)),
		)
			.then((report) => {
				if (!report || report.sent + report.kept.length === 0) return;
				notice =
					`Free-Context: the team server is back. ${report.sent} text(s) indexed while it was away were sent to it, so the team finds them there.` +
					(report.kept.length
						? ` Kept on this machine only (a Protect rule, or something like a secret): ${report.kept.join(", ")}.`
						: "") +
					" Tell the user.";
				console.error(notice);
			})
			.catch((error) =>
				console.error(
					`free-context: sending what was indexed offline stopped (${errorMessage(error)}); it goes on when the server is back.`,
				),
			);
	};
	/** Runs `work` on the server; if the server fails, switches to local mode and runs it there. */
	const withFallback = async <T>(work: (b: Backend) => Promise<T>) => {
		const b = await current();
		try {
			return await work(b);
		} catch (error) {
			if (!b.remote) throw error;
			return work(await goLocal(error));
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
				// The local mode reads the file itself, and keeps its path for the server's rules.
				return withFallback((b) =>
					b.client.callTool({
						name,
						arguments: b.remote ? { ...rest, content } : args,
					}),
				) as never;
			}
			if (CHAT_TOOLS.has(name)) {
				// No fallback: the chat may only have been turned off, the rest of the server still answers.
				const b = await current();
				try {
					if (b.remote)
						return (await b.client.callTool({
							name,
							arguments: args,
						})) as never;
				} catch {
					// said below
				}
				return failure(
					"The team's chat does not answer: the server is away, or an admin turned the chat off. The message may not have been sent.",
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
			// A critical update to announce goes with the first result that follows, and so
			// does what was sent to the server once it came back.
			const text =
				[alertForAgent(), notice].filter(Boolean).join("\n\n") || undefined;
			notice = undefined;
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
		// For the team's chat: the same session id as in the hooks, and the project's name.
		"x-free-context-session": process.env.CLAUDE_CODE_SESSION_ID ?? "",
		"x-free-context-project": encodeURIComponent(basename(projectRoot())),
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
async function connectLocal(
	reason: unknown,
	remote: RemoteConfig,
): Promise<Backend> {
	// stderr: shown in the agent's MCP logs, never mixed with the protocol on stdout.
	console.error(
		`free-context: shared server unavailable (${errorMessage(reason)}), switching to local mode.`,
	);
	if (remote.sendOffline !== false)
		markOffline(loadConfig().dataDir, remote.server);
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
