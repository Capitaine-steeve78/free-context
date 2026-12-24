import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";

const coreDir = join(import.meta.dirname, "..", "src", "core");

describe("architecture", () => {
	it("core imports neither adapters nor providers", () => {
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

	// "No telemetry" promise: no module in src/ may be able to open a network connection.
	// If a future function needs one (idea 5, gateway), add it here explicitly, with its reason.
	it("no source code opens a network connection", () => {
		const srcDir = join(import.meta.dirname, "..", "src");
		const files = readdirSync(srcDir, {
			recursive: true,
			encoding: "utf8",
		}).filter((f) => f.endsWith(".ts"));
		const network =
			/\bfetch\(|["']node:(https?|http2|net|tls|dgram|dns)["']|new WebSocket\(|XMLHttpRequest/;
		for (const file of files) {
			// Intentional exception: the gateway (idea 9) is a proxy, it must reach the model API chosen by the user.
			if (file.startsWith(`gateway${sep}`)) continue;
			// The dashboard (idea 11) is a local web server: it accepts connections but never opens any.
			if (file.startsWith(`dashboard${sep}`)) continue;
			// Web fetching (idea 5) only runs when the agent asks for a URL, behind SSRF protection.
			if (file.startsWith(`web${sep}`)) continue;
			// Semantic search (idea 13) calls the local Ollama server, only when the user turns it on.
			if (file.startsWith(`embeddings${sep}`)) continue;
			// The shared team server listens for team members; like the dashboard, it never opens a connection.
			if (file.startsWith(`shared${sep}`)) continue;
			// The thin client only talks to the shared server the user connected it to (client.json).
			if (file.startsWith(`client${sep}`)) continue;
			// The marketplace reads the repositories of skills the user follows, on GitHub only.
			if (file.startsWith(`market${sep}`)) continue;
			expect(readFileSync(join(srcDir, file), "utf8"), file).not.toMatch(
				network,
			);
		}
	});
});

describe("version", () => {
	it("matches package.json", async () => {
		const { VERSION } = await import("../src/version.js");
		const pkg = JSON.parse(
			readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"),
		);
		expect(VERSION).toBe(pkg.version);
	});
});
