// Anthropic Messages API (POST /v1/messages).
import { type ProviderCodec, parseSseData, type Usage } from "./types.js";

interface AnthropicUsage {
	input_tokens?: number;
	output_tokens?: number;
	cache_read_input_tokens?: number;
	cache_creation_input_tokens?: number;
	/** The same cache writes, by how long they are kept. */
	cache_creation?: { ephemeral_1h_input_tokens?: number };
}

function fromAnthropic(
	usage: AnthropicUsage,
	model: string | undefined,
): Usage {
	return {
		...(model === undefined ? {} : { model }),
		inputTokens: usage.input_tokens ?? 0,
		outputTokens: usage.output_tokens ?? 0,
		cacheReadTokens: usage.cache_read_input_tokens ?? 0,
		cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
		cacheWrite1hTokens: usage.cache_creation?.ephemeral_1h_input_tokens ?? 0,
	};
}

function readUsage(body: string, contentType: string): Usage | undefined {
	if (!contentType.includes("text/event-stream")) {
		const message = JSON.parse(body) as {
			model?: string;
			usage?: AnthropicUsage;
		};
		return message.usage
			? fromAnthropic(message.usage, message.model)
			: undefined;
	}

	// In streaming: "message_start" gives the model and the input tokens,
	// then each "message_delta" gives the cumulative total of output tokens.
	let usage: Usage | undefined;
	for (const event of parseSseData(body) as {
		type?: string;
		message?: { model?: string; usage?: AnthropicUsage };
		usage?: AnthropicUsage;
	}[]) {
		if (event.type === "message_start" && event.message?.usage) {
			usage = fromAnthropic(event.message.usage, event.message.model);
		}
		if (event.type === "message_delta" && event.usage && usage) {
			usage.outputTokens = event.usage.output_tokens ?? usage.outputTokens;
		}
	}
	return usage;
}

export const anthropic: ProviderCodec = {
	id: "anthropic",
	path: "/v1/messages",
	defaultUpstream: "https://api.anthropic.com",
	readUsage,
};
