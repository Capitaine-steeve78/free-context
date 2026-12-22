// Claude Code's own record of a session, one JSON object per line. Its format is not documented:
// what cannot be read is skipped, and only sizes ever leave these functions, never the text.
import { closeSync, fstatSync, openSync, readSync } from "node:fs";

/** What is read of a line, whatever else it holds. */
export interface TranscriptLine {
	type?: string;
	subtype?: string;
	isSidechain?: boolean;
	message?: {
		id?: string;
		content?: unknown;
		usage?: {
			input_tokens?: number;
			cache_read_input_tokens?: number;
			cache_creation_input_tokens?: number;
			output_tokens?: number;
		};
	};
	attachment?: Record<string, unknown> & { type?: string };
}

export function parseLine(line: string): TranscriptLine | undefined {
	try {
		const parsed: unknown = JSON.parse(line);
		return parsed && typeof parsed === "object" ? parsed : undefined;
	} catch {
		return undefined;
	}
}

/** Tokens the model read for an answer, cached or not: the size of the session then. 0 if unknown. */
export function promptTokens({ message }: TranscriptLine): number {
	const usage = message?.usage;
	return (
		(usage?.input_tokens ?? 0) +
		(usage?.cache_read_input_tokens ?? 0) +
		(usage?.cache_creation_input_tokens ?? 0)
	);
}

/** Enough for the last answer, whatever the length of the session. */
const TAIL_BYTES = 512 * 1024;

/**
 * Tokens the session holds, from the last answer in its transcript. Only for a Claude Code
 * UserPromptSubmit input; undefined when unknown, or when the session was just compacted.
 */
export function contextTokens(input: unknown): number | undefined {
	const { hook_event_name, transcript_path } = (input ?? {}) as Record<
		string,
		unknown
	>;
	if (
		hook_event_name !== "UserPromptSubmit" ||
		typeof transcript_path !== "string"
	)
		return undefined;
	for (const text of lastLines(transcript_path).reverse()) {
		const line = parseLine(text);
		if (!line || line.isSidechain) continue;
		if (line.subtype === "compact_boundary") return undefined;
		const tokens = line.type === "assistant" ? promptTokens(line) : 0;
		if (tokens > 0) return tokens;
	}
	return undefined;
}

function lastLines(path: string): string[] {
	let file: number | undefined;
	try {
		file = openSync(path, "r");
		const { size } = fstatSync(file);
		const tail = Buffer.alloc(Math.min(size, TAIL_BYTES));
		readSync(file, tail, 0, tail.length, size - tail.length);
		return tail.toString("utf8").split("\n");
	} catch {
		return []; // no transcript to read: no alert
	} finally {
		if (file !== undefined) closeSync(file);
	}
}
