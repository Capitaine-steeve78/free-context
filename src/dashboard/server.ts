// "Insight" dashboard: a small local web server that shows Free-Context's activity.
// It only reads the local databases. It listens on 127.0.0.1 by default; to open it to
// other machines, a token is mandatory.
import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { readOverview } from "./data.js";
import { DASHBOARD_HTML } from "./page.js";

export interface DashboardOptions {
	dataDir: string;
	/** If set, every request must carry it (?token=… or Authorization: Bearer …). */
	token?: string;
}

export function isLoopback(host: string): boolean {
	return host === "127.0.0.1" || host === "::1" || host === "localhost";
}

export function createDashboard(options: DashboardOptions): Server {
	return createServer((req, res) => {
		if (options.token && !hasToken(req, options.token)) {
			res
				.writeHead(401, { "content-type": "text/plain; charset=utf-8" })
				.end("Missing or wrong token.");
			return;
		}
		const { pathname } = new URL(req.url ?? "/", "http://dashboard");
		// The page loads nothing from outside, so it can forbid it outright.
		const security = {
			"content-security-policy":
				"default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'",
		};

		if (req.method === "GET" && pathname === "/") {
			res
				.writeHead(200, {
					"content-type": "text/html; charset=utf-8",
					...security,
				})
				.end(DASHBOARD_HTML);
		} else if (req.method === "GET" && pathname === "/api/overview") {
			res
				.writeHead(200, { "content-type": "application/json" })
				.end(JSON.stringify(readOverview(options.dataDir)));
		} else {
			res
				.writeHead(404, { "content-type": "text/plain; charset=utf-8" })
				.end("Not found.");
		}
	});
}

function hasToken(req: IncomingMessage, expected: string): boolean {
	const header = req.headers.authorization?.replace(/^Bearer\s+/i, "");
	const given =
		header ??
		new URL(req.url ?? "/", "http://dashboard").searchParams.get("token") ??
		"";
	const a = Buffer.from(given);
	const b = Buffer.from(expected);
	// Constant-time comparison, so the token cannot be guessed from response times.
	return a.length === b.length && timingSafeEqual(a, b);
}
