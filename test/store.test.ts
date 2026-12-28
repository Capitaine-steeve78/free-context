import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { chunkText } from "../src/core/chunking.js";
import { Store } from "../src/core/store.js";

describe("chunking", () => {
	it("splits at headings but not inside code blocks", () => {
		const chunks = chunkText(
			"# A\ntext a\n```\n# not a title\n```\n## B\ntext b",
		);
		expect(chunks.map((c) => c.title)).toEqual(["A", "B"]);
	});
	it("respects the maximum size", () => {
		const chunks = chunkText("x".repeat(3500), 1000);
		expect(chunks.map((c) => c.body.length)).toEqual([1000, 1000, 1000, 500]);
	});
	it("never leaves a heading alone before a long paragraph", () => {
		const chunks = chunkText(`## Retry policy\n\n${"word ".repeat(400)}`, 1000);
		expect(chunks[0]?.body).toMatch(/^## Retry policy\n\nword/);
	});
});

describe("FTS5 index", () => {
	const doc =
		"# Installation\nRun npm install.\n\n# Configuration\nThe parseUserConfig function reads the settings.json file.";

	it("finds a passage by its words", () => {
		const store = new Store(":memory:");
		store.index("doc", doc);
		expect(store.search("install npm")[0]?.title).toBe("Installation");
	});

	it("finds a fragment of an identifier thanks to trigram", () => {
		const store = new Store(":memory:");
		store.index("doc", doc);
		expect(store.search("UserConfig")[0]?.title).toBe("Configuration");
	});

	it("ignores FTS5 syntax in the query", () => {
		const store = new Store(":memory:");
		store.index("doc", doc);
		expect(() => store.search('npm" OR NEAR(*')).not.toThrow();
	});

	it("replaces a re-indexed source", () => {
		const store = new Store(":memory:");
		store.index("doc", "old content");
		store.index("doc", "new content");
		expect(store.search("old")).toEqual([]);
		expect(store.search("new")).toHaveLength(1);
	});

	it("searches only the sources with a given prefix", () => {
		const store = new Store(":memory:");
		// Many matching passages elsewhere must not hide the one of this output.
		for (let i = 0; i < 30; i++)
			store.index(`doc-${i}`, `# Errors\nerror codes ${i}`);
		store.index("exec-1", "# Log\nERROR shutdown: worker 7 did not stop");
		expect(
			store.search("error", 3, undefined, "exec-1").map((r) => r.source),
		).toEqual(["exec-1"]);
	});

	it("purges expired sources", () => {
		const store = new Store(":memory:");
		store.index("cache", "temporary data", { ttlMs: 1000 });
		store.purgeExpired(Date.now() + 2000);
		expect(store.search("temporary")).toEqual([]);
	});
});

describe("background embedding", () => {
	it("embeds what is indexed without being asked", async () => {
		const store = new Store(":memory:");
		const seen: string[] = [];
		store.embedInBackground({
			model: "fake",
			embed: async (texts) => {
				seen.push(...texts);
				return texts.map(() => Float32Array.from([1, 0]));
			},
		});
		store.index("doc", "# Title\n\nsome text about apples");
		store.index("doc2", "# Other\n\nsome text about pears");
		await store.embedded();
		expect(seen.join(" ")).toContain("apples");
		expect(seen.join(" ")).toContain("pears");
		expect(
			store.search("x", 2, {
				model: "fake",
				vector: Float32Array.from([1, 0]),
			}),
		).toHaveLength(2);
		store.close();
	});
});

describe("sources and their owner", () => {
	it("opens an index made before owners, keeping what it holds", () => {
		const dir = mkdtempSync(join(tmpdir(), "fc-store-old-"));
		const file = join(dir, "index.sqlite");
		const old = new DatabaseSync(file);
		old.exec(`
			CREATE TABLE sources (id INTEGER PRIMARY KEY, label TEXT NOT NULL UNIQUE, indexed_at INTEGER NOT NULL, expires_at INTEGER);
			CREATE TABLE chunks (id INTEGER PRIMARY KEY, source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE, title TEXT NOT NULL, body TEXT NOT NULL);
			CREATE VIRTUAL TABLE chunks_words USING fts5(title, body, tokenize = 'porter unicode61');
			CREATE VIRTUAL TABLE chunks_trigram USING fts5(title, body, tokenize = 'trigram');
			INSERT INTO sources VALUES (1, 'old-doc', 0, NULL);
			INSERT INTO chunks VALUES (1, 1, 'Old', 'the walrus document');
			INSERT INTO chunks_words (rowid, title, body) VALUES (1, 'Old', 'the walrus document');
			INSERT INTO chunks_trigram (rowid, title, body) VALUES (1, 'Old', 'the walrus document');`);
		old.close();
		const store = new Store(file);
		expect(store.search("walrus")[0]?.source).toBe("old-doc");
		const upgraded = new DatabaseSync(file);
		expect(upgraded.prepare("SELECT bytes FROM sources").get()).toEqual({
			bytes: "Oldthe walrus document".length,
		});
		upgraded.close();
		store.index("old-doc", "mine", { owner: "alice" });
		expect(store.search("walrus", 5, undefined, "", "bob")[0]?.source).toBe(
			"old-doc",
		);
		store.close();
	});
});
