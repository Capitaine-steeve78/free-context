// Built-in semantic search: a small embedding model run inside Free-Context itself, with no
// other program. The model is all-MiniLM-L6-v2 (Apache-2.0), in ONNX form, run by ONNX Runtime
// compiled to WebAssembly (onnxruntime-web, MIT), so it works the same in Node, in the standalone
// binary and on every system. Its files (about 23 MB) are downloaded once, on first use, from a
// fixed revision on Hugging Face, checked against known hashes, and kept in the data folder.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Tokenizer } from "@huggingface/tokenizers";
// The "wasm" build has its JavaScript glue built in, so nothing is loaded from disk at run time
// (needed inside the binary).
import * as ort from "onnxruntime-web/wasm";
import { isStandalone, readAsset } from "../assets.js";
import type { Embedder } from "../core/store.js";

export const LOCAL_MODEL = "all-MiniLM-L6-v2";
/** A fixed revision: what is downloaded never changes under our feet. */
const REVISION = "751bff37182d3f1213fa05d7196b954e230abad9";
const BASE = `https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/${REVISION}/`;
/** File → its SHA-256, checked after download. */
const FILES: Record<string, string> = {
	"tokenizer.json":
		"da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0",
	"tokenizer_config.json":
		"9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3",
	"onnx/model_quantized.onnx":
		"afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1",
};
/** The model was trained on short passages: longer ones are cut (chunks are short anyway). */
const MAX_TOKENS = 256;

/** Downloads the model files once, into `dir`, checking each one. */
async function modelFiles(dir: string): Promise<Record<string, Buffer>> {
	const files: Record<string, Buffer> = {};
	for (const [name, sha256] of Object.entries(FILES)) {
		const path = join(dir, name.replace("/", "_"));
		let data: Buffer;
		try {
			data = readFileSync(path);
		} catch {
			const response = await fetch(BASE + name, {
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
 * Embedder that runs all-MiniLM-L6-v2 on this machine. Nothing is sent anywhere; the only network
 * use is the one-time download of the model into `cacheDir`.
 */
export function localEmbedder(cacheDir: string): Embedder {
	let ready:
		| Promise<{ tokenizer: Tokenizer; session: ort.InferenceSession }>
		| undefined;
	const load = async () => {
		const files = await modelFiles(join(cacheDir, LOCAL_MODEL));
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
				files["onnx/model_quantized.onnx"] as Buffer,
			),
		};
	};
	return {
		model: LOCAL_MODEL,
		async embed(texts) {
			if (texts.length === 0) return [];
			ready ??= load().catch((error) => {
				ready = undefined; // try again next time (e.g. the network came back)
				throw error;
			});
			const { tokenizer, session } = await ready;
			const encoded = texts.map((t) =>
				tokenizer.encode(t).ids.slice(0, MAX_TOKENS),
			);
			return Promise.all(encoded.map((ids) => embedOne(session, ids)));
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
	const output = await session.run({
		input_ids: tensor(ids),
		attention_mask: tensor(ids.map(() => 1)),
		token_type_ids: tensor(ids.map(() => 0)),
	});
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
