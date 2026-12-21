// Pages that need JavaScript, on the shared team server only (design: docs/design/18-site-crawl.md,
// part 2). With "render": "browser" in web.json, an HTML page is opened in the Chrome or Edge
// installed on the server, driven by playwright-core (optional dependency, downloads nothing),
// and its HTML after the scripts ran is indexed instead. The standalone binary does not contain
// playwright-core: it loads the one installed in the data folder (see docs/team-server.md).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { z } from "zod";
import { assertPublicUrl, type FetchedPage, fetchPage } from "./fetch.js";

export const WEB_FILE = "web.json";
export const webFileSchema = z.object({
	/** plain: the page as the server sends it. browser: after its JavaScript ran (team server). */
	render: z.enum(["plain", "browser"]).default("plain"),
});

const PAGE_TIMEOUT_MS = 20_000;
const MAX_BYTES = 5 * 1024 * 1024;
/** The browser is kept open between pages, and closed after this long unused. */
const IDLE_MS = 60_000;

export function readWebSettings(
	dataDir: string,
): z.infer<typeof webFileSchema> {
	try {
		return webFileSchema.parse(
			JSON.parse(readFileSync(join(dataDir, WEB_FILE), "utf8")),
		);
	} catch {
		return webFileSchema.parse({});
	}
}

/**
 * The fetcher of the team server: the plain one, plus rendering when web.json asks for it (read
 * at each page, so a change in the dashboard applies at once).
 */
export function teamFetcher(dataDir: string) {
	return async (url: string): Promise<FetchedPage> => {
		// The plain fetch first: robots.txt, SSRF checks, redirects, type and size limits.
		const page = await fetchPage(url);
		if (
			readWebSettings(dataDir).render !== "browser" ||
			!page.contentType.includes("html")
		)
			return page;
		try {
			return { ...page, body: await renderPage(page.url, { dataDir }) };
		} catch (error) {
			console.error(
				`free-context: ${url} indexed without JavaScript: ${error instanceof Error ? error.message : error}`,
			);
			return page;
		}
	};
}

type Browser = import("playwright-core").Browser;
let browser: Promise<Browser> | undefined;
let idleTimer: NodeJS.Timeout | undefined;

async function launch(dataDir?: string): Promise<Browser> {
	const { chromium } = await import("playwright-core").catch(() => {
		if (dataDir)
			try {
				// The binary cannot import from npm's folders: it reads the copy in the data folder.
				return createRequire(join(dataDir, "package.json"))(
					"playwright-core",
				) as typeof import("playwright-core");
			} catch {}
		throw new Error(
			`playwright-core is not installed: run "npm install playwright-core" in ${dataDir ?? "the data folder"}.`,
		);
	});
	const executablePath = process.env.FREE_CONTEXT_BROWSER;
	if (executablePath) return chromium.launch({ executablePath });
	// The browsers installed on the machine, in this order: nothing is downloaded.
	for (const channel of ["chrome", "msedge", "chromium"])
		try {
			return await chromium.launch({ channel });
		} catch {}
	throw new Error(
		"no Chrome or Edge found: install one, or set FREE_CONTEXT_BROWSER to a Chromium-based browser.",
	);
}

/**
 * The HTML of `url` after its scripts ran. Every request the page makes goes through the same
 * address check as a plain fetch; downloads and new windows are refused.
 * `allowPrivate` is for tests, which serve their pages on this machine.
 */
export async function renderPage(
	url: string,
	options: { allowPrivate?: boolean; dataDir?: string } = {},
): Promise<string> {
	browser ??= launch(options.dataDir);
	const instance = await browser.catch((error) => {
		browser = undefined;
		throw error;
	});
	clearTimeout(idleTimer);
	const context = await instance.newContext({
		acceptDownloads: false,
		javaScriptEnabled: true,
	});
	try {
		await context.route("**/*", async (route) => {
			const target = new URL(route.request().url());
			if (target.protocol === "data:") return route.continue();
			try {
				if (!options.allowPrivate) await assertPublicUrl(target);
				else if (!["http:", "https:"].includes(target.protocol))
					throw new Error("not http");
				await route.continue();
			} catch {
				await route.abort("blockedbyclient");
			}
		});
		const page = await context.newPage();
		context.on("page", (popup) => {
			if (popup !== page) void popup.close();
		});
		await page
			.goto(url, { waitUntil: "networkidle", timeout: PAGE_TIMEOUT_MS })
			.catch(async (error) => {
				// A page that never goes quiet: what it shows by then is still worth indexing.
				if (!String(error).includes("Timeout")) throw error;
			});
		const html = await page.content();
		if (Buffer.byteLength(html) > MAX_BYTES)
			throw new Error("rendered page too large (over 5 MB).");
		return html;
	} finally {
		await context.close();
		idleTimer = setTimeout(() => {
			const closing = browser;
			browser = undefined;
			void closing?.then((b) => b.close());
		}, IDLE_MS);
		idleTimer.unref();
	}
}
