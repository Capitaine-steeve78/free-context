// The proxy every request of a rendered page goes through (see browser.ts). The browser's own
// checks only see the first address of a request: here each connection is checked, redirects,
// scripts, WebSockets and all, and made to the address that was checked, so a name that
// resolves to a public address once and a private one the next time cannot slip through.
import { createServer, request } from "node:http";
import { connect, type Socket } from "node:net";
import { publicAddress } from "./fetch.js";

export interface CheckedProxy {
	/** Address to give the browser, e.g. http://127.0.0.1:53111. */
	url: string;
	close(): Promise<void>;
}

/**
 * Starts the proxy on 127.0.0.1. `allow` lists `host:port` reached without the check: only tests
 * use it, to serve their pages on this machine.
 */
export async function startCheckedProxy(
	allow: readonly string[] = [],
): Promise<CheckedProxy> {
	const addressOf = (host: string, port: string) =>
		allow.includes(`${host}:${port}`)
			? Promise.resolve(host.replace(/^\[|\]$/g, ""))
			: publicAddress(host);

	// Plain http: the browser sends the whole URL, the request is sent on to the checked address.
	const server = createServer(async (req, res) => {
		try {
			const target = new URL(req.url ?? "");
			if (target.protocol !== "http:") throw new Error("not http");
			const port = target.port || "80";
			const address = await addressOf(target.hostname, port);
			const upstream = request(
				{
					host: address,
					port,
					method: req.method,
					path: target.pathname + target.search,
					headers: { ...req.headers, host: target.host },
				},
				(answer) => {
					res.writeHead(answer.statusCode ?? 502, answer.headers);
					answer.pipe(res);
				},
			);
			upstream.on("error", () => res.destroy());
			req.pipe(upstream);
		} catch {
			// No answer at all: the browser reports a network error, the page gets nothing.
			res.destroy();
		}
	});

	// https and WebSockets: a tunnel, opened to the checked address only.
	server.on("connect", async (req, client: Socket, head: Buffer) => {
		client.on("error", () => client.destroy());
		try {
			const { hostname, port } = new URL(`http://${req.url}`);
			const address = await addressOf(hostname, port || "443");
			const upstream = connect(Number(port || 443), address, () => {
				client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
				upstream.write(head);
				upstream.pipe(client);
				client.pipe(upstream);
			});
			upstream.on("error", () => client.destroy());
			client.on("close", () => upstream.destroy());
		} catch {
			client.destroy();
		}
	});

	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as { port: number };
	return {
		url: `http://127.0.0.1:${port}`,
		close: () =>
			new Promise((resolve) => {
				server.closeAllConnections();
				server.close(() => resolve());
			}),
	};
}
