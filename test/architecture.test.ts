import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const coreDir = join(import.meta.dirname, "..", "src", "core");

describe("architecture", () => {
	it("le core n'importe ni adapters ni providers", () => {
		const files = readdirSync(coreDir, {
			recursive: true,
			encoding: "utf8",
		}).filter((f) => f.endsWith(".ts"));
		expect(files.length).toBeGreaterThan(0);
		const forbidden =
			/(?:from|import)\s*\(?\s*["'][^"']*\/(adapters|providers)(\/|["'])/;
		for (const file of files) {
			const source = readFileSync(join(coreDir, file), "utf8");
			expect(source, file).not.toMatch(forbidden);
		}
	});
});
