// Built-in semantic search: a small embedding model run inside Free-Context itself, with no
// other program. The model, in ONNX form, is run by ONNX Runtime compiled to WebAssembly
// (onnxruntime-web, MIT), so it works the same in Node, in the standalone binary and on every
// system. Its files are downloaded once, at install or on first use, from a fixed revision on
// Hugging Face, checked against known hashes, and kept in the data folder.
import { createHash } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Tokenizer } from "@huggingface/tokenizers";
// The "wasm" build has its JavaScript glue built in, so nothing is loaded from disk at run time
// (needed inside the binary).
import * as ort from "onnxruntime-web/wasm";
import { isStandalone, readAsset } from "../assets.js";
import type { Embedder } from "../core/store.js";
import { reduceToLatin } from "./latin.js";

interface LocalModel {
	/** Hugging Face address, at a fixed revision: what is downloaded never changes under our feet. */
	url?: string | undefined;
	/** Not downloaded: made on this machine from this other model (see latin.ts). */
	madeFrom?: string;
	/** File → its SHA-256, checked after download. The one ending in .onnx is the model. */
	files: Record<string, string>;
	/** Text put before a search query and before an indexed passage, as the model was trained. */
	prefix: { query: string; passage: string };
}

/**
 * Where the made models can be downloaded ready (the project's CDN), in a folder per version of the
 * model, to save making them on each machine. Its files are checked against the SHA-256 written
 * below, never against anything it serves: a page or a wrong file means the model is made here.
 */
const MODEL_MIRROR =
	"https://cdn.nodesharehost.com/public/github/free-context/LLM/model-e5-latin-1/";

