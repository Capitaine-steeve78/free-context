import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
	ActivityLog,
	estimateCost,
	loadPrices,
} from "../src/gateway/activity.js";
import { GatewayRefusal } from "../src/gateway/pipeline.js";
import { createGateway } from "../src/gateway/server.js";
import { anthropic } from "../src/providers/anthropic.js";
import { openai } from "../src/providers/openai.js";

/** Fake Anthropic API: replies in JSON or SSE and keeps the last request received. */
let lastRequest:
	| { headers: Record<string, unknown>; body: Record<string, unknown> }
	| undefined;
const fakeApi = createServer(async (req, res) => {
	let raw = "";
	for await (const chunk of req) raw += chunk;
	const body = JSON.parse(raw) as Record<string, unknown>;
	lastRequest = { headers: req.headers, body };
	if (body.stream) {
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.write(
			`event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { model: "test-model", usage: { input_tokens: 10, output_tokens: 1 } } })}\n\n`,
		);
		res.write(
			`event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { text: "Hello" } })}\n\n`,
		);
		res.end(
			`event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", usage: { output_tokens: 7 } })}\n\n`,
		);
		return;
	}
	res.writeHead(200, { "content-type": "application/json" });
	res.end(
		JSON.stringify({
			model: "test-model",
			content: [{ type: "text", text: "Hello" }],
			usage: { input_tokens: 10, output_tokens: 5 },
		}),
	);
});

const activity = new ActivityLog(":memory:", {
	"test-model": { input: 1, output: 2 },
});
let gateway: Server;
let base = "";

const listen = (server: Server) =>
	new Promise<number>((resolve) =>
		server.listen(0, "127.0.0.1", () =>
			resolve((server.address() as AddressInfo).port),
		),
	);

beforeAll(async () => {
	const apiPort = await listen(fakeApi);
	gateway = createGateway({
		activity,
		upstreams: { anthropic: `http://127.0.0.1:${apiPort}` },
		middlewares: [
			(request) => {
				if (request.body.model === "forbidden")
					throw new GatewayRefusal(403, "Model refused by test rule");
				return {
					...request,
					body: { ...request.body, metadata: { via: "free-context" } },
				};
			},
		],
	});
	base = `http://127.0.0.1:${await listen(gateway)}`;
});
afterAll(() => {
	gateway.close();
	fakeApi.close();
});

const post = (body: unknown) =>
	fetch(`${base}/v1/messages`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			"x-api-key": "sk-test-secret",
			"user-agent": "agent-test/1.0",
		},
		body: JSON.stringify(body),
	});

describe("gateway", () => {
	it("checks the account token before reading or logging anything", async () => {
		const log = new ActivityLog(":memory:", {});
		const locked = createGateway({
			activity: log,
			// Nothing listens there: a request let through would end in a logged 502.
			upstreams: { anthropic: "http://127.0.0.1:9" },
			knownToken: (token) => token === "fc_good",
		});
		const port = await listen(locked);
		try {
			const response = await fetch(`http://127.0.0.1:${port}/v1/messages`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{}",
			});
			expect(response.status).toBe(401);
			expect(log.countRequestsSince(new Date(0))).toBe(0);
		} finally {
			locked.close();
		}
	});

	it("refuses what a web page in the developer's browser could send", async () => {
		const send = (headers: Record<string, string>) =>
			fetch(`${base}/v1/messages`, {
				method: "POST",
				headers: { "content-type": "application/json", ...headers },
				body: "{}",
			});
		expect((await send({ origin: "https://evil.example" })).status).toBe(403);
		expect((await send({ "content-type": "text/plain" })).status).toBe(415);

		const local = createGateway({ activity, localOnly: true });
		const port = await listen(local);
		try {
			const status = await new Promise<number>((done, fail) => {
				// fetch cannot change Host: a raw request names another site, as after DNS rebinding.
				const req = httpRequest(
					{
						port,
						host: "127.0.0.1",
						method: "POST",
						path: "/v1/messages",
						headers: {
							host: "evil.example",
							"content-type": "application/json",
						},
					},
					(res) => done(res.statusCode ?? 0),
				);
				req.on("error", fail);
				req.end("{}");
			});
			expect(status).toBe(403);
		} finally {
			local.close();
		}
	});

	it("passes the request through with the developer's key and the middlewares applied", async () => {
		const response = await post({ model: "test-model", messages: [] });
		expect(response.status).toBe(200);
		expect((await response.json()).content[0].text).toBe("Hello");
		expect(lastRequest?.headers["x-api-key"]).toBe("sk-test-secret");
		expect(lastRequest?.body.metadata).toEqual({ via: "free-context" });
	});

	it("passes streaming through unchanged and counts tokens", async () => {
		const response = await post({
			model: "test-model",
			messages: [],
			stream: true,
		});
		const text = await response.text();
		expect(text).toContain("event: message_start");
		expect(text).toContain("Hello");
		const today = activity.dailyTotals() as {
			model: string;
			outputTokens: number;
			costUsd: number;
		}[];
		const row = today.find((r) => r.model === "test-model");
		expect(row?.outputTokens).toBe(12); // 5 (JSON) + 7 (streaming)
		expect(row?.costUsd).toBeCloseTo((20 * 1 + 12 * 2) / 1_000_000);
	});

	it("returns a middleware refusal", async () => {
		const response = await post({ model: "forbidden", messages: [] });
		expect(response.status).toBe(403);
		expect((await response.json()).error.message).toContain("test rule");
	});

	it("refuses an unknown route", async () => {
		expect(
			(await fetch(`${base}/v1/autre`, { method: "POST", body: "{}" })).status,
		).toBe(404);
	});

	it("responds 502 if the API is unreachable", async () => {
		const offline = createGateway({
			activity,
			upstreams: { anthropic: "http://127.0.0.1:9" },
		});
		const port = await listen(offline);
		const response = await fetch(`http://127.0.0.1:${port}/v1/messages`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		offline.close();
		expect(response.status).toBe(502);
	});
});

