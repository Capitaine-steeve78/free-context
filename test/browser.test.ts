import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, describe, expect, it } from "vitest";
import { renderPage } from "../src/web/browser.js";

/** A server on this machine that the rendered pages must never reach: counts its visitors. */
let privateHits = 0;
const privateServer = createServer((_req, res) => {
	privateHits++;
	res.end("PRIVATE SECRET");
});
privateServer.on("upgrade", (_req, socket) => {
	privateHits++;
	socket.destroy();
});
await new Promise<void>((done) => privateServer.listen(0, "127.0.0.1", done));
const privateUrl = `http://127.0.0.1:${(privateServer.address() as AddressInfo).port}`;

// A page whose text only exists after its script ran, and a pop-up it tries to open; a
// redirect and a page whose scripts reach for the private server.
const server = createServer((req, res) => {
	if (req.url === "/redirect") {
		res.writeHead(302, { location: `${privateUrl}/` });
		return res.end();
	}
	res.setHeader("content-type", "text/html");
	if (req.url === "/reach")
		return res.end(
			`<html><body><div id="out">waiting</div><script>
				const out = document.getElementById("out");
				fetch("${privateUrl}/").then((r) => r.text()).then((t) => { out.textContent = t; }, () => { out.textContent = "fetch blocked"; });
				new WebSocket("${privateUrl.replace("http", "ws")}/");
			</script></body></html>`,
		);
	res.end(
		`<html><body><div id="app"></div><script>
			document.getElementById("app").textContent = "Built by JavaScript";
			window.open("https://example.com/popup");
		</script></body></html>`,
	);
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
const url = `http://${host}/`;
afterAll(() => {
	server.close();
	privateServer.close();
});

// Needs Chrome or Edge on the machine running the tests: skipped where none is found.
const rendered = await renderPage(url, { allow: [host] }).catch(
	(error: Error) => error,
);

describe.skipIf(
	rendered instanceof Error && rendered.message.includes("no Chrome"),
)("rendering with the installed browser", () => {
	it("returns the page after its scripts ran", () => {
		expect(rendered).toContain("Built by JavaScript");
	});

	it("refuses a page on a private address, like a plain fetch", async () => {
		await expect(renderPage(url)).rejects.toThrow();
	});

	it("never reaches a private address, by redirect or from a script", async () => {
		await expect(
			renderPage(`${url}redirect`, { allow: [host] }),
		).rejects.toThrow();
		const page = await renderPage(`${url}reach`, { allow: [host] });
		expect(page).not.toContain("PRIVATE SECRET");
		expect(privateHits).toBe(0);
	}, 60_000);
});
