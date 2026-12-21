import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { createServer } from "../src/server.js";
import { crawlSite, links } from "../src/web/crawl.js";
import type { FetchedPage } from "../src/web/fetch.js";
import { robotsCrawlDelay } from "../src/web/fetch.js";
import { call, connect } from "./helpers.js";

// A fake site: no network in tests.
function site(pages: Record<string, string>) {
	const fetched: string[] = [];
	const fetchPage = async (url: string): Promise<FetchedPage> => {
		fetched.push(url);
		const body = pages[url];
		if (body === undefined) throw new Error("HTTP 404");
		const contentType = url.endsWith(".xml")
			? "application/xml"
			: url.endsWith(".txt")
				? "text/plain"
				: "text/html";
		return { url, contentType, body };
	};
	return { fetchPage, fetched };
}
const page = (title: string, ...hrefs: string[]) =>
	`<title>${title}</title><main><p>${title} text.</p>${hrefs.map((h) => `<a href="${h}">x</a>`).join("")}</main>`;

const options = (indexed: string[] = []) => ({
	maxPages: 50,
	maxDepth: 3,
	delayMs: 0,
	isIndexed: (url: string) => indexed.includes(url),
	onPage: (url: string) => indexed.push(url),
});

describe("crawlSite", () => {
	it("follows links on the same site, under the start folder, once per page", async () => {
		const { fetchPage, fetched } = site({
			"https://d.dev/docs/": page(
				"Home",
				"intro",
				"/docs/api#auth",
				"/blog/",
				"https://other.dev/docs/x",
				"logo.png",
			),
			"https://d.dev/docs/intro": page("Intro", "/docs/", "/docs/api"),
			"https://d.dev/docs/api": page("API"),
		});
		const indexed: string[] = [];
		const report = await crawlSite(
			"https://d.dev/docs/",
			options(indexed),
			fetchPage,
		);
		expect(report.source).toBe("links");
		expect(indexed).toEqual([
			"https://d.dev/docs/",
			"https://d.dev/docs/intro",
			"https://d.dev/docs/api",
		]);
		expect(fetched).not.toContain("https://d.dev/blog/");
		expect(
			fetched.some((u) => u.includes("other.dev") || u.endsWith(".png")),
		).toBe(false);
	});

	it("uses the sitemap when it lists pages, and respects max_pages and depth", async () => {
		const { fetchPage } = site({
			"https://d.dev/sitemap.xml":
				"<urlset><url><loc>https://d.dev/docs/a</loc></url><url><loc>https://d.dev/docs/b</loc></url><url><loc>https://d.dev/docs/c</loc></url></urlset>",
			"https://d.dev/docs/a": page("A"),
			"https://d.dev/docs/b": page("B"),
			"https://d.dev/docs/c": page("C"),
		});
		const report = await crawlSite(
			"https://d.dev/docs/",
			{ ...options(), maxPages: 2 },
			fetchPage,
		);
		expect(report.source).toBe("sitemap");
		expect(report.indexed).toEqual([
			"https://d.dev/docs/a",
			"https://d.dev/docs/b",
		]);
		expect(report.stoppedBy).toBe("max_pages");

		const deep = site({
			"https://d.dev/": page("0", "/1"),
			"https://d.dev/1": page("1", "/2"),
			"https://d.dev/2": page("2"),
		});
		const shallow = await crawlSite(
			"https://d.dev/",
			{ ...options(), maxDepth: 1 },
			deep.fetchPage,
		);
		expect(shallow.indexed).toEqual(["https://d.dev/", "https://d.dev/1"]);
	});

	it("skips pages already indexed, and reports failures", async () => {
		const { fetchPage } = site({
			"https://d.dev/": page("Home", "/a", "/missing"),
			"https://d.dev/a": page("A"),
		});
		const report = await crawlSite(
			"https://d.dev/",
			options(["https://d.dev/"]),
			fetchPage,
		);
		expect(report.indexed).toEqual(["https://d.dev/a"]);
		expect(report.alreadyIndexed).toBe(1);
		expect(report.failed).toEqual([
			{ url: "https://d.dev/missing", reason: "HTTP 404" },
		]);
	});

	it("reads links and Crawl-delay", () => {
		expect(
			links({
				url: "https://d.dev/x/y",
				contentType: "text/html",
				body: '<a class="n" href="../z?a=1&amp;b=2#top">',
			}),
		).toEqual(["https://d.dev/z?a=1&b=2"]);
		expect(
			robotsCrawlDelay(
				"User-agent: bot\nCrawl-delay: 9\n\nUser-agent: *\nCrawl-delay: 2",
			),
		).toBe(2);
		expect(robotsCrawlDelay("User-agent: *\nDisallow: /x")).toBeUndefined();
	});
});

describe("ctx_crawl", () => {
	it("indexes the pages and returns only a short report", async () => {
		const { fetchPage } = site({
			"https://d.dev/docs/": page("Home", "auth"),
			"https://d.dev/docs/auth":
				"<title>Auth</title><main><p>Send the X-Token header.</p></main>",
		});
		const server = createServer({
			stats: new Stats(),
			store: new Store(":memory:"),
			dataDir: tmpdir(),
			fetchPage,
			crawlDelayMs: 0,
		});
		const client = await connect(server);
		const first = await call(client, "ctx_crawl", {
			url: "https://d.dev/docs/",
		});
		expect(first.text).toContain("Indexed 2 page(s)");
		expect(first.text).not.toContain("X-Token");
		expect(
			(await call(client, "ctx_search", { query: "token header" })).text,
		).toContain("X-Token");
		expect(
			(await call(client, "ctx_crawl", { url: "https://d.dev/docs/" })).text,
		).toMatch(/Indexed 0 page\(s\).*2 already indexed/);
	});
});
