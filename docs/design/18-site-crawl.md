🇫🇷 [Version française](../../translation/fr/docs/design/18-site-crawl.md)

# Idea 18: crawling a whole site

## Goal
Index a whole documentation site (a library's docs, an API reference) in one call, so the agent
searches it with `ctx_search` instead of reading pages one by one. Today `ctx_fetch_and_index`
takes one page. Idea taken from [Firecrawl](https://github.com/firecrawl/firecrawl) (AGPL-3.0):
only the idea, from its public description. No code, text, test or tool name is taken from it
(see [CLEAN-ROOM.md](../../CLEAN-ROOM.md)).

## Part 1: crawl a site (light, built in)
A new MCP tool, `ctx_crawl`:
- **Input:** a start URL, `max_pages` (default 50, at most 500), `max_depth` (default 3), an
  optional path prefix to stay under (default: the start URL's folder, e.g. `/docs/`),
  `ttl_hours` like `ctx_fetch_and_index`.
- **Which pages:** the site's `sitemap.xml` first when it lists pages under the prefix, else the
  links of each page, breadth first. Same origin only (scheme, host, port); `#fragments` and
  duplicate URLs are dropped; only `text/html` and `text/plain` pages are kept.
- **Politeness:** `robots.txt` read once per crawl and applied to every page, including its
  `Crawl-delay`; one request at a time, at least 250 ms apart; the existing User-Agent, size
  limits and SSRF protection (no private or local addresses, checked again after each
  redirect).
- **Indexing:** each page becomes its own source, labelled with its URL, through the same
  HTML-to-text conversion and chunking as `ctx_fetch_and_index`. A page already indexed and
  not expired is skipped, so running the crawl again only fetches what is missing.
- **Output:** a short report (pages indexed, skipped and why, the first headings), never the
  pages themselves. The crawl stops at `max_pages`, or after 5 minutes, and says so.
- **Where it runs:** in the MCP server, and on the shared team server (it needs no local
  files), so a team crawls a site once for everyone.

## Part 2: pages that need JavaScript (optional)
Some sites show nothing without JavaScript. With `"render": "browser"` in a new `web.json`
setting (dashboard Settings), pages are opened in a headless browser before conversion.
- **Browser:** the Chrome or Edge already installed on the machine, driven with
  `playwright-core` (Apache-2.0), which downloads nothing by itself. No browser found: the
  page is fetched as today, and the report says so.
- **Off by default:** it is slow, heavy and runs the site's code. Meant for the team server
  rather than each developer's machine.
- **Safety:** the browser blocks requests to private and local addresses as the plain fetcher
  does; downloads and pop-ups are refused; each page has a time limit.

## Left out
Structured extraction to a schema: the agent already does it well from what `ctx_search`
returns.

## The maintainer's decisions
1. Default limits: 50 pages, depth 3, 500 pages at most.
2. Part 2 only on the team server, not in the standalone binary: the server does the heavy work.

## Steps
1. **Done.** `src/web/crawl.ts`: sitemap reading, link extraction, queue with the limits, robots.txt and
   delay; tests with a local test site (no network).
2. **Done.** `ctx_crawl` in the MCP server and the shared server; docs EN/FR; compatibility table.
3. **Done.** Browser rendering (`web.json`, `src/web/browser.ts`), on the team server only.
