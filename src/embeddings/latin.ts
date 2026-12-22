// The default embedding model, made on this machine from multilingual-e5-small: the same model,
// keeping only the vocabulary written in Latin script (French, English, code, Spanish, German...).
// About 110,000 word pieces of 250,000, so half the size on disk and about 300 MB less memory.
// The encoder is not touched: a text in Latin script gets exactly the same vector as with the
// full model. Text in another script (Russian, Chinese, Arabic...) becomes unknown words.
//
// Made here rather than downloaded, so that nothing but the original model is ever downloaded.
// The result is deterministic: the same input always gives the same bytes, checked by their
// SHA-256 in local.ts.

/** The full model's files, by the names local.ts gives them. */
export interface ModelFiles {
	tokenizer: Buffer;
	tokenizerConfig: Buffer;
	onnx: Buffer;
}

/** A word piece written in Latin script, digits, punctuation or symbols only. */
function isLatin(piece: string): boolean {
	for (const char of piece.replaceAll("\u2581", "")) {
		const code = char.codePointAt(0) as number;
		const latin = code < 0x250; // ASCII, Latin-1, Latin Extended A and B
		const punctuation =
			(code >= 0x2000 && code <= 0x206f) || (code >= 0x20a0 && code <= 0x20cf);
		if (!latin && !punctuation) return false;
	}
	return true;
}

interface Tokenizer {
	model: { vocab: [string, number][]; unk_id: number };
	added_tokens: { id: number }[];
	post_processor: { special_tokens?: Record<string, { ids: number[] }> };
}

export function reduceToLatin(full: ModelFiles): ModelFiles {
	// 1. The tokenizer: the kept pieces, in their order, and every id that points into the vocabulary.
	const tokenizer = JSON.parse(full.tokenizer.toString("utf8")) as Tokenizer;
	const vocab = tokenizer.model.vocab;
	const keep = vocab.flatMap(([piece], id) => (isLatin(piece) ? [id] : []));
	const newId = new Map(keep.map((oldId, id) => [oldId, id]));
	const renumber = (id: number) => newId.get(id) as number;
	tokenizer.model.vocab = keep.map((id) => vocab[id] as [string, number]);
	tokenizer.model.unk_id = renumber(tokenizer.model.unk_id);
	for (const token of tokenizer.added_tokens) token.id = renumber(token.id);
	for (const token of Object.values(
		tokenizer.post_processor.special_tokens ?? {},
	))
		token.ids = token.ids.map(renumber);

	return {
		tokenizer: Buffer.from(JSON.stringify(tokenizer)),
		tokenizerConfig: full.tokenizerConfig,
		onnx: smallerModel(full.onnx, keep),
	};
}

// 2. The model, an ONNX file (protobuf): only the rows of the word table that are kept. The table
// is read by a Gather then a DequantizeLinear with one scale for all rows, so dropping rows is exact.
const TABLE = "embeddings.word_embeddings.weight_quantized";
const WIDTH = 384; // one byte per value, 384 values per word piece

/** Reads a protobuf varint at `at`: [value, position after it]. */
function varint(bytes: Buffer, at: number): [number, number] {
	let value = 0;
	let shift = 0;
	for (;;) {
		const byte = bytes[at++] as number;
		value += (byte & 0x7f) * 2 ** shift;
		shift += 7;
		if (byte < 0x80) return [value, at];
	}
}
function encodeVarint(value: number): Buffer {
	const out: number[] = [];
	do {
		let byte = value % 128;
		value = Math.floor(value / 128);
		if (value > 0) byte |= 0x80;
		out.push(byte);
	} while (value > 0);
	return Buffer.from(out);
}

interface Field {
	field: number;
	/** The content of a length-delimited field (a message, bytes or text). */
	value: Buffer | undefined;
	/** The whole field as written, to copy it unchanged. */
	whole: Buffer;
}
/** The fields of a protobuf message, in order. */
function fields(bytes: Buffer): Field[] {
	const out: Field[] = [];
	let at = 0;
	while (at < bytes.length) {
		const start = at;
		let key: number;
		[key, at] = varint(bytes, at);
		const wire = key % 8;
		let value: Buffer | undefined;
		if (wire === 0) [, at] = varint(bytes, at);
		else if (wire === 1) at += 8;
		else if (wire === 5) at += 4;
		else if (wire === 2) {
			let length: number;
			[length, at] = varint(bytes, at);
			value = bytes.subarray(at, at + length);
			at += length;
		} else throw new Error(`Unexpected protobuf wire type ${wire}.`);
		out.push({
			field: Math.floor(key / 8),
			value,
			whole: bytes.subarray(start, at),
		});
	}
	return out;
}
const lengthDelimited = (field: number, payload: Buffer) =>
	Buffer.concat([
		encodeVarint(field * 8 + 2),
		encodeVarint(payload.length),
		payload,
	]);

function smallerModel(model: Buffer, keep: number[]): Buffer {
	/** The word table with only the kept rows: dims (field 1) and raw_data (field 9) replaced. */
	const smallerTable = (tensor: Field[]) => {
		const rows = tensor.find((f) => f.field === 9)?.value as Buffer;
		const kept = Buffer.alloc(keep.length * WIDTH);
		keep.forEach((id, row) => {
			rows.copy(kept, row * WIDTH, id * WIDTH, (id + 1) * WIDTH);
		});
		return Buffer.concat([
			encodeVarint(1 * 8),
			encodeVarint(keep.length),
			encodeVarint(1 * 8),
			encodeVarint(WIDTH),
			...tensor
				.filter((f) => f.field !== 1 && f.field !== 9)
				.map((f) => f.whole),
			lengthDelimited(9, kept),
		]);
	};
	const isTable = (tensor: Field[]) =>
		tensor.some((f) => f.field === 8 && f.value?.toString() === TABLE);
	// ModelProto.graph is field 7; GraphProto.initializer is field 5.
	const graph = (bytes: Buffer) =>
		Buffer.concat(
			fields(bytes).map((f) => {
				if (f.field !== 5) return f.whole;
				const tensor = fields(f.value as Buffer);
				return isTable(tensor)
					? lengthDelimited(5, smallerTable(tensor))
					: f.whole;
			}),
		);
	let found = false;
	const result = Buffer.concat(
		fields(model).map((f) => {
			if (f.field !== 7) return f.whole;
			const small = graph(f.value as Buffer);
			found = small.length < (f.value as Buffer).length;
			return lengthDelimited(7, small);
		}),
	);
	if (!found) throw new Error(`The model has no ${TABLE} table to reduce.`);
	return result;
}
