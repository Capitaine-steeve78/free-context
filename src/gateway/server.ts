// Gateway self-host : un proxy local entre les agents et les API de modèles.
// L'agent pointe vers lui (ANTHROPIC_BASE_URL, OPENAI_BASE_URL…). Chaque requête passe dans les
// middlewares, part vers l'API d'origine avec la clé du développeur (jamais stockée), et la réponse
// revient telle quelle, streaming compris. Une ligne de journal est écrite à la fin.
import {
	createServer,
	type IncomingHttpHeaders,
	type IncomingMessage,
	type Server,
	type ServerResponse,
} from "node:http";
import {
	providers as defaultProviders,
	type ProviderCodec,
	type Usage,
} from "../providers/index.js";
import type { ActivityLog } from "./activity.js";
import {
	GatewayRefusal,
	type GatewayRequest,
	type Middleware,
	runPipeline,
} from "./pipeline.js";

export interface GatewayOptions {
	activity: ActivityLog;
	providers?: readonly ProviderCodec[];
	middlewares?: readonly Middleware[];
	/** Adresse de l'API d'origine par fournisseur, à la place de celle par défaut. */
	upstreams?: Record<string, string>;
}

/** Taille maximale d'une requête d'agent (une conversation avec images peut être grosse). */
const MAX_REQUEST_BYTES = 32 * 1024 * 1024;
/** Au-delà, la réponse continue d'être transmise mais n'est plus gardée pour compter les tokens. */
const MAX_RECORDED_RESPONSE_BYTES = 20 * 1024 * 1024;

/** En-têtes propres à une connexion HTTP : ils ne doivent pas être recopiés d'un côté à l'autre. */
const CONNECTION_HEADERS = new Set([
	"host",
	"connection",
	"keep-alive",
	"content-length",
	"transfer-encoding",
	"upgrade",
	"proxy-connection",
	// On veut une réponse non compressée, pour pouvoir lire la consommation de tokens.
	"accept-encoding",
	"content-encoding",
]);

export function createGateway(options: GatewayOptions): Server {
	return createServer((req, res) => {
		handle(req, res, options).catch((error: unknown) => {
			// Erreur après le début de la réponse (client parti, API coupée) : on ferme proprement.
			if (res.headersSent) res.end();
			else
				sendError(
					res,
					500,
					`Erreur interne du gateway : ${error instanceof Error ? error.message : error}`,
				);
		});
	});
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

	const codec = (options.providers ?? defaultProviders).find(
		// startsWith : couvre aussi les routes voisines (ex. /v1/messages/count_tokens chez Anthropic).
		(p) => url.pathname.startsWith(p.path),
	);
	if (!codec || req.method !== "POST") {
		sendError(res, 404, `Route inconnue : ${req.method} ${url.pathname}`);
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
		sendError(
			res,
			status,
			error instanceof Error ? error.message : String(error),
		);
		log(status, undefined);
		return;
	}

	// Si l'agent coupe la connexion, on coupe aussi la requête au modèle : inutile de payer la suite.
	const abort = new AbortController();
	res.on("close", () => {
		if (!res.writableFinished) abort.abort();
	});

	const upstream = options.upstreams?.[codec.id] ?? codec.defaultUpstream;
	let response: Response;
	try {
		response = await fetch(new URL(url.pathname + url.search, upstream), {
			method: "POST",
			headers: request.headers,
			body: JSON.stringify(request.body),
			signal: abort.signal,
		});
	} catch (error) {
		sendError(
			res,
			502,
			`API ${codec.id} injoignable (${upstream}) : ${error instanceof Error ? error.message : error}`,
		);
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
			// réponse illisible pour le comptage : on journalise sans les tokens plutôt que d'échouer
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
			throw new GatewayRefusal(413, "Requête trop grosse pour le gateway.");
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
