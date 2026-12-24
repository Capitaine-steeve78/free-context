// HTTP or HTTPS for the three servers a team server runs (shared MCP, gateway, dashboard):
// with certificate files, all of them serve HTTPS, so that no token or API key crosses the
// network in clear.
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
import { debug } from "../core/debug.js";

export interface TlsFiles {
	cert: string;
	key: string;
	/** How often the files are checked for a renewal (ms). */
	reloadMs?: number;
}

/** Dev mode: each request, without its query (it may hold a sign-in link's code), headers or body. */
function logged(handler: Handler): Handler {
	return (req, res) => {
		const started = performance.now();
		const port = req.socket.localPort;
		res.on("close", () =>
			debug("http", {
				port,
				method: req.method,
				path: req.url?.split("?")[0],
				status: res.statusCode,
				ms: Math.round(performance.now() - started),
				finished: res.writableFinished,
			}),
		);
		return handler(req, res);
	};
}

type Handler = (req: IncomingMessage, res: ServerResponse) => unknown;

/** An HTTPS server with `tls`, otherwise plain HTTP. */
export function serveHttp(
	handler: Handler,
	tls?: TlsFiles,
): Server | HttpsServer {
	return tls
		? httpsServer(tls, logged(handler))
		: createServer(logged(handler));
}

/**
 * HTTPS with certificate files, e.g. Let's Encrypt's from certbot. A renewed certificate is
 * picked up without a restart: the files are checked every minute.
 */
function httpsServer(tls: TlsFiles, handler: Handler): HttpsServer {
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
	server.on("listening", () => {
		watchFile(tls.cert, { interval }, reload);
		watchFile(tls.key, { interval }, reload);
	});
	server.on("close", () => {
		unwatchFile(tls.cert, reload);
		unwatchFile(tls.key, reload);
	});
	return server;
}
