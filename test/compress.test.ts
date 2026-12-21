import { describe, expect, it } from "vitest";
import { Store } from "../src/core/store.js";
import {
	compressionMiddleware,
	shortenOutput,
} from "../src/gateway/compress.js";

const big = `${"start of the build\n".repeat(200)}ERROR: missing semicolon in parser.ts:42\n${"noise line\n".repeat(3000)}done, 1 error`;

describe("tool result compression", () => {
	it("keeps the start and the end, indexes the whole text", () => {
		const store = new Store(":memory:");
		const short = shortenOutput(big, 2000, store);
		expect(Buffer.byteLength(short)).toBeLessThan(2400);
		expect(short.startsWith("start of the build")).toBe(true);
		expect(short.endsWith("done, 1 error")).toBe(true);
		const source = /source "([^"]+)"/.exec(short)?.[1] ?? "";
		// The line cut from the middle is still found.
		expect(store.search("missing semicolon parser")[0]?.source).toBe(source);
		// Same text, same result: the API's prompt cache keeps working.
		expect(shortenOutput(big, 2000, store)).toBe(short);
		expect(shortenOutput("small", 2000, store)).toBe("small");
	});

	it("shortens Anthropic and OpenAI tool results, nothing else", async () => {
		const middleware = compressionMiddleware(2000);
		const anthropic = {
			provider: "anthropic",
			headers: {},
			body: {
				messages: [
					{ role: "user", content: big },
					{
						role: "user",
						content: [
							{ type: "tool_result", tool_use_id: "a", content: big },
							{
								type: "tool_result",
								tool_use_id: "b",
								content: [
									{ type: "text", text: big },
									{ type: "image", source: {} },
								],
							},
						],
					},
				],
			},
		};
		const out = (await middleware(anthropic)).body.messages as {
			content: unknown;
		}[];
		expect(out[0]?.content).toBe(big); // what the user typed is never touched
		const [first, second] = (out[1] as { content: unknown }).content as [
			{ content: string },
			{ content: { text: string }[] },
		];
		expect(first.content.length).toBeLessThan(2400);
		expect(second.content[0]?.text.length).toBeLessThan(2400);

		const openai = {
			provider: "openai",
			headers: {},
			body: { messages: [{ role: "tool", content: big }] },
		};
		const tool = (
			(await middleware(openai)).body.messages as { content: string }[]
		)[0];
		expect(tool?.content).toContain(
			"bytes removed by the Free-Context gateway",
		);
	});
});
