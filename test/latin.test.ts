import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { reduceToLatin } from "../src/embeddings/latin.js";

// A tiny model in the same shape as multilingual-e5-small: a tokenizer, and an ONNX file whose
// word table has one row of 384 bytes per word piece (row i is filled with the byte i).
const varint = (n: number) => {
	const out: number[] = [];
	do {
		out.push((n % 128) | (n >= 128 ? 0x80 : 0));
		n = Math.floor(n / 128);
	} while (n > 0);
	return Buffer.from(out);
};
const field = (n: number, payload: Buffer) =>
	Buffer.concat([varint(n * 8 + 2), varint(payload.length), payload]);
const number = (n: number, value: number) =>
	Buffer.concat([varint(n * 8), varint(value)]);

function tinyModel(rows: number) {
	const table = Buffer.concat([
		number(1, rows),
		number(1, 384),
		number(2, 2),
		field(8, Buffer.from("embeddings.word_embeddings.weight_quantized")),
		field(
			9,
			Buffer.concat(
				Array.from({ length: rows }, (_, i) => Buffer.alloc(384, i)),
			),
		),
	]);
	const other = Buffer.concat([
		field(8, Buffer.from("scale")),
		field(9, Buffer.alloc(4, 7)),
	]);
	return Buffer.concat([
		number(1, 8), // ir_version, kept as it is
		field(7, Buffer.concat([field(5, other), field(5, table)])),
	]);
}

describe("Latin-script model", () => {
	it("keeps only the word pieces in Latin script, with their own rows", () => {
		const vocab = [
			["<s>", 0],
			["<unk>", 0],
			["▁été", -1],
			["▁привет", -2],
			["▁return", -3],
			["你好", -4],
			["<mask>", 0],
		];
		const tokenizer = {
			model: { type: "Unigram", unk_id: 1, vocab },
			added_tokens: [
				{ id: 0, content: "<s>" },
				{ id: 6, content: "<mask>" },
			],
			post_processor: { special_tokens: { "<s>": { id: "<s>", ids: [0] } } },
		};
		const small = reduceToLatin({
			tokenizer: Buffer.from(JSON.stringify(tokenizer)),
			tokenizerConfig: Buffer.from("{}"),
			onnx: tinyModel(vocab.length),
		});

		const result = JSON.parse(small.tokenizer.toString());
		expect(result.model.vocab.map(([piece]: [string]) => piece)).toEqual([
			"<s>",
			"<unk>",
			"▁été",
			"▁return",
			"<mask>",
		]);
		expect(result.model.unk_id).toBe(1);
		expect(result.added_tokens.map((t: { id: number }) => t.id)).toEqual([
			0, 4,
		]);

		// The table keeps rows 0, 1, 2, 4 and 6, in that order; the rest of the file is unchanged.
		const kept = [0, 1, 2, 4, 6];
		const rows = Buffer.concat(kept.map((i) => Buffer.alloc(384, i)));
		expect(small.onnx.includes(rows)).toBe(true);
		expect(small.onnx.length).toBe(tinyModel(vocab.length).length - 2 * 384);
		expect(small.onnx.includes(Buffer.alloc(384, 3))).toBe(false);
		expect(small.onnx.includes(Buffer.from("scale"))).toBe(true);
	});

	it("refuses a model without the word table", () => {
		expect(() =>
			reduceToLatin({
				tokenizer: Buffer.from(
					JSON.stringify({
						model: { vocab: [["a", 0]], unk_id: 0 },
						added_tokens: [],
						post_processor: {},
					}),
				),
				tokenizerConfig: Buffer.from("{}"),
				onnx: field(7, field(5, field(8, Buffer.from("other")))),
			}),
		).toThrow(/no embeddings.word_embeddings/);
	});
});

describe("getting the light model ready", () => {
	it("does not make it here when the CDN fails and that is not allowed", async () => {
		const { downloadModel, MakingNotAllowed } = await import(
			"../src/embeddings/local.js"
		);
		const said: string[] = [];
		const fetch = vi
			.spyOn(globalThis, "fetch")
			.mockRejectedValue(new Error("offline"));
		try {
			await expect(
				downloadModel(
					mkdtempSync(join(tmpdir(), "fc-model-")),
					"multilingual-e5-small-latin",
					{ report: (m) => said.push(m) },
				),
			).rejects.toBeInstanceOf(MakingNotAllowed);
			expect(said.join(" ")).toContain("CDN does not have it");
			// Only the CDN was tried: nothing downloaded from Hugging Face.
			expect(
				fetch.mock.calls.every(([url]) => `${url}`.includes("nodesharehost")),
			).toBe(true);
		} finally {
			fetch.mockRestore();
		}
	});
});
