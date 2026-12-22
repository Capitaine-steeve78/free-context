// Shared team server. Serves, to every holder of a team token:
//   /mcp            the MCP tools over HTTP (index, search, web pages, memory, and for thin
//                   clients the processing of command outputs they ran on their own machine);
//   /hook           the agent hooks forwarded by thin clients;
//   /protect-check  the Protect verdict a thin client needs before running a command.
// Every request needs a team token (`free-context team add`), even on 127.0.0.1.
import { readFileSync, unwatchFile, watchFile } from "node:fs";
import {
	createServer,
	type IncomingMessage,
	type Server,
	type ServerResponse,
} from "node:http";
import {
	createServer as createHttpsServer,
	type Server as HttpsServer,
} from "node:https";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { z } from "zod";
import { Memory } from "../core/memory.js";
import {
	buildProtectConfig,
	loadProtectFile,
	type ProtectFile,
	protectFileSchema,
} from "../core/protect.js";
import { LANGUAGES } from "../core/sandbox.js";
import type { UserStore } from "../gateway/team.js";
import { processHook } from "../hook-runner.js";
import {
	createServer as createMcpServer,
	type Deps,
	protectRefusal,
} from "../server.js";
import { teamFetcher } from "../web/browser.js";
import { remoteAccessEnabled } from "./remote.js";

/** Path of the MCP endpoint, the usual one for Streamable HTTP. */
export const MCP_PATH = "/mcp";
/** Header a thin client sends, so the server offers it the execution tools. */
export const THIN_CLIENT_HEADER = "x-free-context-client";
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
});

const protectBody = z.object({
	commands: z.array(
		z.object({ language: z.enum(LANGUAGES), code: z.string() }),
	),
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

	// A fresh McpServer per request (cheap: it only registers tools); they all share the same store.
	const handler = createMcpHandler(
		(ctx) =>
			createMcpServer({
				// Pages that need JavaScript are rendered here, if web.json asks for it.
				fetchPage: teamFetcher(dataDir),
				...base,
				memory: memoryOf(ctx.authInfo?.clientId ?? ""),
				shared: true,
				user: ctx.authInfo?.clientId ?? "",
				thinClient: ctx.requestInfo?.headers.get(THIN_CLIENT_HEADER) === "thin",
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
			const user = users.findByToken(token);
			if (!user)
				return reply(401, {
					error:
						"Missing or unknown team token (free-context team add <name>).",
				});

			if (pathname === MCP_PATH) {
				// The light client is the team's own tool: always served. Other MCP clients
				// (Claude.ai connectors…) need remote access to be on.
				const thin = req.headers[THIN_CLIENT_HEADER] === "thin";
				if (!thin && !remoteAccessEnabled(dataDir, remoteDefault))
					return reply(403, {
						error:
							"Remote access is off on this server: `free-context remote on`, or the dashboard settings.",
					});
				const response = await handler.fetch(toWebRequest(req), {
					authInfo: { token, clientId: user.name, scopes: [] },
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
					outputFiles: {
						index: "shared-index.sqlite",
						stats: "shared-stats.sqlite",
					},
					owner: user.name,
				});
				return reply(200, { output: output ?? null });
			}
			if (req.method === "POST" && pathname === "/protect-check") {
				const body = protectBody.parse(await readJson(req));
				const protect = buildProtectConfig(
					parseTeamProtect(body.teamProtect),
					loadProtectFile(join(dataDir, "protect.json")),
				);
				return reply(200, {
					refusals: body.commands.map((c) =>
						c.language === "shell" || c.language === "powershell"
							? (protectRefusal(c.code, body.cwd, protect) ?? null)
							: null,
					),
				});
			}
			return reply(404, { error: "Not found." });
		} catch (error) {
			if (res.headersSent) return void res.end();
			const message =
				error instanceof z.ZodError
					? z.prettifyError(error)
					: error instanceof Error
						? error.message
						: String(error);
			reply(error instanceof z.ZodError ? 400 : 500, { error: message });
		}
	};
	return tls ? httpsServer(tls, respond) : createServer(respond);
}

export interface TlsFiles {
	cert: string;
	key: string;
	/** How often the files are checked for a renewal (ms). */
	reloadMs?: number;
}

/**
 * HTTPS with certificate files, e.g. Let's Encrypt's from certbot. A renewed certificate is
 * picked up without a restart: the files are checked every minute.
 */
function httpsServer(
	tls: TlsFiles,
	handler: (req: IncomingMessage, res: ServerResponse) => Promise<unknown>,
): HttpsServer {
	const read = () => ({
		cert: readFileSync(tls.cert),
		key: readFileSync(tls.key),
	});
	const server = createHttpsServer(read(), handler);
	const reload = () => {
		try {
			server.setSecureContext(read());
		} catch (error) {
			// Half-written files during a renewal: the next change will load them.
			console.error(`TLS certificate not reloaded: ${error}`);
		}
	};
	const interval = tls.reloadMs ?? 60_000;
	watchFile(tls.cert, { interval }, reload);
	watchFile(tls.key, { interval }, reload);
	server.on("close", () => {
		unwatchFile(tls.cert, reload);
		unwatchFile(tls.key, reload);
	});
	return server;
}

/** The project's team rules sent by a thin client, checked like a local file would be. */
function parseTeamProtect(text: string | undefined): ProtectFile | undefined {
	return text === undefined
		? undefined
		: protectFileSchema.parse(JSON.parse(text));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of req as AsyncIterable<Buffer>) {
		size += chunk.length;
		if (size > MAX_BODY_BYTES) throw new Error("Body too large.");
		chunks.push(chunk);
	}
	return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/** Node request → web-standard Request, the shape the MCP handler expects. */
function toWebRequest(req: IncomingMessage): Request {
	const headers = new Headers();
	for (const [name, value] of Object.entries(req.headers)) {
		if (value === undefined) continue;
		for (const v of Array.isArray(value) ? value : [value])
			headers.append(name, v);
	}
	const hasBody = req.method !== "GET" && req.method !== "HEAD";
	return new Request(`http://${req.headers.host ?? "localhost"}${req.url}`, {
		method: req.method ?? "GET",
		headers,
		...(hasBody
			? { body: Readable.toWeb(req) as ReadableStream, duplex: "half" }
			: {}),
	});
}
