// Crawling a documentation site for ctx_crawl (design: docs/design/18-site-crawl.md).
// Pages come from the site's sitemap.xml when it lists some, else from the links of each page,
// breadth first. Every request goes through fetchPage, so the SSRF protection, robots.txt and
// size limits of a single fetch apply to each page.
import type { FetchedPage } from "./fetch.js";
import { robotsCrawlDelay } from "./fetch.js";
import { walkHtml } from "./html.js";

export interface CrawlOptions {
	maxPages: number;
	maxDepth: number;
	/** Only URLs whose path starts with it. Default: the start URL's folder, e.g. "/docs/". */
	pathPrefix?: string | undefined;
	/** Pages already indexed: not indexed again, and not counted in maxPages. */
	isIndexed: (url: string) => boolean;
	/** Called for each new page. */
	onPage: (url: string, page: FetchedPage) => void;
	/** Pause between two requests (at least; robots.txt Crawl-delay may ask for more). */
	delayMs?: number;
	/** The crawl stops after this long. */
	timeLimitMs?: number;
}

export interface CrawlReport {
	indexed: string[];
	alreadyIndexed: number;
	failed: { url: string; reason: string }[];
	/** Why it stopped before running out of pages, if it did. */
	stoppedBy?: "max_pages" | "time limit";
	/** "sitemap" or "links". */
	source: "sitemap" | "links";
}

const DEFAULT_DELAY_MS = 250;
const MAX_DELAY_MS = 10_000;
const MAX_SITEMAPS = 10;
/** Links that are never text pages: not worth a request. */
const BINARY =
	/\.(png|jpe?g|gif|svg|webp|ico|pdf|zip|gz|tgz|tar|exe|dmg|mp4|mp3|woff2?|ttf|css|js)$/i;

export async function crawlSite(
	start: string,
	options: CrawlOptions,
	fetchPage: (url: string) => Promise<FetchedPage>,
): Promise<CrawlReport> {
	const origin = new URL(start).origin;
	const prefix =
		options.pathPrefix ?? new URL(start).pathname.replace(/[^/]*$/, "");
	const inScope = (url: URL) =>
		url.origin === origin &&
		url.pathname.startsWith(prefix) &&
		!BINARY.test(url.pathname);

	const deadline = Date.now() + (options.timeLimitMs ?? 5 * 60_000);
	let delay = options.delayMs ?? DEFAULT_DELAY_MS;
	let lastRequest = 0;
	const get = async (url: string) => {
		const wait = lastRequest + delay - Date.now();
		if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
		lastRequest = Date.now();
		return fetchPage(url);
	};

	try {
		const crawlDelay = robotsCrawlDelay(
			(await get(`${origin}/robots.txt`)).body,
		);
		if (crawlDelay !== undefined)
			delay = Math.max(delay, Math.min(crawlDelay * 1000, MAX_DELAY_MS));
	} catch {
		// No robots.txt: no Crawl-delay. fetchPage still applies its rules to every page.
	}

	const report: CrawlReport = {
		indexed: [],
		alreadyIndexed: 0,
		failed: [],
		source: "links",
	};
	const fromSitemap = await sitemapUrls(origin, get);
	const listed = fromSitemap.filter((u) => inScope(new URL(u)));
	if (listed.length > 0) report.source = "sitemap";

	// Breadth first: [url, depth]. From a sitemap, the pages are already all known.
	const queue: [string, number][] =
		listed.length > 0 ? listed.map((u) => [u, 0]) : [[normalize(start), 0]];
	const seen = new Set(queue.map(([u]) => u));

	while (queue.length > 0) {
		if (report.indexed.length >= options.maxPages) {
			report.stoppedBy = "max_pages";
			break;
		}
		if (Date.now() > deadline) {
			report.stoppedBy = "time limit";
			break;
		}
		const [url, depth] = queue.shift() as [string, number];
		const cached = options.isIndexed(url);
		// A known page is fetched again only for its links, when there is no sitemap.
		if (cached && (report.source === "sitemap" || depth >= options.maxDepth)) {
			report.alreadyIndexed++;
			continue;
		}
		let page: FetchedPage;
		try {
			page = await get(url);
		} catch (error) {
			report.failed.push({
				url,
				reason: error instanceof Error ? error.message : String(error),
			});
			continue;
		}
		if (cached) report.alreadyIndexed++;
		else {
			options.onPage(url, page);
			report.indexed.push(url);
		}
		if (report.source === "links" && depth < options.maxDepth) {
			for (const link of links(page)) {
				if (!seen.has(link) && inScope(new URL(link))) {
					seen.add(link);
					queue.push([link, depth + 1]);
				}
			}
		}
	}
	return report;
}

/** The URL without its #fragment, so a page is not fetched once per anchor. */
function normalize(url: string): string {
	const parsed = new URL(url);
	parsed.hash = "";
	return parsed.toString();
}

/** The links of an HTML page, as absolute URLs. */
export function links(page: FetchedPage): string[] {
	if (!page.contentType.includes("html")) return [];
	const found: string[] = [];
	// Tag by tag (linear even on a hostile page), then the href inside one <a> tag.
	walkHtml(
		page.body,
		() => {},
		({ name, closing, raw }) => {
			const href =
				name === "a" && !closing
					? /\shref\s*=\s*["']([^"']+)["']/i.exec(raw)?.[1]
					: undefined;
			if (href)
				try {
					const url = new URL(href.replaceAll("&amp;", "&"), page.url);
					if (url.protocol === "http:" || url.protocol === "https:")
						found.push(normalize(url.toString()));
				} catch {
					// not a URL: skipped
				}
			return undefined;
		},
	);
	return found;
}

/** Page URLs of the site's sitemap.xml, following a sitemap index one level down. */
async function sitemapUrls(
	origin: string,
	get: (url: string) => Promise<FetchedPage>,
): Promise<string[]> {
	const locs = async (url: string) => {
		try {
			const { body } = await get(url);
			return [...body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) =>
				(m[1] ?? "").replaceAll("&amp;", "&"),
			);
		} catch {
			return [];
		}
	};
	const pages: string[] = [];
	const nested: string[] = [];
	for (const loc of await locs(`${origin}/sitemap.xml`))
		(/\.xml(\.gz)?$/i.test(loc) ? nested : pages).push(loc);
	for (const sitemap of nested.slice(0, MAX_SITEMAPS))
		pages.push(...(await locs(sitemap)).filter((u) => !/\.xml$/i.test(u)));
	const valid = pages.flatMap((u) => {
		try {
			return [normalize(u)];
		} catch {
			return [];
		}
	});
	return [...new Set(valid)];
}
