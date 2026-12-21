// Code graph on a large repository: indexing time, memory and database size.
// Usage: npm run build && node bench/code-graph.mjs <path to a repository>
// The results and the repository used are in BENCHMARKS.md.

import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CodeGraph } from "../dist/code/graph.js";

const root = resolve(process.argv[2] ?? ".");
const work = mkdtempSync(join(tmpdir(), "fc-graph-bench-"));
const dbFile = join(work, "index.sqlite");

// Memory: the process's peak resident size, as the system counts it (maxRSS, in KB).
const startRss = process.memoryUsage().rss;

const graph = new CodeGraph(dbFile);
const time = async (work) => {
	const start = performance.now();
	const result = await work();
	return { ms: performance.now() - start, result };
};

const first = await time(() => graph.index(root));
const again = await time(() => graph.index(root));
const queries = [];
for (const name of ["QuerySet", "get_object_or_404", "Model", "render"])
	queries.push((await time(() => graph.impact(root, name))).ms);
const peakRss = process.resourceUsage().maxRSS * 1024;

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(0)} MB`;
const project = graph.projects().find((p) => p.root === root);
console.log(`Repository: ${root}`);
console.log(
	`Files: ${project?.files.toLocaleString("en")}, symbols: ${project?.symbols.toLocaleString("en")}`,
);
console.log(`First index: ${(first.ms / 1000).toFixed(1)} s`);
console.log(`Index again, nothing changed: ${(again.ms / 1000).toFixed(2)} s`);
console.log(
	`code_impact (depth 3): median ${queries.sort((a, b) => a - b)[2].toFixed(0)} ms`,
);
console.log(`Peak memory: ${mb(peakRss)} (process at start: ${mb(startRss)})`);
console.log(`Database: ${mb(statSync(dbFile).size)}`);
console.log(`Node ${process.version}, ${process.platform}.`);
// The database may still be open on Windows: the temporary folder is left to the system then.
try {
	rmSync(work, { recursive: true, force: true });
} catch {}
