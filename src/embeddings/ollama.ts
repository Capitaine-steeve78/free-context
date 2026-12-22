import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { modelCores } from "../core/resources.js";
import type { Embedder } from "../core/store.js";
import { workerEmbedder } from "./worker.js";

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
	/** local: the model built into Free-Context. ollama: a local Ollama server. */
	provider: z.enum(["local", "ollama", "off"]).default("local"),
	url: z.string().url().optional(),
	model: z.string().min(1).optional(),
	/**
	 * The default model comes ready from the Free-Context CDN. When the CDN does not have it, may
	 * it be made on this machine (135 MB downloaded from Hugging Face, about a minute)? Asked once.
	 */
	makeHere: z.boolean().optional(),
});

/** embeddings.json, or undefined when nothing was chosen yet. Throws when it is not valid. */
export function readEmbeddingsFile(
	dataDir: string,
): z.infer<typeof embeddingsFileSchema> | undefined {
	const file = join(dataDir, "embeddings.json");
	return existsSync(file)
		? embeddingsFileSchema.parse(JSON.parse(readFileSync(file, "utf8")))
		: undefined;
}

/**
 * Reads the semantic search settings: environment variables first, then embeddings.json in
 * `dataDir`. By default the built-in model, kept in `dataDir`/models; without a data folder there
 * is nowhere to keep it, so semantic search is off.
 */
export function embedderFromEnv(
	env: NodeJS.ProcessEnv = process.env,
	dataDir?: string,
): Embedder | undefined {
	const saved = dataDir ? readEmbeddingsFile(dataDir) : undefined;
	const kind = (
		env.FREE_CONTEXT_EMBEDDINGS ||
		saved?.provider ||
		(dataDir ? "local" : "off")
	)
		.trim()
		.toLowerCase();
	if (kind === "off") return undefined;
	if (kind === "local" && dataDir)
		return workerEmbedder(
			join(dataDir, "models"),
			env.FREE_CONTEXT_EMBEDDING_MODEL || saved?.model,
			saved?.makeHere === true,
			modelCores(dataDir),
		);
	if (kind !== "ollama")
		throw new Error(
			`FREE_CONTEXT_EMBEDDINGS="${kind}" is not supported (use "local", "ollama" or "off").`,
		);
	return ollamaEmbedder(
		env.FREE_CONTEXT_OLLAMA_URL || saved?.url || DEFAULT_OLLAMA_URL,
		env.FREE_CONTEXT_EMBEDDING_MODEL || saved?.model || DEFAULT_EMBEDDING_MODEL,
	);
}
