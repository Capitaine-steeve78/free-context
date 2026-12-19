import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ActivityLog, estimateCost } from "../src/gateway/activity.js";
import { GatewayRefusal } from "../src/gateway/pipeline.js";
import { createGateway } from "../src/gateway/server.js";
import { anthropic } from "../src/providers/anthropic.js";
import { openai } from "../src/providers/openai.js";

/** Fausse API Anthropic : répond en JSON ou en SSE et garde la dernière requête reçue. */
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
			`event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { model: "modele-test", usage: { input_tokens: 10, output_tokens: 1 } } })}\n\n`,
		);
		res.write(
			`event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", delta: { text: "Bonjour" } })}\n\n`,
		);
		res.end(
			`event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", usage: { output_tokens: 7 } })}\n\n`,
		);
		return;
	}
	res.writeHead(200, { "content-type": "application/json" });
	res.end(
		JSON.stringify({
			model: "modele-test",
			content: [{ type: "text", text: "Bonjour" }],
			usage: { input_tokens: 10, output_tokens: 5 },
		}),
	);
});

const activity = new ActivityLog(":memory:", {
	"modele-test": { input: 1, output: 2 },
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
				if (request.body.model === "interdit")
					throw new GatewayRefusal(403, "Modèle refusé par la règle de test");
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
			"x-api-key": "sk-secret-de-test",
			"user-agent": "agent-test/1.0",
		},
		body: JSON.stringify(body),
	});

describe("gateway", () => {
	it("transmet la requête avec la clé du développeur et les middlewares appliqués", async () => {
		const response = await post({ model: "modele-test", messages: [] });
		expect(response.status).toBe(200);
		expect((await response.json()).content[0].text).toBe("Bonjour");
		expect(lastRequest?.headers["x-api-key"]).toBe("sk-secret-de-test");
		expect(lastRequest?.body.metadata).toEqual({ via: "free-context" });
	});

	it("transmet le streaming tel quel et compte les tokens", async () => {
		const response = await post({
			model: "modele-test",
			messages: [],
			stream: true,
		});
		const text = await response.text();
		expect(text).toContain("event: message_start");
		expect(text).toContain("Bonjour");
		const today = activity.dailyTotals() as {
			model: string;
			outputTokens: number;
			costUsd: number;
		}[];
		const row = today.find((r) => r.model === "modele-test");
		expect(row?.outputTokens).toBe(12); // 5 (JSON) + 7 (streaming)
		expect(row?.costUsd).toBeCloseTo((20 * 1 + 12 * 2) / 1_000_000);
	});

	it("renvoie le refus d'un middleware", async () => {
		const response = await post({ model: "interdit", messages: [] });
		expect(response.status).toBe(403);
		expect((await response.json()).error.message).toContain("règle de test");
	});

	it("refuse une route inconnue", async () => {
		expect(
			(await fetch(`${base}/v1/autre`, { method: "POST", body: "{}" })).status,
		).toBe(404);
	});

	it("répond 502 si l'API est injoignable", async () => {
		const offline = createGateway({
			activity,
			upstreams: { anthropic: "http://127.0.0.1:9" },
		});
		const port = await listen(offline);
		const response = await fetch(`http://127.0.0.1:${port}/v1/messages`, {
			method: "POST",
			body: "{}",
		});
		offline.close();
		expect(response.status).toBe(502);
	});
});

describe("lecture de la consommation", () => {
	it("OpenAI : sépare les tokens venus du cache", () => {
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

	it("OpenAI streaming : lit le dernier morceau", () => {
		const body = `data: {"model":"m","usage":null}\n\ndata: {"model":"m","usage":{"prompt_tokens":3,"completion_tokens":4}}\n\ndata: [DONE]\n\n`;
		expect(openai.readUsage(body, "text/event-stream")?.outputTokens).toBe(4);
	});

	it("Anthropic : compte le cache", () => {
		const usage = anthropic.readUsage(
			JSON.stringify({
				model: "m",
				usage: {
					input_tokens: 5,
					output_tokens: 2,
					cache_read_input_tokens: 50,
					cache_creation_input_tokens: 8,
				},
			}),
			"application/json",
		);
		expect(usage).toMatchObject({ cacheReadTokens: 50, cacheWriteTokens: 8 });
	});

	it("sans prix connu, pas de coût inventé", () => {
		expect(
			estimateCost(
				{
					model: "inconnu",
					inputTokens: 1,
					outputTokens: 1,
					cacheReadTokens: 0,
					cacheWriteTokens: 0,
				},
				{},
			),
		).toBeNull();
	});
});

describe("routes voisines", () => {
	it("transmet /v1/messages/count_tokens", async () => {
		const response = await fetch(`${base}/v1/messages/count_tokens`, {
			method: "POST",
			body: '{"model":"modele-test"}',
		});
		expect(response.status).toBe(200);
	});
});
