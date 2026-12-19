// API Chat Completions d'OpenAI (POST /v1/chat/completions), aussi parlée par beaucoup
// de serveurs compatibles (Ollama, LM Studio, vLLM…).
import { type ProviderCodec, parseSseData, type Usage } from "./types.js";

interface OpenAiChunk {
	model?: string;
	usage?: {
		prompt_tokens?: number;
		completion_tokens?: number;
		prompt_tokens_details?: { cached_tokens?: number };
	} | null;
}

function fromOpenAi(chunk: OpenAiChunk): Usage | undefined {
	if (!chunk.usage) return undefined;
	const cached = chunk.usage.prompt_tokens_details?.cached_tokens ?? 0;
	return {
		...(chunk.model === undefined ? {} : { model: chunk.model }),
		// Chez OpenAI, prompt_tokens inclut les tokens venus du cache : on les sépare.
		inputTokens: (chunk.usage.prompt_tokens ?? 0) - cached,
		outputTokens: chunk.usage.completion_tokens ?? 0,
		cacheReadTokens: cached,
		cacheWriteTokens: 0,
	};
}

function readUsage(body: string, contentType: string): Usage | undefined {
	if (!contentType.includes("text/event-stream"))
		return fromOpenAi(JSON.parse(body) as OpenAiChunk);
	// En streaming, la consommation n'arrive que dans le dernier morceau, et seulement si
	// le client a demandé stream_options.include_usage.
	const chunks = parseSseData(body) as OpenAiChunk[];
	for (const chunk of chunks.reverse()) {
		const usage = fromOpenAi(chunk);
		if (usage) return usage;
	}
	return undefined;
}

export const openai: ProviderCodec = {
	id: "openai",
	path: "/v1/chat/completions",
	defaultUpstream: "https://api.openai.com",
	readUsage,
};
