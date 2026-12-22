// The instructions of the MCP server, apart so that the light client gives them without loading it.

/** When to choose these tools: agents read it at the start of a session, their subagents too. */
export function whenToUse(tools: {
	/** ctx_execute is offered. */
	runs: boolean;
	/** The code_* tools are offered. */
	code: boolean;
}): string {
	return [
		"Free-Context answers from large files and outputs without filling your context. Choose it over your usual tools for:",
		...(tools.code
			? [
					"- one function, class or method of TypeScript, JavaScript or Python code, or who uses it: code_context gives its code, its users and what it uses in one call, instead of grep then reading files; code_impact before you change it;",
				]
			: []),
		...(tools.runs
			? [
					"- counting, filtering or looking for something in logs, data or long files, and scripts that print a lot: ctx_execute, with `intent` for what you look for;",
				]
			: []),
		"- anything already indexed (long outputs, documents, web pages): ctx_search.",
		"Keep your usual tools for short commands and for editing. Tell your subagents the same.",
	].join("\n");
}
