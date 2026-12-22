import { existsSync, mkdtempSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Stats } from "../src/core/stats.js";
import { type Embedder, Store } from "../src/core/store.js";
import { chooseEmbeddings } from "../src/embeddings/choice.js";
import { localEmbedder } from "../src/embeddings/local.js";
import { embedderFromEnv, ollamaEmbedder } from "../src/embeddings/ollama.js";
import { createServer } from "../src/server.js";
import { call, connect } from "./helpers.js";

/** Fake model: one dimension per concept, synonyms share a dimension. */
const CONCEPTS = [
	["car", "automobile", "vehicle"],
	["soup", "recipe", "cooking"],
	["error", "failure", "crash"],
];
function fakeEmbedder(model = "fake"): Embedder & { calls: number } {
	return {
		model,
		calls: 0,
		async embed(texts) {
			this.calls += texts.length;
			return texts.map((text) => {
				const words = text.toLowerCase().split(/\W+/);
				return Float32Array.from(CONCEPTS, (synonyms) =>
					words.some((w) => synonyms.includes(w)) ? 1 : 0.01,
				);
			});
		},
	};
}

const DOC =
	"# Garage\nThe automobile needs fuel every week.\n\n# Kitchen\nA soup is easy to make.";

describe("semantic search in the store", () => {
	it("finds a passage by meaning when no word matches", async () => {
		const store = new Store(":memory:");
		store.index("doc", DOC);
		expect(store.search("car")).toEqual([]); // full-text alone finds nothing
		const embedder = fakeEmbedder();
		expect(await store.embedPending(embedder)).toEqual({ embedded: 2 });
		const [vector] = await embedder.embed(["car"]);
		const results = store.search("car", 1, {
			model: "fake",
			vector: vector as Float32Array,
		});
		expect(results[0]?.title).toBe("Garage");
	});

	it("keeps the best match by meaning even when many passages share the query's words", async () => {
		const store = new Store(":memory:");
		// Many passages with the query's words but another meaning, and one with the meaning only.
		for (let i = 0; i < 10; i++)
			store.index(`log-${i}`, `# Log ${i}\nwhy did the build fail, why ${i}`);
		store.index("garage", "# Garage\nThe automobile needs fuel every week.");
		const embedder = fakeEmbedder();
		await store.embedPending(embedder);
		const [vector] = await embedder.embed(["why is my car slow"]);
		const results = store.search("why is my car slow", 3, {
			model: "fake",
			vector: vector as Float32Array,
		});
		expect(results.map((r) => r.source)).toContain("garage");
	});

	it("only embeds new chunks, and everything again after a model change", async () => {
		const store = new Store(":memory:");
		store.index("doc", DOC);
		const first = fakeEmbedder("a");
		await store.embedPending(first);
		expect(await store.embedPending(first)).toEqual({ embedded: 0 });
		expect(await store.embedPending(fakeEmbedder("b"))).toEqual({
			embedded: 2,
		});
	});

	it("drops vectors with the source", async () => {
		const store = new Store(":memory:");
		store.index("doc", DOC);
		await store.embedPending(fakeEmbedder());
		store.index("doc", "# Other\nnothing related");
		expect(await store.embedPending(fakeEmbedder())).toEqual({ embedded: 1 });
	});
});

describe("vectors of command outputs", () => {
	it("are computed for the first and last passages only", async () => {
		const store = new Store(":memory:");
		const parts = (name: string) =>
			Array.from({ length: 60 }, (_, i) => `# ${name} ${i}\nline ${i}`).join(
				"\n\n",
			);
		store.index("exec-1", parts("Out"), { meaningPassages: 10 });
		store.index("doc", parts("Doc"));
		const embedded: string[] = [];
		const embedder = fakeEmbedder();
		const spy: Embedder = {
			model: "fake",
			embed: (texts) => {
				embedded.push(...texts.map((t) => t.split("\n")[0] as string));
				return embedder.embed(texts);
			},
		};
		expect(store.pendingVectors("fake")).toBe(70);
		expect(await store.embedPending(spy)).toEqual({ embedded: 70 });
		const out = embedded.filter((t) => t.startsWith("Out"));
		expect(out).toEqual([
			...[0, 1, 2, 3, 4].map((i) => `Out ${i}`),
			...[55, 56, 57, 58, 59].map((i) => `Out ${i}`),
		]);
		expect(store.pendingVectors("fake")).toBe(0);
	});
});

