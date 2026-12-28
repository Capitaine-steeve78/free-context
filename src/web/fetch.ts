// Fetching a web page for indexing, with the protections a tool driven by an AI agent needs:
// - SSRF: never reach private networks, this machine or cloud metadata endpoints;
// - redirects followed by hand (at most 5), each one checked again;
// - robots.txt respected, clear User-Agent, size and content-type limits.
import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { Readable } from "node:stream";
import { readLimited } from "../shared/body.js";
import { onOwnNetwork } from "../shared/network.js";

// Generic name on purpose: no information about the user or their project leaves the machine.
export const USER_AGENT = "Free-Context/0.0 (local documentation indexer)";
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 20_000;
const TEXT_TYPES = [
	"text/html",
	"text/plain",
	"text/markdown",
	"application/json",
	"application/xhtml+xml",
	"application/xml", // sitemaps
	"text/xml",
];

/** Addresses an agent must never make us reach. */
const BLOCKED = new BlockList();
for (const [network, prefix] of [
	["0.0.0.0", 8], // "this" network
	["10.0.0.0", 8], // private
	["100.64.0.0", 10], // carrier-grade NAT
	["127.0.0.0", 8], // loopback
	["169.254.0.0", 16], // link-local, including cloud metadata (169.254.169.254)
	["172.16.0.0", 12], // private
	["192.0.0.0", 24], // protocol assignments (some reach this machine)
	["192.168.0.0", 16], // private
	["198.18.0.0", 15], // benchmarking, used inside networks
	["224.0.0.0", 4], // multicast
	["240.0.0.0", 4], // reserved
] as const) {
	BLOCKED.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
	["::", 128], // unspecified
	["::1", 128], // loopback
	["64:ff9b::", 96], // NAT64: an IPv4 address behind, private ones included
	["64:ff9b:1::", 48], // local NAT64
	["2002::", 16], // 6to4: an IPv4 address inside, private ones included
	["fc00::", 7], // unique local (private)
	["fe80::", 10], // link-local
	["ff00::", 8], // multicast
] as const) {
	BLOCKED.addSubnet(network, prefix, "ipv6");
}

