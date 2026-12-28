import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type NetworkInterfaceInfo, networkInterfaces, tmpdir } from "node:os";
import { describe, expect, it, vi } from "vitest";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { createServer } from "../src/server.js";
import { links } from "../src/web/crawl.js";
import {
	fetchPage,
	getAt,
	isBlockedAddress,
	robotsAllows,
} from "../src/web/fetch.js";
import { extractTitle, htmlToText } from "../src/web/html.js";
import { call, connect } from "./helpers.js";

vi.mock("node:os", async (original) => {
	const os = await original<typeof import("node:os")>();
	return { ...os, networkInterfaces: vi.fn(os.networkInterfaces) };
});

describe("SSRF protection", () => {
	it.each([
		"127.0.0.1",
		"10.1.2.3",
		"192.168.0.1",
		"172.20.0.1",
		"169.254.169.254",
		"::1",
		"fd00::1",
		"::ffff:127.0.0.1",
		"::ffff:7f00:1",
		"::ffff:a9fe:a9fe",
		"::127.0.0.1",
		"64:ff9b::7f00:1",
		"2002:c0a8:1::1",
		"192.0.0.170",
		"198.18.0.1",
		"0.0.0.0",
	])("blocks %s", (address) => {
		expect(isBlockedAddress(address)).toBe(true);
	});

	it("blocks the public addresses of the networks this machine is on", () => {
		const card = (family: string, cidr: string) =>
			({ family, cidr, address: cidr.split("/")[0] }) as NetworkInterfaceInfo;
		vi.mocked(networkInterfaces).mockReturnValue({
			lo: [{ ...card("IPv6", "::1/128"), internal: true }],
			eth0: [
				card("IPv4", "203.0.113.7/28"),
				card("IPv6", "2001:db8:1:2:aaaa::5/64"),
				card("IPv6", "2001:db8:9:9::5/128"), // given by DHCPv6
			],
		});
		for (const address of [
			"203.0.113.1",
			"::ffff:203.0.113.1",
			"2001:db8:1:2::1",
			"2001:db8:9:9::1",
		])
			expect(isBlockedAddress(address), address).toBe(true);
		for (const address of ["203.0.113.16", "2001:db8:1:3::1"])
			expect(isBlockedAddress(address), address).toBe(false);
		vi.mocked(networkInterfaces).mockReset();
	});

	it.each(["93.184.216.34", "2606:4700::1111"])(
		"allows the public address %s",
		(address) => {
			expect(isBlockedAddress(address)).toBe(false);
		},
	);

	it.each([
		"http://127.0.0.1/",
		"http://localhost:8787/",
		"http://[::1]/",
		"file:///etc/passwd",
		"http://user:pw@example.com/",
	])("refuses %s before any request", async (url) => {
		await expect(fetchPage(url)).rejects.toThrow(
			/Refused|Only http|credentials/,
		);
	});
});

describe("connection to the checked address", () => {
	it("connects to the address it was given, without resolving the name again", async () => {
		const server = createHttpServer((req, res) =>
			res.end(`host ${req.headers.host}`),
		);
		await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
		const { port } = server.address() as AddressInfo;
		try {
			// This name exists in no DNS: only the given address can be reached.
			const response = await getAt(
				new URL(`http://rebinding.invalid:${port}/`),
				"127.0.0.1",
			);
			expect(await response.text()).toBe(`host rebinding.invalid:${port}`);
		} finally {
			server.close();
		}
	});
});

describe("robots.txt", () => {
	const robots =
		"User-agent: *\nDisallow: /private/\nAllow: /private/public/\n\nUser-agent: OtherBot\nDisallow: /";
	it.each([
		["/docs/intro", true],
		["/private/secret", false],
		["/private/public/page", true],
	])("%s → %s", (path, allowed) => {
		expect(robotsAllows(robots, path)).toBe(allowed);
	});
});

describe("HTML to text", () => {
	const html = `<html><head><title>API &amp; Guide</title><style>.x{}</style></head>
		<body><nav>Menu</nav><main><h1>Install</h1><p>Run <code>npm i</code>.</p>
		<ul><li>Fast</li><li>Free</li></ul><script>track()</script></main><footer>©</footer></body></html>`;

	it("keeps the content, drops scripts, menus and footers", () => {
		const text = htmlToText(html);
		expect(text).toContain("# Install");
		expect(text).toContain("Run npm i.");
		expect(text).toContain("- Fast");
		expect(text).not.toMatch(/Menu|track\(\)|©/);
	});

	it("leaves no tag behind when tags are nested to dodge the cleanup", () => {
		const text = htmlToText(
			"<p>ok</p><scr<script>x</script>ipt>evil()</script><<b>i>",
		);
		// Read as a browser would: "<scr<script>" is one tag, "evil()" plain text. No tag is left.
		expect(text).not.toMatch(/<[a-z/!]/i);
		expect(text).toContain("ok");
	});

	it("reads the title and decodes entities", () => {
		expect(extractTitle(html)).toBe("API & Guide");
	});
});

describe("hostile pages", () => {
	// Thousands of tags that never close: four times the page must not take sixteen times as long.
	const time = (convert: () => unknown) => {
		const start = performance.now();
		convert();
		return performance.now() - start;
	};
	const convertAll = (body: string) => {
		htmlToText(body);
		extractTitle(body);
		links({ url: "http://x/", contentType: "text/html", body });
	};
	it.each(["<script>", "<h1>", "<pre>", "<!--", "<main>", "<title>", "<a "])(
		"converts a page full of %s in linear time",
		(piece) => {
			convertAll(piece.repeat(20_000)); // warm-up: the first run also compiles the code
			const small = time(() => convertAll(piece.repeat(20_000)));
			const large = time(() => convertAll(piece.repeat(80_000)));
			// Linear: about 4×. Quadratic took 16× and tens of seconds. A shared CI machine
			// stretches small timings, hence the margin and the floor.
			expect(large).toBeLessThan(Math.max(small * 12, 1_000));
		},
	);
});

describe("ctx_fetch_and_index", () => {
	it("indexes a page, returns only an outline, and uses the cache the second time", async () => {
		let downloads = 0;
		const server = createServer({
			stats: new Stats(),
			store: new Store(":memory:"),
			dataDir: tmpdir(),
			fetchPage: async (url) => {
				downloads++;
				return {
					url,
					contentType: "text/html",
					body: "<title>Docs</title><main><h2>Auth</h2><p>Use the X-Token header.</p></main>",
				};
			},
		});
		const client = await connect(server);
		const first = await call(client, "ctx_fetch_and_index", {
			url: "https://docs.example.com/",
		});
		expect(first.text).toContain("Auth");
		expect(first.text).not.toContain("X-Token"); // the content itself stays out of the context
		expect(
			(await call(client, "ctx_search", { query: "token header" })).text,
		).toContain("X-Token");
		expect(
			(
				await call(client, "ctx_fetch_and_index", {
					url: "https://docs.example.com/",
				})
			).text,
		).toMatch(/Already indexed/);
		expect(downloads).toBe(1);
	});
});
