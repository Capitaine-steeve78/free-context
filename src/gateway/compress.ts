// Compression of tool results: a large tool output sent back to the model is shortened to its
// beginning and end before it leaves for the API, and its full text is indexed in Free-Context so
// the agent can still find any line with ctx_search. Saves input tokens at every later turn,
// because the whole conversation is sent again each time.
//
// Deterministic on purpose: the same output always gives the same shortened text, so the
// conversation's beginning stays identical from one turn to the next and the API's prompt cache
// keeps working.
import { createHash } from "node:crypto";
import { OUTPUT_MEANING_PASSAGES, type Store } from "../core/store.js";
import type { Middleware } from "./pipeline.js";

/** Indexed outputs are kept one day, like ctx_execute's. */
const INDEX_TTL_MS = 24 * 3_600_000;

/**
 * Shortens `text` when it is larger than `maxBytes`: keeps its first and last parts (errors and
 * summaries are usually at the end) and says where the full text is.
 */
export function shortenOutput(
	text: string,
	maxBytes: number,
	store?: Store,
): string {
	const size = Buffer.byteLength(text);
	if (size <= maxBytes) return text;
	const source = `tool-output-${createHash("sha256").update(text).digest("hex").slice(0, 12)}`;
	if (store && !store.hasSource(source))
		store.index(source, text, {
			ttlMs: INDEX_TTL_MS,
			meaningPassages: OUTPUT_MEANING_PASSAGES,
		});
	// Characters, not bytes: never cut a character in two. Close enough for the budget.
	const keep = Math.floor(maxBytes / 2);
	const where = store
		? `The full output is indexed: ctx_search with source "${source}".`
		: "The full output is not kept.";
	return `${text.slice(0, keep)}\n[… ${size - maxBytes} bytes removed by the Free-Context gateway. ${where} …]\n${text.slice(-keep)}`;
}

/** Shortens large tool results in Anthropic and OpenAI-style requests. */
export function compressionMiddleware(
	maxBytes: number,
	store?: Store,
): Middleware {
	const shorten = (text: string) => shortenOutput(text, maxBytes, store);
	return (request) => {
		const messages = request.body.messages;
		if (!Array.isArray(messages)) return request;
		for (const message of messages as Record<string, unknown>[]) {
			// OpenAI: { role: "tool", content: "..." }
			if (message.role === "tool" && typeof message.content === "string")
				message.content = shorten(message.content);
			// Anthropic: { role: "user", content: [{ type: "tool_result", content: "..." | [{ type: "text", text }] }] }
			if (!Array.isArray(message.content)) continue;
			for (const block of message.content as Record<string, unknown>[]) {
				if (block.type !== "tool_result") continue;
				if (typeof block.content === "string")
					block.content = shorten(block.content);
				else if (Array.isArray(block.content))
					for (const part of block.content as Record<string, unknown>[])
						if (part.type === "text" && typeof part.text === "string")
							part.text = shorten(part.text);
			}
		}
		return request;
	};
}
