// Shared team server. Serves, to every holder of a team token:
//   /mcp            the MCP tools over HTTP (index, search, web pages, memory, and for thin
//                   clients the processing of command outputs they ran on their own machine);
//   /hook           the agent hooks forwarded by thin clients;
//   /protect-check  the Protect verdict a thin client needs before running a command;
//   /api/…          what a light client's dashboard shows, as the token's account may see it.
// Every request needs a team token (`free-context team add`), even on 127.0.0.1.
import { existsSync } from "node:fs";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { Server as HttpsServer } from "node:https";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
	CHAT_FILE,
	Chat,
	chatFileSchema,
	HOOK_CHARS,
	messagesForAgent,
	messagesForPerson,
	shortSession,
} from "../core/chat.js";
import { readSettings } from "../core/config.js";
import { errorMessage } from "../core/errors.js";
import type { Event } from "../core/events.js";
import { Memory } from "../core/memory.js";
import {
	buildProtectConfig,
	loadProtectFile,
	type ProtectFile,
	protectFileSchema,
	readRefusal,
	scriptRefusal,
} from "../core/protect.js";
import { LANGUAGES } from "../core/sandbox.js";
import { serveTeamApi } from "../dashboard/server.js";
import type { UserStore } from "../gateway/team.js";
import { processHook } from "../hook-runner.js";
import { createServer as createMcpServer, type Deps } from "../server.js";
import { teamFetcher } from "../web/browser.js";
import { toHeaders } from "../web/fetch.js";
import { readLimited } from "./body.js";
import {
	accountFrom,
	remoteAccessEnabled,
	webToolsForConnectors,
} from "./remote.js";
import { serveHttp, type TlsFiles } from "./tls.js";

export type { TlsFiles };

/** Path of the MCP endpoint, the usual one for Streamable HTTP. */
export const MCP_PATH = "/mcp";
/** Header a thin client sends, so the server offers it the execution tools. */
export const THIN_CLIENT_HEADER = "x-free-context-client";
/** Headers in which a thin client says which agent session it serves, and in which project. */
export const SESSION_HEADER = "x-free-context-session";
export const PROJECT_HEADER = "x-free-context-project";
/** Command outputs can reach 20 MB per stream; leave room for both and for JSON escaping. */
const MAX_BODY_BYTES = 64 * 1024 * 1024;

type SharedDeps = Omit<Deps, "memory" | "shared" | "thinClient">;

const hookBody = z.object({
	agent: z.string().min(1),
	input: z.unknown(),
	/** Raw text of the project's .free-context/protect.json, read on the developer's machine. */
	teamProtect: z.string().optional(),
	/** Sizes of the files the action may read, measured on the developer's machine. */
	fileSizes: z.record(z.string(), z.number()).default({}),
	/** Tokens the session holds, measured there too. */
	contextTokens: z.number().optional(),
});

const protectBody = z.object({
	commands: z.array(
		z.object({ language: z.enum(LANGUAGES), code: z.string() }),
	),
	/** A file to read for ctx_index, on the developer's machine. */
	path: z.string().optional(),
	cwd: z.string(),
	teamProtect: z.string().optional(),
});