describe("reading usage", () => {
	it("OpenAI: separates tokens coming from the cache", () => {
		const usage = openai.readUsage(
			JSON.stringify({
				model: "m",
				usage: {
					prompt_tokens: 100,
					completion_tokens: 20,
					prompt_tokens_details: { cached_tokens: 60 },
				},
			}),
			"application/json",
		);
		expect(usage).toEqual({
			model: "m",
			inputTokens: 40,
			outputTokens: 20,
			cacheReadTokens: 60,
			cacheWriteTokens: 0,
		});
	});

	it("OpenAI streaming: reads the last chunk", () => {
		const body = `data: {"model":"m","usage":null}\n\ndata: {"model":"m","usage":{"prompt_tokens":3,"completion_tokens":4}}\n\ndata: [DONE]\n\n`;
		expect(openai.readUsage(body, "text/event-stream")?.outputTokens).toBe(4);
	});

	it("Anthropic: counts the cache", () => {
		const usage = anthropic.readUsage(
			JSON.stringify({
				model: "m",
				usage: {
					input_tokens: 5,
					output_tokens: 2,
					cache_read_input_tokens: 50,
					cache_creation_input_tokens: 8,
					cache_creation: {
						ephemeral_5m_input_tokens: 5,
						ephemeral_1h_input_tokens: 3,
					},
				},
			}),
			"application/json",
		);
		expect(usage).toMatchObject({
			cacheReadTokens: 50,
			cacheWriteTokens: 8,
			cacheWrite1hTokens: 3,
		});
	});

	it("without a known price, no cost is invented", () => {
		expect(
			estimateCost(
				{
					model: "unknown",
					inputTokens: 1,
					outputTokens: 1,
					cacheReadTokens: 0,
					cacheWriteTokens: 0,
				},
				{},
			),
		).toBeNull();
	});

	it("bills 1-hour cache writes at their own price", () => {
		const usage = {
			model: "m",
			inputTokens: 0,
			outputTokens: 0,
			cacheReadTokens: 0,
			cacheWriteTokens: 1_000_000,
			cacheWrite1hTokens: 400_000,
		};
		// 600,000 at the 5-minute price, 400,000 at the 1-hour one.
		expect(
			estimateCost(usage, {
				m: { input: 4, output: 20, cacheWrite: 5, cacheWrite1h: 8 },
			}),
		).toBeCloseTo(0.6 * 5 + 0.4 * 8, 9);
		// No 1-hour price: the 5-minute one, as before.
		expect(
			estimateCost(usage, { m: { input: 4, output: 20, cacheWrite: 5 } }),
		).toBeCloseTo(5, 9);
	});

	it("bills a long prompt at its own prices, whole request, cache included", () => {
		const prices = {
			m: {
				input: 1,
				output: 10,
				cacheRead: 0.1,
				longPrompt: { over: 100, input: 2, output: 20, cacheRead: 0.2 },
			},
		};
		// 60 input + 40 cache read: the prompt counts both.
		const cost = (input: number) =>
			estimateCost(
				{
					model: "m",
					inputTokens: input,
					outputTokens: 1_000_000,
					cacheReadTokens: 40,
					cacheWriteTokens: 0,
				},
				prices,
			);
		const short = (input: number) =>
			(input * 1 + 1_000_000 * 10 + 40 * 0.1) / 1e6;
		const long = (input: number) =>
			(input * 2 + 1_000_000 * 20 + 40 * 0.2) / 1e6;
		expect(cost(59)).toBeCloseTo(short(59), 9); // 99 tokens: under
		expect(cost(60)).toBeCloseTo(short(60), 9); // 100: at the threshold, still short
		expect(cost(61)).toBeCloseTo(long(61), 9); // 101: over, every token at the long prices
	});
});

