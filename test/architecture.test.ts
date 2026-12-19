import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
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

	// Promesse « aucune télémétrie » : aucun module de src/ ne doit pouvoir ouvrir une connexion réseau.
	// Si une future fonction en a besoin (idée 5, gateway), l'ajouter ici explicitement, avec sa raison.
	it("aucun code source n'ouvre de connexion réseau", () => {
		const srcDir = join(import.meta.dirname, "..", "src");
		const files = readdirSync(srcDir, {
			recursive: true,
			encoding: "utf8",
		}).filter((f) => f.endsWith(".ts"));
		const network =
			/\bfetch\(|["']node:(https?|http2|net|tls|dgram|dns)["']|new WebSocket\(|XMLHttpRequest/;
		for (const file of files) {
			// Exception voulue : le gateway (idée 9) est un proxy, il doit joindre l'API de modèle choisie par l'utilisateur.
			if (file.startsWith(`gateway${sep}`)) continue;
			// The dashboard (idea 11) is a local web server: it accepts connections but never opens any.
			if (file.startsWith(`dashboard${sep}`)) continue;
			expect(readFileSync(join(srcDir, file), "utf8"), file).not.toMatch(
				network,
			);
		}
	});
});
