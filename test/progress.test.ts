import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { DownloadProgress } from "../src/embeddings/local.js";
import { downloadModel } from "../src/embeddings/local.js";
import { downloadBar } from "../src/progress.js";

const drawn = (...steps: [received: number, total: number][]) => {
	const out: string[] = [];
	const bar = downloadBar((text) => out.push(text));
	for (const [received, total] of steps)
		bar.show({ file: 1, files: 3, received, total });
	bar.end();
	bar.end();
	return out.map((text) => text.replace("\r\x1b[K", ""));
};

it("draws a bar, once per visible change, then leaves its line once", () => {
	expect(drawn([500, 1000], [501, 1000], [1000, 1000])).toEqual([
		`File 1/3  ${"#".repeat(25)}${" ".repeat(25)}  50 %`,
		`File 1/3  ${"#".repeat(50)} 100 %`,
		"\n",
	]);
});

it("shows what is received when the size is not known, and nothing before the start", () => {
	expect(drawn([2_500_000, 0])).toEqual(["File 1/3  2 MB", "\n"]);
	expect(drawn()).toEqual([]);
});

it("follows the download of the search model, without trusting a compressed size", async () => {
	const sizes: Record<string, string>[] = [
		{ "content-length": "4" },
		{ "content-length": "2", "content-encoding": "gzip" },
	];
	for (const [headers, total] of [
		[sizes[0], 4],
		[sizes[1], 0],
	] as const) {
		const seen: DownloadProgress[] = [];
		const fetch = vi
			.spyOn(globalThis, "fetch")
			.mockResolvedValue(new Response("oops", { headers: headers ?? {} }));
		try {
			await expect(
				downloadModel(
					mkdtempSync(join(tmpdir(), "fc-model-")),
					"all-MiniLM-L6-v2",
					{ progress: (at) => seen.push(at) },
				),
			).rejects.toThrow(/not the expected one/);
		} finally {
			fetch.mockRestore();
		}
		expect(seen).toEqual([{ file: 1, files: 3, received: 4, total }]);
	}
});