/** The models Free-Context can run itself. */
export const LOCAL_MODELS: Record<string, LocalModel> = {
	// The model below with only its vocabulary in Latin script (French, English, code, Spanish,
	// German...): about 68 MB and 300 MB less memory, and the same vectors for those texts. Other
	// scripts (Russian, Chinese, Arabic...) become unknown words. Downloaded from MODEL_MIRROR when
	// it is set; otherwise, or when it fails, made on this machine from the full model (latin.ts),
	// which is then deleted unless it was already there.
	"multilingual-e5-small-latin": {
		url: MODEL_MIRROR || undefined,
		madeFrom: "multilingual-e5-small",
		files: {
			"tokenizer.json":
				"368ff980951ad84ee782f5ec8908f1bccf299b287bc1415602ede3db92b0f6ec",
			"tokenizer_config.json":
				"a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b",
			"onnx/model_quantized.onnx":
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

const sha256Of = (data: Buffer) =>
	createHash("sha256").update(data).digest("hex");
const cachePath = (dir: string, file: string) =>
	join(dir, file.replace("/", "_"));

export interface PrepareOptions {
	/**
	 * May a model that is not on the CDN be made on this machine (a 135 MB download from Hugging
	 * Face, about a minute)? The person says so once (embeddings.json, "makeHere").
	 */
	allowMaking?: boolean | undefined;
	/** Told where the model comes from, in a sentence for a person. */
	report?: ((message: string) => void) | undefined;
	/** Told how far the download is. */
	progress?: ((at: DownloadProgress) => void) | undefined;
}

export interface DownloadProgress {
	/** The file being downloaded (from 1), and how many there are. */
	file: number;
	files: number;
	received: number;
	/** Its size in bytes, 0 when the server does not say. */
	total: number;
}

/** Thrown when the model could only be made here and the person has not allowed it. */
export class MakingNotAllowed extends Error {
	constructor() {
		super(
			"The search model is not on the Free-Context CDN right now, and making it on this machine is not enabled: enable it in the dashboard (Settings, Search and web) or with free-context embeddings. Until then, searches use words only.",
		);
	}
}

/**
 * The files of the model `name`, kept in `cacheDir/name` and checked. A file already there with
 * the right SHA-256 is kept; a missing or different one (another version of the model) is
 * downloaded again, or the whole model made again from the model it comes from.
 */
async function modelFiles(
	cacheDir: string,
	name: string,
	options: PrepareOptions = {},
): Promise<Record<string, Buffer>> {
	const model = LOCAL_MODELS[name] as LocalModel;
	const dir = join(cacheDir, name);
	const files: Record<string, Buffer> = {};
	const missing: string[] = [];
	for (const [file, sha256] of Object.entries(model.files)) {
		const path = cachePath(dir, file);
		const data = existsSync(path) ? readFileSync(path) : undefined;
		if (data && sha256Of(data) === sha256) files[file] = data;
		else missing.push(file);
	}
	if (missing.length === 0) return files;

	const downloadAll = async () => {
		const got: Record<string, Buffer> = {};
		for (const [i, file] of missing.entries()) {
			const data = await download(model, file, (received, total) =>
				options.progress?.({
					file: i + 1,
					files: missing.length,
					received,
					total,
				}),
			);
			if (sha256Of(data) !== model.files[file])
				throw new Error(
					`The embedding model file ${file} downloaded is not the expected one.`,
				);
			got[file] = data;
		}
		return got;
	};
	const report = options.report ?? (() => {});
	const makeHere = (source: string) => {
		if (!options.allowMaking) throw new MakingNotAllowed();
		report(
			`Making the search model on this machine, from ${source} downloaded from Hugging Face...`,
		);
		return makeFrom(cacheDir, source, options.progress);
	};
	let made: Record<string, Buffer>;
	if (!model.madeFrom) {
		report(`Downloading the search model ${name} from Hugging Face...`);
		made = await downloadAll();
	} else if (!model.url) made = await makeHere(model.madeFrom);
	else {
		// The CDN first; if it fails or gives other bytes, made here.
		report("Downloading the search model from the Free-Context CDN...");
		made = await downloadAll().catch(() => {
			report("The Free-Context CDN does not have it right now.");
			return makeHere(model.madeFrom as string);
		});
	}
	for (const file of missing) {
		const data = made[file];
		if (!data || sha256Of(data) !== model.files[file])
			throw new Error(
				`The embedding model file ${file} is not the expected one once made.`,
			);
		mkdirSync(dir, { recursive: true });
		// Written aside then renamed: an interrupted write never leaves a half file.
		const path = cachePath(dir, file);
		writeFileSync(`${path}.part`, data);
		renameSync(`${path}.part`, path);
		files[file] = data;
	}
	return files;
}

async function download(
	model: LocalModel,
	file: string,
	progress: (received: number, total: number) => void,
): Promise<Buffer> {
	const response = await fetch(`${model.url}${file}`, {
		// A mirror that does not answer quickly is skipped for making the model here.
		signal: AbortSignal.timeout(model.madeFrom ? 120_000 : 300_000),
	});
	if (!response.ok || !response.body)
		throw new Error(
			`Could not download the embedding model (${file}): HTTP ${response.status}.`,
		);
	// Compressed on the way, the size announced is not the one received here.
	const total = response.headers.has("content-encoding")
		? 0
		: Number(response.headers.get("content-length")) || 0;
	const parts: Uint8Array[] = [];
	let received = 0;
	for await (const part of response.body) {
		parts.push(part);
		received += part.length;
		progress(received, total);
	}
	return Buffer.concat(parts);
}

/** The Latin-script model, made from the full one (downloaded if needed, then deleted). */
async function makeFrom(
	cacheDir: string,
	source: string,
	progress: PrepareOptions["progress"],
) {
	const hadIt = existsSync(join(cacheDir, source));
	const full = await modelFiles(cacheDir, source, {
		allowMaking: true,
		progress,
	});
	const small = reduceToLatin({
		tokenizer: full["tokenizer.json"] as Buffer,
		tokenizerConfig: full["tokenizer_config.json"] as Buffer,
		onnx: full["onnx/model_quantized.onnx"] as Buffer,
	});
	// Kept when it was already there: the person may use it too (the all-languages choice).
	if (!hadIt) rmSync(join(cacheDir, source), { recursive: true, force: true });
	return {
		"tokenizer.json": small.tokenizer,
		"tokenizer_config.json": small.tokenizerConfig,
		"onnx/model_quantized.onnx": small.onnx,
	};
}

/**
 * Gets the built-in model `name` ready now, if it is not already there: done at install, so that
 * the first search does not wait for it. Throws when it cannot be had (MakingNotAllowed when it
 * could only be made here and that is not allowed).
 */
export async function downloadModel(
	cacheDir: string,
	name: string,
	options: PrepareOptions = {},
) {
	if (LOCAL_MODELS[name]) await modelFiles(cacheDir, name, options);
}

/**
 * Embedder that runs `name` (a key of LOCAL_MODELS) on this machine. Nothing is sent anywhere;
 * the only network use is the one-time download of the model into `cacheDir`.
 */
export function localEmbedder(
	cacheDir: string,
	name = DEFAULT_LOCAL_MODEL,
	allowMaking = false,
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
		const files = await modelFiles(cacheDir, name, { allowMaking });
		const text = (file: string) =>
			JSON.parse((files[file] as Buffer).toString("utf8"));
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