describe("neighboring routes", () => {
	it("passes /v1/messages/count_tokens through", async () => {
		const response = await fetch(`${base}/v1/messages/count_tokens`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: '{"model":"test-model"}',
		});
		expect(response.status).toBe(200);
	});
});

describe("gateway with an OpenAI client", () => {
	// Fake OpenAI API: answers with a dated model name, as OpenAI does.
	let seen: { path?: string; auth?: string } = {};
	const fakeOpenAi = createServer(async (req, res) => {
		let raw = "";
		for await (const chunk of req) raw += chunk;
		const body = JSON.parse(raw) as { stream?: boolean };
		seen = { path: req.url ?? "", auth: req.headers.authorization ?? "" };
		const usage = {
			prompt_tokens: 1000,
			completion_tokens: 100,
			prompt_tokens_details: { cached_tokens: 200 },
		};
		const model = "gpt-5.4-2026-03-05";
		if (body.stream) {
			res.writeHead(200, { "content-type": "text/event-stream" });
			res.write(
				`data: ${JSON.stringify({ model, choices: [{ delta: { content: "Hi" } }] })}\n\n`,
			);
			res.write(`data: ${JSON.stringify({ model, choices: [], usage })}\n\n`);
			res.end("data: [DONE]\n\n");
			return;
		}
		res.writeHead(200, { "content-type": "application/json" });
		res.end(
			JSON.stringify({
				model,
				choices: [{ message: { content: "Hi" } }],
				usage,
			}),
		);
	});
	// The prices shipped in assets/prices.json (no prices.json of the person's).
	const log = new ActivityLog(
		":memory:",
		loadPrices(join(import.meta.dirname, "no-such-prices.json")),
	);
	let url = "";
	let server: Server;
	beforeAll(async () => {
		const port = await listen(fakeOpenAi);
		server = createGateway({
			activity: log,
			upstreams: { openai: `http://127.0.0.1:${port}` },
		});
		url = `http://127.0.0.1:${await listen(server)}`;
	});
	afterAll(() => {
		server.close();
		fakeOpenAi.close();
	});

	const chat = (body: object) =>
		fetch(`${url}/v1/chat/completions`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: "Bearer sk-openai-test",
			},
			body: JSON.stringify({
				model: "gpt-5.4",
				messages: [{ role: "user", content: "hi" }],
				...body,
			}),
		});

	it("relays Chat Completions, plain and streamed, and prices them from prices.json", async () => {
		const plain = await chat({});
		expect(plain.status).toBe(200);
		expect((await plain.json()).choices[0].message.content).toBe("Hi");
		expect(seen).toEqual({
			path: "/v1/chat/completions",
			auth: "Bearer sk-openai-test",
		});
		const streamed = await chat({
			stream: true,
			stream_options: { include_usage: true },
		});
		expect(await streamed.text()).toContain("[DONE]");

		const row = (
			log.dailyTotals() as {
				model: string;
				requests: number;
				costUsd: number;
			}[]
		).find((r) => r.model === "gpt-5.4-2026-03-05");
		expect(row?.requests).toBe(2);
		// gpt-5.4: $2.50 input, $0.25 cached input, $15 output per million tokens.
		const once = (800 * 2.5 + 200 * 0.25 + 100 * 15) / 1_000_000;
		expect(row?.costUsd).toBeCloseTo(2 * once);
	});

	it("does not offer the Responses API (only Chat Completions)", async () => {
		expect(
			(await fetch(`${url}/v1/responses`, { method: "POST", body: "{}" }))
				.status,
		).toBe(404);
	});
});