export function createSharedServer(
	base: SharedDeps,
	users: UserStore,
	/** Remote access when remote.json does not say: see remoteByDefault(host). */
	remoteDefault: boolean,
	/** Certificate and key files: serves HTTPS instead of HTTP. */
	tls?: TlsFiles,
): Server | HttpsServer {
	const { dataDir } = base;
	/** Team notes are shared; each member's personal notes are filed under their name. */
	const memoryOf = (user: string) =>
		new Memory(
			join(dataDir, "users", encodeURIComponent(user)),
			join(dataDir, "shared"),
		);

	const chatPath = join(dataDir, "chat.sqlite");
	let openedChat: Chat | undefined;
	/** Old messages go even if nobody writes any more, or if the chat was turned off. */
	const forgetOldMessages = () => {
		try {
			if (!existsSync(chatPath)) return;
			openedChat ??= new Chat(chatPath);
			openedChat.forgetOld();
		} catch (error) {
			console.error(`free-context: chat not cleaned (${errorMessage(error)})`);
		}
	};
	forgetOldMessages();
	const cleaning = setInterval(forgetOldMessages, 24 * 3_600_000).unref();
	/** The chat between agents, when chat.json turns it on. Read at each request. */
	const chat = () => {
		const { enabled, delivery } = readSettings(
			dataDir,
			CHAT_FILE,
			chatFileSchema,
		);
		if (!enabled) return undefined;
		try {
			openedChat ??= new Chat(chatPath);
		} catch (error) {
			// A damaged file stops the chat, not the server's other tools.
			console.error(`free-context: no chat (${errorMessage(error)})`);
			return undefined;
		}
		return { store: openedChat, delivery };
	};
	/** The chat as an MCP request may use it: the account is the token's, the rest its client's words. */
	const chatFor = (name: string, headers: Headers | undefined) => {
		const open = chat();
		const accounts = open ? users.list() : [];
		const account = accounts.find((a) => a.name === name);
		if (!open || !account) return undefined;
		return {
			store: open.store,
			accounts,
			agent: {
				account,
				session: shortSession(headers?.get(SESSION_HEADER)),
				project: decodeHeader(headers?.get(PROJECT_HEADER)),
			},
		};
	};
	/** The messages a hook adds: with the person's own, and after a tool call if the admin chose so. */
	const messagesFor = (
		account: { name: string; createdAt: number },
		event: Event,
	) => {
		const open = chat();
		if (
			event.type !== "user_prompt" &&
			!(event.type === "post_tool_use" && open?.delivery === "work")
		)
			return undefined;
		const session = shortSession(event.sessionId);
		if (!open || !session) return undefined;
		const { messages, left } = open.store.receive(
			{ account, session, project: "" },
			HOOK_CHARS,
			users.list(),
		);
		return messages.length > 0
			? {
					agent: messagesForAgent(messages, left),
					person: messagesForPerson(messages),
				}
			: undefined;
	};

	// A fresh McpServer per request (cheap: it only registers tools); they all share the same store.
	const handler = createMcpHandler(
		(ctx) =>
			createMcpServer({
				// Pages that need JavaScript are rendered here, if web.json asks for it.
				fetchPage: teamFetcher(dataDir),
				...base,
				// Each member's savings are counted, and shown, as theirs.
				stats: base.stats.forUser(ctx.authInfo?.clientId ?? ""),
				memory: memoryOf(ctx.authInfo?.clientId ?? ""),
				shared: true,
				user: ctx.authInfo?.clientId ?? "",
				// The role of the token's account, read again at each request.
				admin: ctx.authInfo?.scopes.includes("admin") === true,
				chat: chatFor(ctx.authInfo?.clientId ?? "", ctx.requestInfo?.headers),
				thinClient: isThin(ctx.requestInfo?.headers.get(THIN_CLIENT_HEADER)),
				webTools:
					isThin(ctx.requestInfo?.headers.get(THIN_CLIENT_HEADER)) ||
					webToolsForConnectors(dataDir),
			}),
		{ maxRequestBodySize: MAX_BODY_BYTES },
	);

	const respond = async (req: IncomingMessage, res: ServerResponse) => {
		const reply = (status: number, body: unknown) =>
			res
				.writeHead(status, { "content-type": "application/json" })
				.end(JSON.stringify(body));
		try {
			const { pathname } = new URL(req.url ?? "/", "http://shared");
			if (pathname === "/health") return reply(200, { ok: true });

			const token = req.headers.authorization?.replace(/^Bearer\s+/i, "") ?? "";
			const known = users.findByToken(token);
			if (!known)
				return reply(401, {
					error:
						"Missing or unknown team token (free-context team add <name>).",
				});
			const user = accountFrom(req, dataDir, known);

			if (pathname.startsWith("/api/"))
				return serveTeamApi(req, res, dataDir, user);
			if (pathname === MCP_PATH) {
				// The light client is the team's own tool: always served. Other MCP clients
				// (Claude.ai connectors…) need remote access to be on.
				const thin = isThin(req.headers[THIN_CLIENT_HEADER]);
				if (!thin && !remoteAccessEnabled(dataDir, remoteDefault))
					return reply(403, {
						error:
							"Remote access is off on this server: `free-context remote on`, or the dashboard settings.",
					});
				const response = await handler.fetch(toWebRequest(req), {
					authInfo: { token, clientId: user.name, scopes: [user.role] },
				});
				res.writeHead(response.status, Object.fromEntries(response.headers));
				if (response.body)
					Readable.fromWeb(response.body as NodeReadableStream).pipe(res);
				else res.end();
				return;
			}
			if (req.method === "POST" && pathname === "/hook") {
				const body = hookBody.parse(await readJson(req));
				const output = processHook(body.agent, body.input, {
					dataDir,
					memory: () => memoryOf(user.name),
					teamProtect: parseTeamProtect(body.teamProtect),
					fileSize: (path) => body.fileSizes[path],
					contextTokens: body.contextTokens,
					outputFiles: {
						index: "shared-index.sqlite",
						stats: "shared-stats.sqlite",
					},
					owner: user.name,
					messages: (event) => messagesFor(user, event),
				});
				return reply(200, { output: output ?? null });
			}
			if (req.method === "POST" && pathname === "/protect-check") {
				const body = protectBody.parse(await readJson(req));
				const protect = buildProtectConfig(
					parseTeamProtect(body.teamProtect),
					loadProtectFile(join(dataDir, "protect.json")),
					{ guardTeam: true },
				);
				return reply(200, {
					refusals: body.commands.map(
						(c) => scriptRefusal(c, body.cwd, protect) ?? null,
					),
					pathRefusal:
						body.path === undefined
							? undefined
							: readRefusal(body.path, body.cwd, protect),
				});
			}
			return reply(404, { error: "Not found." });
		} catch (error) {
			if (res.headersSent) return void res.end();
			const message =
				error instanceof z.ZodError
					? z.prettifyError(error)
					: errorMessage(error);
			reply(error instanceof z.ZodError ? 400 : 500, { error: message });
		}
	};
	const server = serveHttp(respond, tls);
	server.on("close", () => {
		clearInterval(cleaning);
		openedChat?.close();
	});
	return server;
}

