export interface Chunk {
	/** Closest Markdown heading above the chunk (empty if there is none). */
	title: string;
	body: string;
}

/** Maximum size of a chunk, in characters. Small enough to keep a search result lightweight. */
export const MAX_CHUNK_CHARS = 1500;

/**
 * Splits a text into chunks: first by Markdown headings (ignoring code blocks),
 * then by paragraphs to respect MAX_CHUNK_CHARS.
 */
export function chunkText(text: string, maxChars = MAX_CHUNK_CHARS): Chunk[] {
	const chunks: Chunk[] = [];
	for (const section of splitByHeadings(text)) {
		for (const body of splitBySize(section.body, maxChars)) {
			if (body.trim()) chunks.push({ title: section.title, body: body.trim() });
		}
	}
	return chunks;
}

function splitByHeadings(text: string): Chunk[] {
	const sections: Chunk[] = [{ title: "", body: "" }];
	let inCodeBlock = false;
	for (const line of text.split(/\r?\n/)) {
		if (line.trimStart().startsWith("```")) inCodeBlock = !inCodeBlock;
		const heading = inCodeBlock ? null : /^#{1,6}\s+(.*)$/.exec(line);
		if (heading) sections.push({ title: heading[1]?.trim() ?? "", body: "" });
		// The heading also stays in the body: it is part of the searchable text.
		const current = sections[sections.length - 1] as Chunk;
		current.body += `${line}\n`;
	}
	return sections;
}

function splitBySize(text: string, maxChars: number): string[] {
	const parts: string[] = [];
	let current = "";
	for (const paragraph of text.split(/\n{2,}/)) {
		// Start a new chunk only if the paragraph fits in one: a too-long paragraph is cut anyway,
		// and flushing first would leave a useless chunk holding just a heading.
		if (
			current &&
			current.length + paragraph.length + 2 > maxChars &&
			paragraph.length <= maxChars
		) {
			parts.push(current);
			current = "";
		}
		current = current ? `${current}\n\n${paragraph}` : paragraph;
		// A paragraph that is too long on its own is cut hard.
		while (current.length > maxChars) {
			parts.push(current.slice(0, maxChars));
			current = current.slice(maxChars);
		}
	}
	if (current) parts.push(current);
	return parts;
}
