// Tries an update that skips many versions, with real binaries (Linux x64), in a folder of its own:
//   - v0.8.1, the first one of this repository, goes straight to the newest release;
//   - what v0.8.1 stored (index, memory, team accounts) is found again by the new binary;
//   - and the other way round, as when going back to a kept version: the newest release reads what
//     the new binary stored.
// Usage: node scripts/test-upgrade.mjs <new binary>
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

const REPO = "Capitaine-steeve78/free-context";
const folder = mkdtempSync(join(tmpdir(), "fc-upgrade-"));
const env = { ...process.env, FREE_CONTEXT_DATA_DIR: join(folder, "data") };
const run = (binary, args) =>
	execFileSync(binary, args, { env, cwd: folder, encoding: "utf8" });

async function release(tag) {
	const url = `https://github.com/${REPO}/releases/download/${tag}/free-context-linux-x64`;
	const response = await fetch(url);
	assert(response.ok, `${url}: HTTP ${response.status}`);
	const file = join(folder, tag);
	writeFileSync(file, Buffer.from(await response.arrayBuffer()));
	chmodSync(file, 0o755);
	return file;
}

/** Calls tools through the MCP server, one JSON message per line, and returns what it answered. */
async function callTools(binary, calls) {
	const message = (id, method, params) =>
		JSON.stringify({ jsonrpc: "2.0", id, method, params });
	const input = [
		message(0, "initialize", {
			protocolVersion: "2025-06-18",
			capabilities: {},
			clientInfo: { name: "test-upgrade", version: "1" },
		}),
		'{"jsonrpc":"2.0","method":"notifications/initialized"}',
		...calls.map(([name, args], i) =>
			message(i + 1, "tools/call", { name, arguments: args }),
		),
	];
	const server = spawn(binary, ["serve"], {
		env,
		cwd: folder,
		stdio: ["pipe", "pipe", "inherit"],
		timeout: 60_000,
	});
	server.stdin.write(`${input.join("\n")}\n`);
	let answers = "";
	let left = calls.length + 1;
	// It stays open until everything is answered: a search is not immediate.
	for await (const line of createInterface({ input: server.stdout })) {
		answers += `${line}\n`;
		if (--left === 0) server.stdin.end();
	}
	assert.equal(left, 0, `missing answers:\n${answers}`);
	return answers;
}

const newBinary = resolve(process.argv[2]);

const first = await release("v0.8.1");
console.log(run(first, ["update"]).trim());
const { version } = await (
	await fetch(`https://raw.githubusercontent.com/${REPO}/main/package.json`)
).json();
assert.match(run(first, ["--version"]), new RegExp(`Free-Context ${version}`));

async function store(binary) {
	await callTools(binary, [
		[
			"ctx_index",
			{ source: "notes", content: "The zebra crossing is painted blue." },
		],
		["memory_save", { text: "Deploys happen on Tuesdays." }],
	]);
	run(binary, ["team", "add", "ada"]);
}
async function findAgain(binary) {
	console.log(run(binary, ["--version"]).trim());
	const found = await callTools(binary, [
		["ctx_search", { query: "zebra crossing" }],
		["memory_search", { query: "deploys" }],
	]);
	assert.match(found, /painted blue/);
	assert.match(found, /Tuesdays/);
	assert.match(run(binary, ["team", "list"]), /ada/);
}

const newest = join(folder, "newest");
renameSync(first, newest); // the next line downloads v0.8.1 again under the same name
await store(await release("v0.8.1"));
await findAgain(newBinary);

env.FREE_CONTEXT_DATA_DIR = join(folder, "data-of-new");
await store(newBinary);
await findAgain(newest);
console.log("All good.");
