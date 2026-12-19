// Turns an HTML page into plain Markdown-like text, good enough for full-text search.
// shortcut: a basic converter without a real HTML parser (no tables, no nested lists).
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
	const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
	return title ? decodeEntities(title).replace(/\s+/g, " ").trim() : undefined;
}

export function htmlToText(html: string): string {
	let text = html
		// Parts that are never content.
		.replace(
			/<(head|script|style|noscript|svg|nav|footer|header|aside|form|template)\b[\s\S]*?<\/\1>/gi,
			"",
		)
		.replace(/<!--[\s\S]*?-->/g, "");

	// Keep only <main> or <article> when the page has one: it drops menus and sidebars.
	const main = /<(main|article)\b[^>]*>([\s\S]*?)<\/\1>/i.exec(text)?.[2];
	if (main) text = main;

	text = text
		.replace(
			/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi,
			(_, level: string, inner: string) =>
				`\n\n${"#".repeat(Number(level))} ${inner}\n\n`,
		)
		.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, "\n\n```\n$1\n```\n\n")
		.replace(/<li\b[^>]*>/gi, "\n- ")
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<\/(p|div|section|ul|ol|table|tr|blockquote)>/gi, "\n\n")
		.replace(/<[^>]+>/g, "");

	return decodeEntities(text)
		.split("\n")
		.map((line) => line.replace(/[ \t]+/g, " ").trimEnd())
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}
