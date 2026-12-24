// Claude Code gives a hook the first 30,000 characters of a shell output, and the path of the file
// where it put all of it. Only called on the person's machine: a server must never open that path.
import { readFileSync, statSync } from "node:fs";

/** Above it, only the start that Claude Code gives is kept. */
const MAX_BYTES = 20_000_000;

/** The same hook input, with the whole shell output when Claude Code cut it. */
export function withWholeOutput(input: unknown, maxBytes = MAX_BYTES): unknown {
	const result = (input as { tool_response?: unknown } | null)?.tool_response as
		| { persistedOutputPath?: unknown; stdout?: unknown }
		| null
		| undefined;
	const path = result?.persistedOutputPath;
	if (typeof path !== "string") return input;
	let stdout = `${result?.stdout}\n[… cut here by Claude Code: the rest is only in ${path}]`;
	try {
		const file = statSync(path);
		if (file.isFile() && file.size <= maxBytes)
			stdout = readFileSync(path, "utf8");
	} catch {
		// already deleted: the start is still there
	}
	return { ...(input as object), tool_response: { ...result, stdout } };
}
