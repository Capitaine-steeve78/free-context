import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";
import type { Embedder } from "../core/store.js";

/** Default local Ollama address. */
export const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";
/** A small, widely available embedding model. */
export const DEFAULT_EMBEDDING_MODEL = "nomic-embed-text";
/** One embedding request must not hang the search forever. */
const TIMEOUT_MS = 60_000;

/**
 * Embedder backed by a local Ollama server (POST /api/embed, public Ollama API).
 * Nothing leaves the machine unless the user points FREE_CONTEXT_OLLAMA_URL elsewhere.
 */
export function ollamaEmbedder(
	url = DEFAULT_OLLAMA_URL,
	model = DEFAULT_EMBEDDING_MODEL,
): Embedder {
	return {
		model,
		async embed(texts) {
			if (texts.length === 0) return [];
			const response = await fetch(new URL("/api/embed", url), {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ model, input: texts }),
				signal: AbortSignal.timeout(TIMEOUT_MS),
			});
			if (!response.ok)
				throw new Error(
					`Ollama answered ${response.status}: ${(await response.text()).slice(0, 200)}`,
				);
			const { embeddings } = (await response.json()) as {
				embeddings?: number[][];
			};
			if (!Array.isArray(embeddings))
				throw new Error("Ollama's answer has no 'embeddings' field.");
			return embeddings.map((e) => Float32Array.from(e));
		},
	};
}

/** embeddings.json in the data folder (editable from the dashboard). */
export const embeddingsFileSchema = z.object({
	provider: z.enum(["off", "ollama"]).default("off"),
	url: z.string().url().optional(),
	model: z.string().min(1).optional(),
});

/**
 * Reads the semantic search settings: environment variables first, then `file` (embeddings.json).
 * Off unless one of them says "ollama", because it needs Ollama and a downloaded model.
 */
export function embedderFromEnv(
	env: NodeJS.ProcessEnv = process.env,
	file?: string,
): Embedder | undefined {
	const saved =
		file && existsSync(file)
			? embeddingsFileSchema.parse(JSON.parse(readFileSync(file, "utf8")))
			: undefined;
	const kind = (env.FREE_CONTEXT_EMBEDDINGS || saved?.provider || "off")
		.trim()
		.toLowerCase();
	if (kind === "off") return undefined;
	if (kind !== "ollama")
		throw new Error(
			`FREE_CONTEXT_EMBEDDINGS="${kind}" is not supported (use "ollama" or "off").`,
		);
	return ollamaEmbedder(
		env.FREE_CONTEXT_OLLAMA_URL || saved?.url || DEFAULT_OLLAMA_URL,
		env.FREE_CONTEXT_EMBEDDING_MODEL || saved?.model || DEFAULT_EMBEDDING_MODEL,
	);
}
