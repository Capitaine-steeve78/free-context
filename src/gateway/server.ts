// Gateway self-host: a local proxy between agents and model APIs.
// The agent points to it (ANTHROPIC_BASE_URL, OPENAI_BASE_URL...). Each request goes through the
// middlewares, leaves for the original API with the developer's key (never stored), and the response
// comes back as-is, streaming included. A log line is written at the end.

import type {
	IncomingHttpHeaders,
	IncomingMessage,
	Server,
	ServerResponse,
} from "node:http";
import type { Server as HttpsServer } from "node:https";
import { hostname, isLoopback } from "../dashboard/server.js";
import {
	providers as defaultProviders,
	type ProviderCodec,
	type Usage,
} from "../providers/index.js";
import { serveHttp, type TlsFiles } from "../shared/tls.js";
import type { ActivityLog } from "./activity.js";
import {
	GatewayRefusal,
	type GatewayRequest,
	type Middleware,
	runPipeline,
} from "./pipeline.js";
import { TOKEN_HEADER } from "./team.js";

export interface GatewayOptions {
	activity: ActivityLog;
	providers?: readonly ProviderCodec[];
	middlewares?: readonly Middleware[];
	/** Address of the original API per provider, replacing the default one. */
	upstreams?: Record<string, string>;
	/** Certificate files: HTTPS instead of HTTP. */
	tls?: TlsFiles | undefined;
	/** Listening on this machine only: requests must name it in their Host header. */
	localOnly?: boolean;
	/**
	 * Accounts required: the gateway token is checked before the body is read or anything is
	 * logged, so that a stranger costs neither memory nor log lines.
	 */
	knownToken?: (token: string) => boolean;
}

/** Maximum size of an agent request (a conversation with images can be large). */
const MAX_REQUEST_BYTES = 32 * 1024 * 1024;
/** Beyond this, the response keeps being forwarded but is no longer kept for counting tokens. */
const MAX_RECORDED_RESPONSE_BYTES = 20 * 1024 * 1024;

/** Headers specific to one HTTP connection: they must not be copied from one side to the other. */
const CONNECTION_HEADERS = new Set([
	"host",
	"connection",
	"keep-alive",
	"content-length",
	"transfer-encoding",
	"upgrade",
	"proxy-connection",
	// We want an uncompressed response, so that token usage can be read.
	"accept-encoding",
	"content-encoding",
]);

export function createGateway(options: GatewayOptions): Server | HttpsServer {
	return serveHttp((req, res) => {
		handle(req, res, options).catch((error: unknown) => {
			// Error after the response started (client gone, API cut off): close cleanly.
			if (res.headersSent) res.end();
			else {
				// The details stay in the local console: they can name internal addresses.
				console.error("free-context gateway:", error);
				sendError(res, 500, "Internal gateway error.");
			}
		});
	}, options.tls);
}

