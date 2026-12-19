// Shared team server: the MCP tools that do not need the developer's files (index, search,
// web pages, team memory), served over HTTP so a whole team can use one instance.
// Every request needs a team token (`free-context team add`), even on 127.0.0.1.
import { createServer, type IncomingMessage, type Server } from "node:http";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { UserStore } from "../gateway/team.js";
import { createServer as createMcpServer, type Deps } from "../server.js";

/** Path of the MCP endpoint, the usual one for Streamable HTTP. */
export const MCP_PATH = "/mcp";

export function createSharedServer(
	deps: Deps & { shared: true },
	users: UserStore,
): Server {
	// A fresh McpServer per request (cheap: it only registers tools); they all share the same store.
	const handler = createMcpHandler(() => createMcpServer(deps));

	return createServer(async (req, res) => {
		const { pathname } = new URL(req.url ?? "/", "http://shared");
		if (pathname === "/health") {
			res.writeHead(200, { "content-type": "text/plain" }).end("ok");
			return;
		}
		if (pathname !== MCP_PATH) {
			res.writeHead(404, { "content-type": "text/plain" }).end("Not found.");
			return;
		}
		const token = req.headers.authorization?.replace(/^Bearer\s+/i, "") ?? "";
		if (!users.findByToken(token)) {
			res
				.writeHead(401, { "content-type": "text/plain" })
				.end("Missing or unknown team token (free-context team add <name>).");
			return;
		}
		try {
			const response = await handler.fetch(toWebRequest(req));
			res.writeHead(response.status, Object.fromEntries(response.headers));
			if (response.body)
				Readable.fromWeb(response.body as NodeReadableStream).pipe(res);
			else res.end();
		} catch (error) {
			if (!res.headersSent) res.writeHead(500);
			res.end(String(error));
		}
	});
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
