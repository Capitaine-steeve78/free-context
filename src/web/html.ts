// Turns an HTML page into plain Markdown-like text, good enough for full-text search.
// shortcut: a basic converter without a real HTML parser (no tables, no nested lists, a skipped
// part ends at its first closing tag).
// Switch to a parser (e.g. a DOM implementation + an HTML-to-Markdown library) if pages
// come out poorly.

const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
};

function decodeEntities(text: string): string {
	return text.replace(
		/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
		(whole, code: string) => {
			if (code.startsWith("#x") || code.startsWith("#X"))
				return String.fromCodePoint(Number.parseInt(code.slice(2), 16));
			if (code.startsWith("#"))
				return String.fromCodePoint(Number(code.slice(1)));
			return ENTITIES[code.toLowerCase()] ?? whole;
		},
	);
}

export function extractTitle(html: string): string | undefined {
	const lower = html.toLowerCase();
	const open = lower.indexOf("<title");
	const from = open < 0 ? -1 : lower.indexOf(">", open);
	const end = from < 0 ? -1 : lower.indexOf("</title", from);
	if (end < 0) return undefined;
	const title = decodeEntities(html.slice(from + 1, end))
		.replace(/\s+/g, " ")
		.trim();
	return title || undefined;
}

/** Parts that are never content: skipped with everything inside. */
const SKIPPED = new Set([
	"head",
	"script",
	"style",
	"noscript",
	"svg",
	"nav",
	"footer",
	"header",
	"aside",
	"form",
	"template",
]);
const BLOCK_ENDS = new Set([
	"p",
	"div",
	"section",
	"ul",
	"ol",
	"table",
	"tr",
	"blockquote",
]);

export interface Tag {
	/** Lowercase name; empty for a comment or a stray "<". */
	name: string;
	closing: boolean;
	/** The whole tag, from "<" to ">". */
	raw: string;
}

/**
 * Walks the page once, calling `onText` for the text between tags and `onTag` for each tag.
 * `onTag` returns where to resume, to skip a whole part. Every step moves forward with
 * indexOf, so a hostile page (thousands of unclosed tags) still takes linear time; regular
 * expressions spanning tags do not (pentest R6).
 */
export function walkHtml(
	html: string,
	onText: (text: string) => void,
	onTag: (tag: Tag, next: number, lower: string) => number | undefined,
): void {
	const lower = html.toLowerCase();
	let pos = 0;
	while (pos < html.length) {
		const open = html.indexOf("<", pos);
		if (open < 0) break;
		if (open > pos) onText(html.slice(pos, open));
		if (html.startsWith("<!--", open)) {
			const end = html.indexOf("-->", open + 4);
			pos = end < 0 ? html.length : end + 3;
			continue;
		}
		const close = html.indexOf(">", open);
		if (close < 0) {
			// No tag ends any more: the rest is text, as before.
			onText(html.slice(open));
			return;
		}
		const raw = html.slice(open, close + 1);
		const match = /^<(\/?)([a-z][a-z0-9]*)/i.exec(raw);
		const tag = {
			name: match?.[2]?.toLowerCase() ?? "",
			closing: match?.[1] === "/",
			raw,
		};
		pos = onTag(tag, close + 1, lower) ?? close + 1;
	}
	if (pos < html.length) onText(html.slice(pos));
}

export function htmlToText(html: string): string {
	const out: string[] = [];
	// Keep only the first <main> or <article> when the page has one: it drops menus and sidebars.
	let main: { name: string; start: number; end?: number } | undefined;
	walkHtml(
		html,
		(text) => out.push(text),
		({ name, closing }, next, lower) => {
			if (!closing && SKIPPED.has(name)) {
				const end = lower.indexOf(`</${name}`, next);
				if (end < 0) return html.length;
				const after = lower.indexOf(">", end);
				return after < 0 ? html.length : after + 1;
			}
			if ((name === "main" || name === "article") && !main?.end) {
				if (!closing && !main) main = { name, start: out.length };
				else if (closing && main?.name === name) main.end = out.length;
			}
			const heading = /^h([1-6])$/.exec(name)?.[1];
			if (heading)
				out.push(closing ? "\n\n" : `\n\n${"#".repeat(Number(heading))} `);
			else if (name === "pre") out.push(closing ? "\n```\n\n" : "\n\n```\n");
			else if (name === "li" && !closing) out.push("\n- ");
			else if (name === "br") out.push("\n");
			else if (closing && BLOCK_ENDS.has(name)) out.push("\n\n");
			return undefined;
		},
	);
	const kept = main?.end === undefined ? out : out.slice(main.start, main.end);
	return decodeEntities(kept.join(""))
		.split("\n")
		.map((line) => line.replace(/[ \t]+/g, " ").trimEnd())
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}