async function handle(
	req: IncomingMessage,
	res: ServerResponse,
	options: GatewayOptions,
): Promise<void> {
	const url = new URL(req.url ?? "/", "http://gateway");
	if (req.method === "GET" && url.pathname === "/health") {
		res
			.writeHead(200, { "content-type": "application/json" })
			.end('{"ok":true}');
		return;
	}

	// Agents call the gateway directly. A web page open in the developer's browser could too:
	// it sends an Origin, and cannot send JSON without asking first (CORS, never granted here).
	// Its Host, for a site whose name points to 127.0.0.1 (DNS rebinding), is not this machine.
	if (req.headers.origin !== undefined) {
		sendError(res, 403, "Requests from web pages are refused.");
		return;
	}
	if (options.localOnly && !isLoopback(hostname(req.headers.host))) {
		sendError(res, 403, "Unexpected Host header.");
		return;
	}

	const codec = (options.providers ?? defaultProviders).find(
		// startsWith: also covers neighboring routes (e.g. /v1/messages/count_tokens at Anthropic).
		(p) => url.pathname.startsWith(p.path),
	);
	if (!codec || req.method !== "POST") {
		sendError(res, 404, `Unknown route: ${req.method} ${url.pathname}`);
		return;
	}
	if (!req.headers["content-type"]?.includes("application/json")) {
		sendError(
			res,
			415,
			"The body must be JSON (content-type: application/json).",
		);
		return;
	}

	const token = req.headers[TOKEN_HEADER];
	if (
		options.knownToken &&
		!(typeof token === "string" && options.knownToken(token))
	) {
		sendError(
			res,
			401,
			`Missing or unknown gateway token (header ${TOKEN_HEADER}).`,
		);
		return;
	}

	const started = Date.now();
	const log = (
		status: number,
		request: GatewayRequest | undefined,
		usage?: Usage,
	) =>
		options.activity.record({
			provider: codec.id,
			model:
				typeof request?.body.model === "string" ? request.body.model : null,
			status,
			durationMs: Date.now() - started,
			agent: req.headers["user-agent"] ?? null,
			user: request?.user ?? null,
			usage,
		});

	let request: GatewayRequest;
	try {
		const body = JSON.parse(await readBody(req)) as Record<string, unknown>;
		request = await runPipeline(
			{ provider: codec.id, headers: forwardable(req.headers), body },
			options.middlewares ?? [],
		);
	} catch (error) {
		const status = error instanceof GatewayRefusal ? error.status : 400;
		// Only our own refusals and JSON syntax errors are worth showing to the agent.
		sendError(
			res,
			status,
			error instanceof GatewayRefusal || error instanceof SyntaxError
				? error.message
				: "Invalid request.",
		);
		log(status, undefined);
		return;
	}

	// If the agent closes the connection, the model request is closed too: no point paying for the rest.
	const abort = new AbortController();
	res.on("close", () => {
		if (!res.writableFinished) abort.abort();
	});

	const upstream = options.upstreams?.[codec.id] ?? codec.defaultUpstream;
	let response: Response;
	try {
		// The origin comes from our own config: the agent's path can never change the host.
		response = await fetch(
			new URL(upstream).origin + url.pathname + url.search,
			{
				method: "POST",
				headers: request.headers,
				body: JSON.stringify(request.body),
				signal: abort.signal,
			},
		);
	} catch (error) {
		console.error(
			`free-context gateway: API ${codec.id} unreachable (${upstream}):`,
			error,
		);
		sendError(res, 502, `API ${codec.id} unreachable.`);
		log(502, request);
		return;
	}

	res.writeHead(
		response.status,
		Object.fromEntries(
			[...response.headers].filter(([name]) => !CONNECTION_HEADERS.has(name)),
		),
	);
	const recorded: Buffer[] = [];
	let recordedBytes = 0;
	if (response.body) {
		for await (const chunk of response.body) {
			res.write(chunk);
			if (recordedBytes < MAX_RECORDED_RESPONSE_BYTES) {
				recorded.push(Buffer.from(chunk));
				recordedBytes += chunk.length;
			}
		}
	}
	res.end();

	let usage: Usage | undefined;
	if (response.ok) {
		try {
			usage = codec.readUsage(
				Buffer.concat(recorded).toString("utf8"),
				response.headers.get("content-type") ?? "",
			);
		} catch {
			// Unreadable response for counting: log without the tokens rather than failing
		}
	}
	log(response.status, request, usage);
}

function forwardable(headers: IncomingHttpHeaders): Record<string, string> {
	const result: Record<string, string> = {};
	for (const [name, value] of Object.entries(headers)) {
		if (value === undefined || CONNECTION_HEADERS.has(name)) continue;
		result[name] = Array.isArray(value) ? value.join(", ") : value;
	}
	return result;
}

async function readBody(req: IncomingMessage): Promise<string> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of req as AsyncIterable<Buffer>) {
		size += chunk.length;
		if (size > MAX_REQUEST_BYTES)
			throw new GatewayRefusal(413, "Request too large for the gateway.");
		chunks.push(chunk);
	}
	return Buffer.concat(chunks).toString("utf8");
}

function sendError(res: ServerResponse, status: number, message: string): void {
	res.writeHead(status, { "content-type": "application/json" });
	res.end(
		JSON.stringify({
			type: "error",
			error: { type: "free_context_gateway", message },
		}),
	);
}