describe("ctx_search with an embedder", () => {
	const deps = () => ({
		stats: new Stats(),
		store: new Store(":memory:"),
		dataDir: tmpdir(),
	});

	it("uses meaning", async () => {
		const client = await connect(
			createServer({ ...deps(), embedder: fakeEmbedder() }),
		);
		await call(client, "ctx_index", { source: "doc", content: DOC });
		const found = await call(client, "ctx_search", { query: "car", limit: 1 });
		expect(found.text).toContain("Garage");
	});

	it("falls back to full-text when the embedder fails", async () => {
		const broken: Embedder = {
			model: "broken",
			embed: () => Promise.reject(new Error("connection refused")),
		};
		const client = await connect(createServer({ ...deps(), embedder: broken }));
		await call(client, "ctx_index", { source: "doc", content: DOC });
		const found = await call(client, "ctx_search", { query: "automobile" });
		expect(found.isError).toBe(false);
		expect(found.text).toContain("Garage");
		expect(found.text).toContain("Semantic search unavailable");
	});

	it("does not wait for many passages still without a vector", async () => {
		// Passages take 1 s each, queries are instant: waiting for 20 passages would take 20 s.
		const slow: Embedder = {
			model: "slow",
			embed: (texts, kind) =>
				kind === "query"
					? fakeEmbedder().embed(texts)
					: new Promise((done) =>
							setTimeout(() => done(fakeEmbedder().embed(texts)), 1000),
						),
		};
		const client = await connect(createServer({ ...deps(), embedder: slow }));
		const sections = Array.from(
			{ length: 20 },
			(_, i) => `# Part ${i}
The automobile number ${i}.`,
		).join("\n\n");
		await call(client, "ctx_index", { source: "doc", content: sections });
		const started = Date.now();
		const found = await call(client, "ctx_search", { query: "automobile" });
		expect(Date.now() - started).toBeLessThan(1000);
		expect(found.text).toContain("still being read for their meaning");
	});
});

describe("Ollama embedder", () => {
	it("speaks the /api/embed format", async () => {
		let received: unknown;
		const server = createHttpServer((req, res) => {
			let body = "";
			req.on("data", (c) => {
				body += c;
			});
			req.on("end", () => {
				received = { path: req.url, ...JSON.parse(body) };
				res.setHeader("content-type", "application/json");
				res.end(
					JSON.stringify({
						model: "m",
						embeddings: [
							[1, 2],
							[3, 4],
						],
					}),
				);
			});
		});
		await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
		const { port } = server.address() as AddressInfo;
		try {
			const vectors = await ollamaEmbedder(
				`http://127.0.0.1:${port}`,
				"m",
			).embed(["a", "b"]);
			expect(received).toEqual({
				path: "/api/embed",
				model: "m",
				input: ["a", "b"],
			});
			expect(vectors.map((v) => [...v])).toEqual([
				[1, 2],
				[3, 4],
			]);
		} finally {
			server.close();
		}
	});

	it("saves the model chosen at install, and keeps it on a reinstall", async () => {
		const dir = mkdtempSync(join(tmpdir(), "fc-emb-"));
		// No terminal here: nothing asked, nothing saved, the default applies.
		await chooseEmbeddings(dir, undefined, true);
		expect(embedderFromEnv({}, dir)?.model).toBe(
			"multilingual-e5-small-latin:512",
		);
		await chooseEmbeddings(dir, "all-languages");
		expect(embedderFromEnv({}, dir)?.model).toBe("multilingual-e5-small:512");
		await chooseEmbeddings(dir, "light");
		await chooseEmbeddings(dir, undefined, true);
		expect(embedderFromEnv({}, dir)?.model).toBe("all-MiniLM-L6-v2:512");
		await chooseEmbeddings(dir, "off");
		expect(embedderFromEnv({}, dir)).toBeUndefined();
	});

	it("uses the built-in model by default, Ollama or nothing when asked", () => {
		expect(
			embedderFromEnv({}, mkdtempSync(join(tmpdir(), "fc-emb-")))?.model,
		).toBe("multilingual-e5-small-latin:512");
		expect(
			embedderFromEnv(
				{ FREE_CONTEXT_EMBEDDING_MODEL: "all-MiniLM-L6-v2" },
				mkdtempSync(join(tmpdir(), "fc-emb-")),
			)?.model,
		).toBe("all-MiniLM-L6-v2:512");
		// No data folder: nowhere to keep the model.
		expect(embedderFromEnv({})).toBeUndefined();
		expect(embedderFromEnv({ FREE_CONTEXT_EMBEDDINGS: "off" })).toBeUndefined();
		expect(
			embedderFromEnv({
				FREE_CONTEXT_EMBEDDINGS: "ollama",
				FREE_CONTEXT_EMBEDDING_MODEL: "bge-m3",
			})?.model,
		).toBe("bge-m3");
		expect(() =>
			embedderFromEnv({ FREE_CONTEXT_EMBEDDINGS: "magic" }),
		).toThrow();
	});
});

