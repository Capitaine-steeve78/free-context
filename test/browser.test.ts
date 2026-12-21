import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, describe, expect, it } from "vitest";
import { renderPage } from "../src/web/browser.js";

// A page whose text only exists after its script ran, and a pop-up it tries to open.
const server = createServer((_req, res) => {
	res.setHeader("content-type", "text/html");
	res.end(
		`<html><body><div id="app"></div><script>
			document.getElementById("app").textContent = "Built by JavaScript";
			window.open("https://example.com/popup");
		</script></body></html>`,
	);
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
afterAll(() => server.close());

// Needs Chrome or Edge on the machine running the tests: skipped where none is found.
const rendered = await renderPage(url, { allowPrivate: true }).catch(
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
});
