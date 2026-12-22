// Reproducible benchmark: how many bytes reach the agent's context with and without Free-Context.
// Run it with `npm run bench` (it builds first). The method is described in BENCHMARKS.md.
//
// Every input is generated from a fixed seed, so two runs on two machines measure the same data.
// "Without" = the raw output a plain shell or read tool would put in the context.
// "With" = the text the Free-Context tool actually returns, through a real MCP client.

import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { getEncoding } from "js-tiktoken";
import { loadConfig } from "../dist/core/config.js";
import { Stats } from "../dist/core/stats.js";
import { Store } from "../dist/core/store.js";
import { DEFAULT_LOCAL_MODEL } from "../dist/embeddings/local.js";
import { workerEmbedder } from "../dist/embeddings/worker.js";
import { createServer } from "../dist/server.js";

/**
 * Tokens counted by a real tokenizer, run locally: OpenAI's o200k_base (js-tiktoken). Claude's
 * own tokenizer is not published; counts differ from one model to another, the ratio much less.
 */
const encoder = getEncoding("o200k_base");
const tokens = (text) => encoder.encode(text).length;
/** The estimate ctx_stats uses, to show how far it is from the real count. */
const estimate = (text) => Math.round(Buffer.byteLength(text) / 4);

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

async function connect(embedder) {
	const server = createServer({
		stats: new Stats(),
		store: new Store(":memory:"),
		dataDir: tmpdir(),
		embedder,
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

// Inside the project: the sandbox lets ctx_execute read the project folder, not the rest of the disk.
const work = mkdtempSync(join(process.cwd(), ".bench-"));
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
		raw: content,
		returned: answer,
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
	raw: doc,
	returned: indexed + answer,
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

// --- Fidelity: hard cases ------------------------------------------------------------------
// The intent the agent writes does not always share words with the line it needs. Each case
// hides one line in 1,500 lines of noise; "first answer" is what ctx_execute returns, "after one
// search" adds one ctx_search with the same words, as an agent would do next. A case where both
// miss the line is a lost answer.

/** 1,500 lines of ordinary log, with `line` hidden at `at` (0 to 1). */
function noisyLog(line, at = 0.6) {
	const lines = [];
	for (let i = 0; i < 1500; i++) {
		lines.push(
			`2026-12-19T11:${String(i % 60).padStart(2, "0")}:00Z INFO ${sentence(8)}`,
		);
		if (i === Math.min(1499, Math.floor(1500 * at))) lines.push(line);
	}
	return lines.join("\n");
}

const HARD_CASES = [
	[
		"Vague intent",
		"why did it crash",
		"Traceback (most recent call last): KeyError: 'user_id' in billing/invoice.py line 88",
	],
	[
		"Different words",
		"ERROR timeout",
		"FATAL db pool exhausted: 0 of 20 connections free",
	],
	[
		"Test failure, other wording",
		"test failures",
		"  ✗ checkout totals rounding (expected 10.00, got 9.99)",
	],
	[
		"Panic, no 'error' word",
		"what went wrong",
		"panic: index out of range [5] with length 3",
	],
	[
		"Warning, not error",
		"deprecated calls",
		"DeprecationWarning: Buffer() is unsafe; use Buffer.from() instead",
	],
	[
		"A number to read",
		"how many tests failed",
		"Summary: 1532 tests, 3 failed, 12 skipped",
	],
	[
		"Code, not words",
		"connection reset",
		"net: read tcp 10.0.0.4:5432: E_CONNRESET by peer",
	],
	["At the very start", "error", "ERROR config: missing DATABASE_URL", 0],
	["At the very end", "error", "ERROR shutdown: worker 7 did not stop", 1],
	// Written after the "problem lines" rule, to check it on cases it was not tuned for.
	[
		"Killed, no error word",
		"why did the pod restart",
		"Last state: Terminated, reason: OOMKilled, exit code 137",
	],
	["Signal", "crash", "Segmentation fault (core dumped)"],
	["HTTP status", "server down", "upstream responded 503 Service Unavailable"],
	[
		"npm",
		"install problem",
		"npm ERR! code ERESOLVE could not resolve dependency tree",
	],
	[
		"French log, English intent",
		"connection failure",
		"ÉCHEC : impossible de joindre le serveur de paiement",
	],
];

async function fidelityRun(client) {
	const fidelity = [];
	for (const [name, intent, line, at] of HARD_CASES) {
		const needle = line.trim().slice(0, 30);
		const file = join(work, `hard-${fidelity.length}.txt`);
		writeFileSync(file, noisyLog(line, at));
		const code = `process.stdout.write(process.getBuiltinModule("node:fs").readFileSync(${JSON.stringify(file)}, "utf8"))`;
		const first = await call(client, "ctx_execute", {
			language: "javascript",
			code,
			intent,
		});
		const search = await call(client, "ctx_search", {
			query: intent,
			limit: 5,
		});
		fidelity.push({
			name,
			intent,
			first: first.includes(needle),
			afterSearch: first.includes(needle) || search.includes(needle),
		});
	}
	return fidelity;
}
const fidelity = await fidelityRun(client);

// With --semantic, the same cases with semantic search, when the built-in model is already
// downloaded (it is not downloaded for the benchmark): ctx_search then also ranks by meaning.
// About 10 minutes: every chunk is embedded on the CPU.
const modelsDir =
	process.env.FREE_CONTEXT_BENCH_MODELS ?? join(loadConfig().dataDir, "models");
let semanticFidelity;
if (
	process.argv.includes("--semantic") &&
	existsSync(join(modelsDir, DEFAULT_LOCAL_MODEL))
) {
	// In its own process, as the MCP server runs it: in this one it would hold up the commands.
	const semanticClient = await connect(workerEmbedder(modelsDir));
	semanticFidelity = await fidelityRun(semanticClient);
	await semanticClient.close();
}

await client.close();
rmSync(work, { recursive: true, force: true });

// --- Report ---------------------------------------------------------------------------------

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
console.log(
	"| Scenario | Without (raw) | With Free-Context | Saved (tokens) | 4-char estimate | Answer kept |",
);
console.log("| --- | --- | --- | --- | --- | --- |");
for (const r of rows) {
	const [raw, returned] = [tokens(r.raw), tokens(r.returned)];
	const saved = ((1 - returned / raw) * 100).toFixed(1);
	console.log(
		`| ${r.name} | ${kb(Buffer.byteLength(r.raw))}, ${raw.toLocaleString("en")} tokens | ${kb(Buffer.byteLength(r.returned))}, ${returned.toLocaleString("en")} tokens | ${saved}% | ${estimate(r.raw).toLocaleString("en")} → ${estimate(r.returned).toLocaleString("en")} | ${r.found ? "yes" : "NO"} |`,
	);
}
console.log();
console.log(
	`Search: ${hits}/${TOPICS.length} topics ranked first; median ${timings[Math.floor(timings.length / 2)].toFixed(1)} ms per ctx_search (MCP round trip included).`,
);
console.log();
const mark = (ok) => (ok ? "found" : "LOST");
console.log(
	`| Hard case | Intent | First answer | After one search |${semanticFidelity ? " After one search, semantic |" : ""}`,
);
console.log(`| --- | --- | --- | --- |${semanticFidelity ? " --- |" : ""}`);
for (const [i, f] of fidelity.entries())
	console.log(
		`| ${f.name} | "${f.intent}" | ${f.first ? "found" : "missed"} | ${mark(f.afterSearch)} |${semanticFidelity ? ` ${mark(semanticFidelity[i].afterSearch)} |` : ""}`,
	);
const lost = fidelity.filter((f) => !f.afterSearch).length;
console.log();
console.log(
	`Fidelity: ${fidelity.filter((f) => f.first).length}/${fidelity.length} found in the first answer, ${lost}/${fidelity.length} lost after one search (${Math.round((lost / fidelity.length) * 100)}% lost).`,
);
if (semanticFidelity) {
	const lostSemantic = semanticFidelity.filter((f) => !f.afterSearch).length;
	console.log(
		`With semantic search (${DEFAULT_LOCAL_MODEL}): ${lostSemantic}/${semanticFidelity.length} lost after one search (${Math.round((lostSemantic / semanticFidelity.length) * 100)}% lost).`,
	);
} else
	console.log("Semantic search not measured: its model is not downloaded.");
console.log(`Node ${process.version}, ${process.platform}.`);

if (rows.some((r) => !r.found) || hits < TOPICS.length) process.exitCode = 1;
