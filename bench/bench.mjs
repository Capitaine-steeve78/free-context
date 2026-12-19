// Reproducible benchmark: how many bytes reach the agent's context with and without Free-Context.
// Run it with `npm run bench` (it builds first). The method is described in BENCHMARKS.md.
//
// Every input is generated from a fixed seed, so two runs on two machines measure the same data.
// "Without" = the raw output a plain shell or read tool would put in the context.
// "With" = the text the Free-Context tool actually returns, through a real MCP client.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { Stats } from "../dist/core/stats.js";
import { Store } from "../dist/core/store.js";
import { createServer } from "../dist/server.js";

/** Same estimate as ctx_stats: about 4 characters per token. */
const tokens = (bytes) => Math.round(bytes / 4);

/** Small deterministic pseudo-random generator (mulberry32), so the data never changes. */
function random(seed) {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
const rand = random(42);
const pick = (list) => list[Math.floor(rand() * list.length)];
const FILLER =
	"request handled cache worker queue user session token payload retry config module build value field record".split(
		" ",
	);
const sentence = (n) => Array.from({ length: n }, () => pick(FILLER)).join(" ");

// --- Generated inputs -----------------------------------------------------------------------

/** 20,000 log lines with one real failure hidden inside. */
function bigLog() {
	const lines = [];
	for (let i = 0; i < 40_000; i++) {
		lines.push(
			`2026-12-19T10:${String(i % 60).padStart(2, "0")}:00Z INFO ${sentence(8)}`,
		);
		if (i === 33_333)
			lines.push(
				"2026-12-19T10:17:00Z ERROR ERR-4711 connection timeout to db-primary after 30000 ms",
			);
	}
	return lines.join("\n");
}

/** A grep over a monorepo: 3,000 matches, one of them is the deprecated call we look for. */
function monorepoGrep() {
	const lines = [];
	for (let i = 0; i < 3000; i++)
		lines.push(
			`packages/pkg-${i % 80}/src/file-${i}.ts:${(i % 400) + 1}: import { useConfig } from "@acme/config";`,
		);
	lines.splice(
		2024,
		0,
		"packages/legacy/src/boot.ts:12: legacyInitDeprecated(); // still called at startup",
	);
	return lines.join("\n");
}

/** A large documentation page: 300 sections, each about one distinct topic. */
const TOPICS = [
	"retry policy",
	"rate limiting",
	"webhook signatures",
	"pagination cursors",
	"file uploads",
	"OAuth scopes",
	"error codes",
	"idempotency keys",
	"batch requests",
	"streaming responses",
	"timezone handling",
	"audit logging",
	"SSO configuration",
	"data retention",
	"IP allowlists",
	"currency rounding",
	"search filters",
	"sandbox accounts",
	"API versioning",
	"bulk export",
];
function bigDoc() {
	const sections = [];
	for (let i = 0; i < 300; i++) {
		const topic = TOPICS[i % TOPICS.length];
		sections.push(
			`## ${topic} (part ${Math.floor(i / TOPICS.length) + 1})\n\n${topic}: ${sentence(250)}.`,
		);
	}
	return `# Acme API reference\n\n${sections.join("\n\n")}`;
}

// --- Runner ---------------------------------------------------------------------------------

async function connect() {
	const server = createServer({
		stats: new Stats(),
		store: new Store(":memory:"),
		dataDir: tmpdir(),
	});
	const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
	await server.connect(serverSide);
	const client = new Client({ name: "bench", version: "0" });
	await client.connect(clientSide);
	return client;
}

async function call(client, name, args) {
	const result = await client.callTool({ name, arguments: args });
	return result.content.map((c) => c.text ?? "").join("\n");
}

const work = mkdtempSync(join(tmpdir(), "free-context-bench-"));
const client = await connect();
const rows = [];

/** Prints a file through ctx_execute, as an agent would `cat` it, with an intent to filter it. */
async function execScenario(name, content, intent, needle) {
	const file = join(work, `${name.replace(/\W+/g, "-")}.txt`);
	writeFileSync(file, content);
	const code = `process.stdout.write(process.getBuiltinModule("node:fs").readFileSync(${JSON.stringify(file)}, "utf8"))`;
	const answer = await call(client, "ctx_execute", {
		language: "javascript",
		code,
		intent,
	});
	rows.push({
		name,
		raw: Buffer.byteLength(content),
		returned: Buffer.byteLength(answer),
		found: answer.includes(needle),
	});
}

await execScenario(
	"Large log (40k lines)",
	bigLog(),
	"ERROR timeout",
	"ERR-4711",
);
await execScenario(
	"Monorepo grep (3k matches)",
	monorepoGrep(),
	"legacyInitDeprecated",
	"packages/legacy/src/boot.ts",
);

const doc = bigDoc();
const indexed = await call(client, "ctx_index", {
	source: "acme-api",
	content: doc,
});
const answer = await call(client, "ctx_search", {
	query: "idempotency keys",
	limit: 3,
});
rows.push({
	name: "Large doc (300 sections) + 1 search",
	raw: Buffer.byteLength(doc),
	returned: Buffer.byteLength(indexed) + Buffer.byteLength(answer),
	found:
		answer.includes("## idempotency keys") ||
		answer.includes("> idempotency keys"),
});

// Search quality and speed: every topic must come first when searched by name.
let hits = 0;
const timings = [];
for (const topic of TOPICS) {
	const start = performance.now();
	const result = await call(client, "ctx_search", { query: topic, limit: 1 });
	timings.push(performance.now() - start);
	if (result.split("\n")[0]?.includes(`> ${topic} (`)) hits++;
}
timings.sort((a, b) => a - b);

await client.close();
rmSync(work, { recursive: true, force: true });

// --- Report ---------------------------------------------------------------------------------

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
console.log(
	"| Scenario | Without (raw) | With Free-Context | Saved | Answer kept |",
);
console.log("| --- | --- | --- | --- | --- |");
for (const r of rows) {
	const saved = ((1 - r.returned / r.raw) * 100).toFixed(1);
	console.log(
		`| ${r.name} | ${kb(r.raw)} (~${tokens(r.raw)} tokens) | ${kb(r.returned)} (~${tokens(r.returned)} tokens) | ${saved}% | ${r.found ? "yes" : "NO"} |`,
	);
}
console.log();
console.log(
	`Search: ${hits}/${TOPICS.length} topics ranked first; median ${timings[Math.floor(timings.length / 2)].toFixed(1)} ms per ctx_search (MCP round trip included).`,
);
console.log(`Node ${process.version}, ${process.platform}.`);

if (rows.some((r) => !r.found) || hits < TOPICS.length) process.exitCode = 1;
