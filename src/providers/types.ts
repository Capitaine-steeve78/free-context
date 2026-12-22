/** Token usage of a request, in a format common to all providers. */
export interface Usage {
	model?: string;
	inputTokens: number;
	outputTokens: number;
	/** Tokens read from the prompt cache (cheaper). */
	cacheReadTokens: number;
	/** Tokens written to the prompt cache. */
	cacheWriteTokens: number;
	/** Of cacheWriteTokens, those written to the 1-hour cache (dearer), when the API says so. */
	cacheWrite1hTokens?: number;
}

/**
 * Everything the gateway needs to know about a model API. The gateway itself knows no format:
 * adding a provider = writing a codec.
 */
export interface ProviderCodec {
	id: string;
	/** HTTP path served by the gateway for this provider (same as the original API's), with its sub-paths. */
	path: string;
	/** Address of the original API, changeable through an environment variable. */
	defaultUpstream: string;
	/** Reads the usage from the complete body of a response (JSON or SSE stream). */
	readUsage(body: string, contentType: string): Usage | undefined;
}

/** Splits a Server-Sent Events stream and returns the JSON of each "data:" line. */
export function parseSseData(body: string): unknown[] {
	const events: unknown[] = [];
	for (const line of body.split(/\r?\n/)) {
		if (!line.startsWith("data:")) continue;
		const data = line.slice(5).trim();
		if (data === "" || data === "[DONE]") continue;
		try {
			events.push(JSON.parse(data));
		} catch {
			// incomplete or non-JSON line: ignored, it is not used for counting
		}
	}
	return events;
}
