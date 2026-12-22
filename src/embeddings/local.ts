// Built-in semantic search: a small embedding model run inside Free-Context itself, with no
// other program. The model, in ONNX form, is run by ONNX Runtime compiled to WebAssembly
// (onnxruntime-web, MIT), so it works the same in Node, in the standalone binary and on every
// system. Its files are downloaded once, on first use, from a fixed revision on Hugging Face,
// checked against known hashes, and kept in the data folder.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Tokenizer } from "@huggingface/tokenizers";
// The "wasm" build has its JavaScript glue built in, so nothing is loaded from disk at run time
// (needed inside the binary).
import * as ort from "onnxruntime-web/wasm";
import { isStandalone, readAsset } from "../assets.js";
import type { Embedder } from "../core/store.js";

interface LocalModel {
	/** Hugging Face address, at a fixed revision: what is downloaded never changes under our feet. */
	url: string;
	/** File → its SHA-256, checked after download. The one ending in .onnx is the model. */
	files: Record<string, string>;
	/** Text put before a search query and before an indexed passage, as the model was trained. */
	prefix: { query: string; passage: string };
}

/** The models Free-Context can run itself. */
export const LOCAL_MODELS: Record<string, LocalModel> = {
	// The model below with only its vocabulary in Latin script (French, English, code, Spanish,
	// German...): about 68 MB and 300 MB less memory, and the same vectors for those texts. Other
	// scripts (Russian, Chinese, Arabic...) become unknown words. Built by scripts/latin-model.mjs,
	// published with its MIT notice on the v0.5.2-dev001 release of this repository.
	"multilingual-e5-small-latin": {
		url: "https://github.com/Capitaine-steeve78/free-context/releases/download/v0.5.2-dev001/",
		files: {
			"tokenizer.json":
				"368ff980951ad84ee782f5ec8908f1bccf299b287bc1415602ede3db92b0f6ec",
			"tokenizer_config.json":
				"a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b",
			"model_quantized.onnx":
				"3edcac7fa51532ef6837b74c3754baf97ec5d383891807f349eafacd2d73fb40",
		},
		prefix: { query: "query: ", passage: "passage: " },
	},
	// About 135 MB, about a hundred languages (MIT, by intfloat).
	"multilingual-e5-small": {
		url: "https://huggingface.co/Xenova/multilingual-e5-small/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78/",
		files: {
			"tokenizer.json":
				"0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39",
			"tokenizer_config.json":
				"a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b",
			"onnx/model_quantized.onnx":
				"f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193",
		},
		prefix: { query: "query: ", passage: "passage: " },
	},
	// About 23 MB, English mostly (Apache-2.0, by sentence-transformers).
	"all-MiniLM-L6-v2": {
		url: "https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/751bff37182d3f1213fa05d7196b954e230abad9/",
		files: {
			"tokenizer.json":
				"da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0",
			"tokenizer_config.json":
				"9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3",
			"onnx/model_quantized.onnx":
				"afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1",
		},
		prefix: { query: "", passage: "" },
	},
};
export const DEFAULT_LOCAL_MODEL = "multilingual-e5-small-latin";
/** The longest text both models read (their limit); a longer passage is cut. */
const MAX_TOKENS = 512;

/** Stored with each vector: changing what the model reads must recompute the old ones. */
export const modelId = (name: string) => `${name}:${MAX_TOKENS}`;