const isThin = (header: unknown) => header === "thin";

/** A header's text, percent-encoded by the client since headers only hold plain letters. */
function decodeHeader(value: string | null | undefined): string {
	try {
		return decodeURIComponent(value ?? "");
	} catch {
		return "";
	}
}

/** The project's team rules sent by a thin client, checked like a local file would be. */
function parseTeamProtect(text: string | undefined): ProtectFile | undefined {
	if (text === undefined) return undefined;
	try {
		return protectFileSchema.parse(JSON.parse(text));
	} catch {
		// As on the developer's machine: invalid team rules are ignored, the others still apply.
		return undefined;
	}
}

const readJson = async (req: IncomingMessage): Promise<unknown> =>
	JSON.parse(
		await readLimited(req, MAX_BODY_BYTES, () => new Error("Body too large.")),
	);

/** Node request → web-standard Request, the shape the MCP handler expects. */
function toWebRequest(req: IncomingMessage): Request {
	const hasBody = req.method !== "GET" && req.method !== "HEAD";
	return new Request(`http://${req.headers.host ?? "localhost"}${req.url}`, {
		method: req.method ?? "GET",
		headers: toHeaders(req.headers),
		...(hasBody
			? { body: Readable.toWeb(req) as ReadableStream, duplex: "half" }
			: {}),
	});
}
