// Helpers to keep a long command output out of the agent's context while showing what matters.

// No \w* before the words: it found nothing more, and took seconds on long lines of letters.
const PROBLEM =
	/(error|errors|exception|warning)\b|\b(fatal|panic|traceback|fail|failed|failure|failing|denied|refused|cannot|unable)\b|échec|erreur|✗|✘|\bE_[A-Z]+/iu;
const MAX_PROBLEM_LINES = 8;

/** The first distinct lines of an output that look like errors, failures or warnings. */
export function problemLines(output: string): string[] {
	const found = new Set<string>();
	for (const line of output.split("\n")) {
		const trimmed = line.trim().slice(0, 300);
		if (trimmed && PROBLEM.test(trimmed)) found.add(trimmed);
		if (found.size >= MAX_PROBLEM_LINES) break;
	}
	return [...found];
}

/**
 * How the agent finds a source of the index again. Some sessions have the hooks without the MCP
 * tools (the cloud threads of a Claude project): `searchCommand` then does it from the shell.
 */
export function howToSearch(source: string, searchCommand?: string): string {
	return (
		`search it with ctx_search (source: '${source}')` +
		(searchCommand
			? ` or, if you do not have that tool, in the shell: ${searchCommand} --source ${source} "words to find"`
			: "")
	);
}

/** `free-context search`: what it prints was asked for, passage by passage. */
export const isIndexSearch = (command: string) =>
	/^\s*(&\s*)?("[^"]*free-context[^"]*"|[^\s"]*free-context\S*|node \S+) search [^;&|<>`$\n]*$/.test(
		command,
	);

/**
 * Does this shell command only show source files or documents, perhaps with a few searches? The
 * agent needs that text: put aside, it would be read again, piece by piece.
 */
export function showsSource(command: string): boolean {
	const bare = command
		.replace(/'[^']*'|"[^"$`]*"/g, "_")
		.replace(/2>(\/dev\/null|&1)/g, "");
	const parts = bare.split(/;|&&|\|\|?|\n/).map((part) => part.trim());
	return (
		!/[<>`]|\$\(/.test(bare) &&
		!/\.(log|jsonl|csv|tsv|txt|out)\b/.test(command) &&
		parts.some((part) =>
			/^(cat|sed -n|nl|get-content|gc|type)\b/i.test(part),
		) &&
		parts.every((part) =>
			/^(cat|sed -n|nl|get-content|gc|type|head|tail|select-object|grep|git grep|select-string|sls|cut|echo|cd|set-location|ls|get-childitem|dir|pwd)\b|^$/i.test(
				part,
			),
		)
	);
}