/** Downloads the model files once, into `dir`, checking each one. */
async function modelFiles(
	model: LocalModel,
	dir: string,
): Promise<Record<string, Buffer>> {
	const files: Record<string, Buffer> = {};
	for (const [name, sha256] of Object.entries(model.files)) {
		const path = join(dir, name.replace("/", "_"));
		let data: Buffer;
		try {
			data = readFileSync(path);
		} catch {
			const response = await fetch(model.url + name, {
				signal: AbortSignal.timeout(300_000),
			});
			if (!response.ok)
				throw new Error(
					`Could not download the embedding model (${name}): HTTP ${response.status}.`,
				);
			data = Buffer.from(await response.arrayBuffer());
			mkdirSync(dir, { recursive: true });
			// Written aside then renamed: an interrupted download never leaves a half file.
			writeFileSync(`${path}.part`, data);
			renameSync(`${path}.part`, path);
		}
		const actual = createHash("sha256").update(data).digest("hex");
		if (actual !== sha256)
			throw new Error(
				`The embedding model file ${path} is not the expected one: delete it to download it again.`,
			);
		files[name] = data;
	}
	return files;
}

/**
 * Embedder that runs `name` (a key of LOCAL_MODELS) on this machine. Nothing is sent anywhere;
 * the only network use is the one-time download of the model into `cacheDir`.
 */
export function localEmbedder(
	cacheDir: string,
	name = DEFAULT_LOCAL_MODEL,
): Embedder {
	const model = LOCAL_MODELS[name];
	if (!model)
		throw new Error(
			`Unknown built-in model "${name}" (use ${Object.keys(LOCAL_MODELS).join(" or ")}).`,
		);
	let ready:
		| Promise<{ tokenizer: Tokenizer; session: ort.InferenceSession }>
		| undefined;
	const load = async () => {
		const files = await modelFiles(model, join(cacheDir, name));
		const text = (name: string) =>
			JSON.parse((files[name] as Buffer).toString("utf8"));
		// One thread: no worker files to find, and the agent's machine stays responsive.
		ort.env.wasm.numThreads = 1;
		// In the binary, ONNX Runtime's WebAssembly file is an embedded asset.
		if (isStandalone())
			ort.env.wasm.wasmBinary = readAsset("ort-wasm-simd-threaded.wasm");
		return {
			tokenizer: new Tokenizer(
				text("tokenizer.json"),
				text("tokenizer_config.json"),
			),
			session: await ort.InferenceSession.create(
				files[
					Object.keys(model.files).find((f) => f.endsWith(".onnx")) as string
				] as Buffer,
			),
		};
	};
	return {
		model: modelId(name),
		async embed(texts, kind = "passage") {
			if (texts.length === 0) return [];
			ready ??= load().catch((error) => {
				ready = undefined; // try again next time (e.g. the network came back)
				throw error;
			});
			const { tokenizer, session } = await ready;
			const encoded = texts.map((t) =>
				tokenizer.encode(model.prefix[kind] + t).ids.slice(0, MAX_TOKENS),
			);
			// One after the other: the model runs on one thread anyway, and running them all at
			// once only holds every passage's working memory at the same time.
			const vectors: Float32Array[] = [];
			for (const ids of encoded) vectors.push(await embedOne(session, ids));
			return vectors;
		},
	};
}

/** One text: the model's output for each token, averaged, then scaled to length 1. */
async function embedOne(
	session: ort.InferenceSession,
	ids: number[],
): Promise<Float32Array> {
	const shape = [1, ids.length];
	const tensor = (values: number[]) =>
		new ort.Tensor("int64", BigInt64Array.from(values, BigInt), shape);
	const inputs: Record<string, ort.Tensor> = {
		input_ids: tensor(ids),
		attention_mask: tensor(ids.map(() => 1)),
		token_type_ids: tensor(ids.map(() => 0)),
	};
	// Not every model takes every input (token_type_ids, mostly).
	const output = await session.run(
		Object.fromEntries(
			session.inputNames.map((n) => [n, inputs[n] as ort.Tensor]),
		),
	);
	const hidden = output.last_hidden_state?.data as Float32Array;
	const size = hidden.length / ids.length;
	const vector = new Float32Array(size);
	for (let t = 0; t < ids.length; t++)
		for (let i = 0; i < size; i++)
			vector[i] =
				(vector[i] as number) + (hidden[t * size + i] as number) / ids.length;
	const norm = Math.hypot(...vector) || 1;
	return vector.map((v) => v / norm);
}