// Downloads the light model (about 23 MB) once per machine, into the system's temporary folder.
const testModels = join(tmpdir(), "free-context-test-models");
describe("built-in model", () => {
	it("finds texts that mean the same thing with other words", async () => {
		const embedder = localEmbedder(testModels, "all-MiniLM-L6-v2");
		const [timeout, connection, jam] = (await embedder.embed([
			"The network request timed out",
			"Connection error when calling the server",
			"I like strawberry jam",
		])) as [Float32Array, Float32Array, Float32Array];
		const cosine = (a: Float32Array, b: Float32Array) =>
			a.reduce((sum, x, i) => sum + x * (b[i] as number), 0);
		expect(timeout.length).toBe(384);
		expect(cosine(timeout, connection)).toBeGreaterThan(0.4);
		expect(cosine(timeout, jam)).toBeLessThan(0.2);
	}, 300_000);

	// The multilingual model is 135 MB: only tested where it is already downloaded.
	it.skipIf(!existsSync(join(testModels, "multilingual-e5-small")))(
		"matches a French question with an English passage",
		async () => {
			const embedder = localEmbedder(testModels, "multilingual-e5-small");
			const [question] = (await embedder.embed(
				["comment les clients sont-ils remboursés ?"],
				"query",
			)) as [Float32Array];
			const [refunds, deploy] = (await embedder.embed([
				"Refunds are paid back to the customer's card within five days.",
				"The deploy script copies the build to the production machine.",
			])) as [Float32Array, Float32Array];
			const cosine = (a: Float32Array, b: Float32Array) =>
				a.reduce((sum, x, i) => sum + x * (b[i] as number), 0);
			expect(cosine(question, refunds)).toBeGreaterThan(
				cosine(question, deploy) + 0.05,
			);
		},
		300_000,
	);
});

describe("cores for the built-in model", () => {
	it("is 1, or 2 on a machine with room for it, unless the person chose", async () => {
		const { autoModelCores, modelCores, RESOURCES_FILE } = await import(
			"../src/core/resources.js"
		);
		expect(autoModelCores(2, 8e9)).toBe(1);
		expect(autoModelCores(8, 1e9)).toBe(1);
		expect(autoModelCores(4, 2e9)).toBe(2);
		const { mkdtempSync, writeFileSync } = await import("node:fs");
		const { tmpdir } = await import("node:os");
		const { join } = await import("node:path");
		const dir = mkdtempSync(join(tmpdir(), "fc-cores-"));
		writeFileSync(join(dir, RESOURCES_FILE), '{ "modelCores": 1 }');
		expect(modelCores(dir)).toBe(1);
	});

	it("computes as many passages at once as it has cores", async () => {
		const { Store } = await import("../src/core/store.js");
		let running = 0;
		let most = 0;
		const embedder = {
			model: "slow",
			parallel: 2,
			async embed(texts: string[]) {
				most = Math.max(most, ++running);
				await new Promise((done) => setTimeout(done, 20));
				running--;
				return texts.map(() => Float32Array.from([1, 0]));
			},
		};
		const store = new Store(":memory:");
		store.index("doc", "# A\none\n\n# B\ntwo\n\n# C\nthree\n\n# D\nfour");
		await store.embedPending(embedder, 1);
		expect(most).toBe(2);
	});
});