/** Also blocked: the networks this machine is on, whose devices may have public addresses. */
export function isBlockedAddress(address: string): boolean {
	const family = isIP(address);
	if (family === 0) return true;
	// IPv4 written as IPv6 must be judged as IPv4: ::ffff:127.0.0.1, or ::ffff:7f00:1 as URLs
	// write it, and the deprecated ::127.0.0.1.
	const mapped = /^::(ffff:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[2];
	if (mapped) return isBlockedAddress(mapped);
	const hex = /^::(ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(address);
	if (hex) {
		const [high, low] = [hex[2], hex[3]].map((h) =>
			Number.parseInt(h ?? "0", 16),
		);
		return isBlockedAddress(
			[
				(high ?? 0) >> 8,
				(high ?? 0) & 255,
				(low ?? 0) >> 8,
				(low ?? 0) & 255,
			].join("."),
		);
	}
	return (
		BLOCKED.check(address, family === 4 ? "ipv4" : "ipv6") ||
		onOwnNetwork(address, 64)
	);
}

/** The checked address to fetch `url` from. Refuses URLs that are not http(s) or whose host resolves to a blocked address. */
async function checkedAddress(url: URL): Promise<string> {
	if (url.protocol !== "http:" && url.protocol !== "https:")
		throw new Error(`Only http and https URLs are allowed (${url.protocol}).`);
	if (url.username || url.password)
		throw new Error("URLs with credentials are not allowed.");
	return publicAddress(url.hostname);
}

/** The address to connect to for `hostname`, refused when any of its addresses is blocked. */
export async function publicAddress(hostname: string): Promise<string> {
	const host = hostname.replace(/^\[|\]$/g, "");
	const addresses = isIP(host)
		? [host]
		: (await lookup(host, { all: true })).map((a) => a.address);
	const blocked = addresses.find(isBlockedAddress);
	if (blocked)
		throw new Error(
			`Refused: ${hostname} points to a private or local address (${blocked}).`,
		);
	if (!addresses[0]) throw new Error(`${hostname} has no address.`);
	return addresses[0];
}

/** The "field: value" lines of a robots.txt, comments removed. */
function robotsFields(robotsTxt: string): { key: string; value: string }[] {
	return robotsTxt.split(/\r?\n/).map((line) => {
		const [field = "", ...rest] = line.replace(/#.*/, "").split(":");
		return { key: field.trim().toLowerCase(), value: rest.join(":").trim() };
	});
}

/** robots.txt rules for every crawler ("*"): is this path allowed? Missing or unreadable robots.txt: allowed. */
export function robotsAllows(robotsTxt: string, path: string): boolean {
	let appliesToUs = false;
	const disallowed: string[] = [];
	const allowed: string[] = [];
	for (const { key, value } of robotsFields(robotsTxt)) {
		if (key === "user-agent")
			appliesToUs =
				value === "*" ||
				USER_AGENT.toLowerCase().startsWith(value.toLowerCase());
		else if (appliesToUs && key === "disallow" && value) disallowed.push(value);
		else if (appliesToUs && key === "allow" && value) allowed.push(value);
	}
	// The longest matching rule wins, as in the robots.txt standard (RFC 9309).
	const longest = (rules: string[]) =>
		Math.max(
			-1,
			...rules.filter((r) => path.startsWith(r)).map((r) => r.length),
		);
	return longest(allowed) >= longest(disallowed);
}

/** The Crawl-delay (seconds) that robots.txt asks of every crawler ("*"), if any. */
export function robotsCrawlDelay(robotsTxt: string): number | undefined {
	let appliesToUs = false;
	for (const { key, value } of robotsFields(robotsTxt)) {
		if (key === "user-agent") appliesToUs = value === "*";
		else if (appliesToUs && key === "crawl-delay") {
			const seconds = Number(value);
			if (Number.isFinite(seconds) && seconds >= 0) return seconds;
		}
	}
	return undefined;
}

async function fetchChecked(url: URL): Promise<Response> {
	return getAt(url, await checkedAddress(url));
}

/**
 * GET `url` from `address`, the one that was checked: the name is not resolved again, so a DNS
 * answer that changes in between (DNS rebinding) cannot send the request elsewhere. Redirects
 * are not followed.
 */
export function getAt(url: URL, address: string): Promise<Response> {
	const family = isIP(address);
	const get = url.protocol === "https:" ? httpsRequest : httpRequest;
	return new Promise((resolve, reject) => {
		const req = get(
			url,
			{
				headers: { "user-agent": USER_AGENT, accept: TEXT_TYPES.join(", ") },
				lookup: (_host, options, done) =>
					options.all
						? (
								done as (
									e: null,
									a: { address: string; family: number }[],
								) => void
							)(null, [{ address, family }])
						: done(null, address, family),
				signal: AbortSignal.timeout(TIMEOUT_MS),
			},
			(res) => {
				const status = res.statusCode ?? 502;
				const empty = [204, 205, 304].includes(status);
				if (empty) res.resume();
				resolve(
					new Response(
						empty ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>),
						{ status, headers: toHeaders(res.headers) },
					),
				);
			},
		);
		req.on("error", reject);
		req.end();
	});
}

/** Node's headers as the web-standard ones. */
export function toHeaders(raw: IncomingHttpHeaders): Headers {
	const headers = new Headers();
	for (const [name, value] of Object.entries(raw))
		for (const one of [value ?? []].flat()) headers.append(name, one);
	return headers;
}

/** robots.txt per site for 10 minutes, so a crawl reads it once and not before each page. */
const robotsCache = new Map<string, { text: string; at: number }>();
const ROBOTS_CACHE_MS = 10 * 60_000;

async function robotsTxt(origin: string): Promise<string> {
	const cached = robotsCache.get(origin);
	if (cached && Date.now() - cached.at < ROBOTS_CACHE_MS) return cached.text;
	const response = await fetchChecked(new URL("/robots.txt", origin));
	const text = response.ok ? await readPage(response) : "";
	robotsCache.set(origin, { text, at: Date.now() });
	return text;
}

async function checkRobots(url: URL): Promise<void> {
	// robots.txt unreachable: treated as "no rules", like crawlers do.
	const rules = await robotsTxt(url.origin).catch(() => "");
	if (!robotsAllows(rules, url.pathname + url.search))
		throw new Error(`Refused by ${url.origin}/robots.txt.`);
}

export interface FetchedPage {
	/** Final URL, after redirects. */
	url: string;
	contentType: string;
	body: string;
}

export async function fetchPage(address: string): Promise<FetchedPage> {
	let url = new URL(address);
	await checkRobots(url);
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		const response = await fetchChecked(url);
		const location = response.headers.get("location");
		if (response.status >= 300 && response.status < 400 && location) {
			url = new URL(location, url);
			continue;
		}
		if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}.`);
		const contentType = response.headers.get("content-type") ?? "";
		if (!TEXT_TYPES.some((type) => contentType.includes(type)))
			throw new Error(`Not a text page (${contentType || "unknown type"}).`);
		return {
			url: url.toString(),
			contentType,
			body: await readPage(response),
		};
	}
	throw new Error(`Too many redirects (more than ${MAX_REDIRECTS}).`);
}

const readPage = (response: Response): Promise<string> =>
	readLimited(
		response.body ?? [],
		MAX_BYTES,
		() => new Error(`Page too large (over ${MAX_BYTES / 1024 / 1024} MB).`),
	);
