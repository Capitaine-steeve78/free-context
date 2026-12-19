import { describe, expect, it } from "vitest";
import { chunkText } from "../src/core/chunking.js";
import { Store } from "../src/core/store.js";

describe("découpage", () => {
	it("coupe aux titres mais pas dans les blocs de code", () => {
		const chunks = chunkText(
			"# A\ntexte a\n```\n# pas un titre\n```\n## B\ntexte b",
		);
		expect(chunks.map((c) => c.title)).toEqual(["A", "B"]);
	});
	it("respecte la taille maximale", () => {
		const chunks = chunkText("x".repeat(3500), 1000);
		expect(chunks.map((c) => c.body.length)).toEqual([1000, 1000, 1000, 500]);
	});
});

describe("index FTS5", () => {
	const doc =
		"# Installation\nLancer npm install.\n\n# Configuration\nLa fonction parseUserConfig lit le fichier settings.json.";

	it("retrouve un passage par ses mots", () => {
		const store = new Store(":memory:");
		store.index("doc", doc);
		expect(store.search("installer npm")[0]?.title).toBe("Installation");
	});

	it("retrouve un bout d'identifiant grâce au trigram", () => {
		const store = new Store(":memory:");
		store.index("doc", doc);
		expect(store.search("UserConfig")[0]?.title).toBe("Configuration");
	});

	it("ignore la syntaxe FTS5 dans la requête", () => {
		const store = new Store(":memory:");
		store.index("doc", doc);
		expect(() => store.search('npm" OR NEAR(*')).not.toThrow();
	});

	it("remplace une source réindexée", () => {
		const store = new Store(":memory:");
		store.index("doc", "ancien contenu");
		store.index("doc", "nouveau contenu");
		expect(store.search("ancien")).toEqual([]);
		expect(store.search("nouveau")).toHaveLength(1);
	});

	it("purge les sources périmées", () => {
		const store = new Store(":memory:");
		store.index("cache", "donnée temporaire", { ttlMs: 1000 });
		store.purgeExpired(Date.now() + 2000);
		expect(store.search("temporaire")).toEqual([]);
	});
});
