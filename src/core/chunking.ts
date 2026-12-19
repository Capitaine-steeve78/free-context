export interface Chunk {
	/** Titre Markdown le plus proche au-dessus du morceau (vide s'il n'y en a pas). */
	title: string;
	body: string;
}

/** Taille maximale d'un morceau, en caractères. Assez petit pour qu'un résultat de recherche reste léger. */
export const MAX_CHUNK_CHARS = 1500;

/**
 * Découpe un texte en morceaux : d'abord par titres Markdown (en ignorant les blocs de code),
 * puis par paragraphes pour respecter MAX_CHUNK_CHARS.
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
		// Le titre reste aussi dans le corps : il fait partie du texte cherchable.
		const current = sections[sections.length - 1] as Chunk;
		current.body += `${line}\n`;
	}
	return sections;
}

function splitBySize(text: string, maxChars: number): string[] {
	const parts: string[] = [];
	let current = "";
	for (const paragraph of text.split(/\n{2,}/)) {
		if (current && current.length + paragraph.length + 2 > maxChars) {
			parts.push(current);
			current = "";
		}
		current = current ? `${current}\n\n${paragraph}` : paragraph;
		// Un paragraphe trop long à lui seul est coupé net.
		while (current.length > maxChars) {
			parts.push(current.slice(0, maxChars));
			current = current.slice(maxChars);
		}
	}
	if (current) parts.push(current);
	return parts;
}
