// Builds the "latin" embedding model from multilingual-e5-small: the same model, keeping only the
// vocabulary written in Latin script (French, English, code, Spanish, German...). About 110,000
// word pieces of 250,000, so half the download and about 300 MB less memory. The encoder is not
// touched: a text in Latin script gets exactly the same vector as with the full model.
//
//   node scripts/latin-model.mjs <folder of the full model> <output folder>
//
// The full model's folder is the one Free-Context downloads (models/multilingual-e5-small in the
// data folder). The output is deterministic: the same input always gives the same bytes, so its
// SHA-256 can be checked in src/embeddings/local.ts.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [source, output] = process.argv.slice(2);
if (!source || !output) {
	console.error(
		"Usage: node scripts/latin-model.mjs <full model folder> <output folder>",
	);
	process.exit(2);
}

/** A word piece written in Latin script, digits, punctuation or symbols only. */
function isLatin(piece) {
	for (const char of piece.replaceAll("\u2581", "")) {
		const code = char.codePointAt(0);
		const latin = code < 0x250; // ASCII, Latin-1, Latin Extended A and B
		const punctuation =
			(code >= 0x2000 && code <= 0x206f) || (code >= 0x20a0 && code <= 0x20cf);
		if (!latin && !punctuation) return false;
	}
	return true;
}

// 1. The tokenizer: the kept pieces, in their order, and every id that points into the vocabulary.
const tokenizer = JSON.parse(
	readFileSync(join(source, "tokenizer.json"), "utf8"),
);
const vocab = tokenizer.model.vocab;
const keep = vocab.flatMap(([piece], id) => (isLatin(piece) ? [id] : []));
const newId = new Map(keep.map((oldId, id) => [oldId, id]));
tokenizer.model.vocab = keep.map((id) => vocab[id]);
tokenizer.model.unk_id = newId.get(tokenizer.model.unk_id);
for (const token of tokenizer.added_tokens) token.id = newId.get(token.id);
for (const token of Object.values(
	tokenizer.post_processor.special_tokens ?? {},
))
	token.ids = token.ids.map((id) => newId.get(id));

// 2. The model, an ONNX file (protobuf): only the rows of the word table that are kept. The table
// is read by a Gather then a DequantizeLinear with one scale for all rows, so dropping rows is exact.
const TABLE = "embeddings.word_embeddings.weight_quantized";
const WIDTH = 384; // one byte per value, 384 values per word piece

/** Reads a protobuf varint at `at`: [value, position after it]. */
function varint(bytes, at) {
	let value = 0;
	let shift = 0;
	for (;;) {
		const byte = bytes[at++];
		value += (byte & 0x7f) * 2 ** shift;
		shift += 7;
		if (byte < 0x80) return [value, at];
	}
}
function encodeVarint(value) {
	const out = [];
	do {
		let byte = value % 128;
		value = Math.floor(value / 128);
		if (value > 0) byte |= 0x80;
		out.push(byte);
	} while (value > 0);
	return Buffer.from(out);
}
/** The fields of a protobuf message: { field, value (a Buffer for length-delimited ones), whole }. */
function* fields(bytes) {
	let at = 0;
	while (at < bytes.length) {
		const start = at;
		let key;
		[key, at] = varint(bytes, at);
		const field = Math.floor(key / 8);
		const wire = key % 8;
		let value;
		if (wire === 0) [value, at] = varint(bytes, at);
		else if (wire === 1) at += 8;
		else if (wire === 5) at += 4;
		else if (wire === 2) {
			let length;
			[length, at] = varint(bytes, at);
			value = bytes.subarray(at, at + length);
			at += length;
		} else throw new Error(`Unexpected protobuf wire type ${wire}.`);
		yield { field, value, whole: bytes.subarray(start, at) };
	}
}
const lengthDelimited = (field, payload) =>
	Buffer.concat([
		encodeVarint(field * 8 + 2),
		encodeVarint(payload.length),
		payload,
	]);

/** The word table with only the kept rows: dims (field 1) and raw_data (field 9) replaced. */
function smallerTable(tensor) {
	const rows = [...fields(tensor)].find((f) => f.field === 9).value;
	const kept = Buffer.concat(
		keep.map((id) => rows.subarray(id * WIDTH, (id + 1) * WIDTH)),
	);
	const rest = [...fields(tensor)]
		.filter((f) => f.field !== 1 && f.field !== 9)
		.map((f) => f.whole);
	return Buffer.concat([
		encodeVarint(1 * 8),
		encodeVarint(keep.length),
		encodeVarint(1 * 8),
		encodeVarint(WIDTH),
		...rest,
		lengthDelimited(9, kept),
	]);
}
const isTable = (tensor) =>
	[...fields(tensor)].some(
		(f) => f.field === 8 && f.value.toString() === TABLE,
	);
// ModelProto.graph is field 7; GraphProto.initializer is field 5.
const graph = (bytes) =>
	Buffer.concat(
		[...fields(bytes)].map((f) =>
			f.field === 5 && isTable(f.value)
				? lengthDelimited(5, smallerTable(f.value))
				: f.whole,
		),
	);
const model = readFileSync(join(source, "onnx_model_quantized.onnx"));
const smallModel = Buffer.concat(
	[...fields(model)].map((f) =>
		f.field === 7 ? lengthDelimited(7, graph(f.value)) : f.whole,
	),
);

// 3. Written with the names Free-Context downloads, and their SHA-256.
mkdirSync(output, { recursive: true });
const files = {
	"tokenizer.json": Buffer.from(JSON.stringify(tokenizer)),
	"tokenizer_config.json": readFileSync(join(source, "tokenizer_config.json")),
	"model_quantized.onnx": smallModel,
};
for (const [name, data] of Object.entries(files)) {
	writeFileSync(join(output, name), data);
	const sha256 = createHash("sha256").update(data).digest("hex");
	console.log(`${name}  ${(data.length / 1e6).toFixed(1)} MB  ${sha256}`);
}
console.log(`Kept ${keep.length} word pieces of ${vocab.length}.`);
