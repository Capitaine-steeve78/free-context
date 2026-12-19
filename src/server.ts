import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
	MAX_NOTE_CHARS,
	type Memory,
	type MemoryScope,
} from "./core/memory.js";
import {
	buildProtectConfig,
	findRule,
	type ProtectConfig,
} from "./core/protect.js";
import { type ExecuteResult, execute, LANGUAGES } from "./core/sandbox.js";
import { Stats } from "./core/stats.js";
import { type Embedder, Store } from "./core/store.js";
import { formatChecks, runDoctor } from "./doctor.js";
import { type FetchedPage, fetchPage } from "./web/fetch.js";
import { extractTitle, htmlToText } from "./web/html.js";

export const VERSION = "0.0.0";

/** Most commands accepted in one ctx_batch_execute call. */
const MAX_BATCH_COMMANDS = 20;
/** Commands of a batch running at the same time (keeps the machine responsive). */
const BATCH_CONCURRENCY = 4;

/** Output smaller than this is returned as-is into the context; beyond that, it is indexed. */
const INLINE_LIMIT_BYTES = 4000;
/** Size of the preview returned when the output is indexed. */
const PREVIEW_CHARS = 1000;
/** Indexed execution outputs are purged after one day. */
const EXEC_OUTPUT_TTL_MS = 24 * 3_600_000;

export interface Deps {
	stats: Stats;
	store: Store;
	/** Data directory, checked by ctx_doctor. */
	dataDir: string;
	/** Protect rules applied to the shell scripts of ctx_execute. Default: the default rules. */
	protect?: ProtectConfig;
	/** Project memory (memory_* tools). Without it, those tools are not offered. */
	memory?: Memory;
	/** Downloads a web page for ctx_fetch_and_index. Default: the real, SSRF-protected fetcher (tests replace it). */
	fetchPage?: (url: string) => Promise<FetchedPage>;
	/**
	 * Shared team server (`serve --http`): only the tools that make sense on a remote machine.
	 * Running code needs the developer's files, so ctx_execute and ctx_batch_execute stay local;
	 * memory only offers the team scope, since every developer reaches the same files.
	 */
	shared?: boolean;
	/** Optional semantic search (FREE_CONTEXT_EMBEDDINGS). Without it, ctx_search is full-text only. */
	embedder?: Embedder | undefined;
}

function reply(text: string) {
	return { content: [{ type: "text" as const, text }] };
}

function failure(text: string) {
	return { ...reply(text), isError: true };
}

/** Builds the MCP server with all the Free-Context tools. */
export function createServer(
	deps: Deps = {
		stats: new Stats(),
		store: new Store(":memory:"),
		dataDir: tmpdir(),
	},
): McpServer {
	const { stats, store } = deps;
	const server = new McpServer({ name: "free-context", version: VERSION });

	if (!deps.shared) registerExecutionTools(server, deps);
	registerIndexTools(server, deps);
	if (deps.memory)
		registerMemoryTools(
			server,
			deps.memory,
			deps.shared ? ["team"] : ["personal", "team"],
		);
	if (!deps.shared) {
		server.registerTool(
			"ctx_doctor",
			{
				title: "Diagnostics",
				description:
					"Checks that Free-Context is properly installed: Node.js, SQLite FTS5, data directory, languages and detected agents.",
			},
			async () => reply(formatChecks(await runDoctor(deps.dataDir))),
		);
	}
	return server;
}

function registerExecutionTools(server: McpServer, deps: Deps): void {
	const { stats, store } = deps;
	server.registerTool(
		"ctx_execute",
		{
			title: "Run code",
			description:
				"Runs a script in a separate subprocess. A small output is returned as-is; " +
				"a large output is indexed and only a preview is returned, along with the passages related to `intent` if you give it.",
			inputSchema: z.object({
				language: z.enum(LANGUAGES),
				code: z.string().min(1).describe("The script to run."),
				intent: z
					.string()
					.optional()
					.describe(
						"What you are looking for in the output (used to filter a large output).",
					),
				cwd: z
					.string()
					.optional()
					.describe(
						"Working directory. Default: an empty temporary directory.",
					),
				timeout_seconds: z.number().positive().max(600).default(30),
			}),
		},
		async ({ language, code, intent, cwd, timeout_seconds }) => {
			// ctx_execute must not be used to bypass the Protect rules of the agent's shell hook.
			if (language === "shell" || language === "powershell") {
				const refusal = protectRefusal(
					code,
					cwd ?? process.cwd(),
					deps.protect ?? buildProtectConfig(undefined, undefined),
				);
				if (refusal) return failure(refusal);
			}
			let result: ExecuteResult;
			try {
				result = await execute({
					language,
					code,
					timeoutMs: timeout_seconds * 1000,
					...(cwd === undefined ? {} : { cwd }),
				});
			} catch (error) {
				return failure(
					`Execution failed: ${error instanceof Error ? error.message : error}`,
				);
			}

			const output = formatOutput(result);
			const outputBytes = Buffer.byteLength(output);
			let answer = output;
			if (outputBytes > INLINE_LIMIT_BYTES) {
				const source = `exec-${new Date().toISOString()}`;
				store.index(source, output, { ttlMs: EXEC_OUTPUT_TTL_MS });
				answer = `${output.slice(0, PREVIEW_CHARS)}\n…\n\nOutput of ${outputBytes} bytes indexed under '${source}'. Search it with ctx_search.`;
				if (intent) {
					const passages = store
						.search(intent, 3)
						.filter((r) => r.source === source);
					if (passages.length > 0)
						answer += `\n\nPassages related to '${intent}':\n\n${passages.map((p) => p.body).join("\n\n---\n\n")}`;
				}
			}
			stats.record("ctx_execute", outputBytes, Buffer.byteLength(answer));
			return result.exitCode === 0 ? reply(answer) : failure(answer);
		},
	);

	server.registerTool(
		"ctx_batch_execute",
		{
			title: "Run several commands, then search their outputs",
			description:
				"Runs several scripts in parallel (at most 4 at a time), indexes every output, then runs your search queries " +
				"on those outputs. Returns one summary line per command and the best passages per query, in a single call. " +
				"Use it instead of many ctx_execute calls when you explore (logs, git history, test runs…).",
			inputSchema: z.object({
				commands: z
					.array(
						z.object({
							label: z
								.string()
								.min(1)
								.describe("Short name for this command, e.g. 'git-log'."),
							language: z.enum(LANGUAGES),
							code: z.string().min(1),
						}),
					)
					.min(1)
					.max(MAX_BATCH_COMMANDS),
				queries: z
					.array(z.string().min(1))
					.max(10)
					.default([])
					.describe("What to look for in the outputs."),
				cwd: z
					.string()
					.optional()
					.describe(
						"Working directory for every command. Default: a temporary directory each.",
					),
				timeout_seconds: z
					.number()
					.positive()
					.max(600)
					.default(30)
					.describe("Per command."),
			}),
		},
		async ({ commands, queries, cwd, timeout_seconds }) => {
			const protect = deps.protect ?? buildProtectConfig(undefined, undefined);
			// One prefix per batch, so the queries only look at this batch's outputs.
			const batch = `batch-${new Date().toISOString()}`;

			const summaries = await mapWithConcurrency(
				commands,
				BATCH_CONCURRENCY,
				async ({ label, language, code }) => {
					if (language === "shell" || language === "powershell") {
						const refusal = protectRefusal(code, cwd ?? process.cwd(), protect);
						if (refusal)
							return { line: `- ${label}: refused. ${refusal}`, rawBytes: 0 };
					}
					try {
						const result = await execute({
							language,
							code,
							timeoutMs: timeout_seconds * 1000,
							...(cwd === undefined ? {} : { cwd }),
						});
						const output = formatOutput(result);
						const { chunks } = store.index(`${batch}:${label}`, output, {
							ttlMs: EXEC_OUTPUT_TTL_MS,
						});
						const firstLine = (result.stdout.trim().split("\n")[0] ?? "").slice(
							0,
							120,
						);
						const status = result.timedOut
							? "timed out"
							: `exit ${result.exitCode}`;
						return {
							line: `- ${label}: ${status}, ${Buffer.byteLength(output)} bytes, ${chunks} chunks${firstLine ? ` — ${firstLine}` : ""}`,
							rawBytes: Buffer.byteLength(output),
						};
					} catch (error) {
						return {
							line: `- ${label}: could not run (${error instanceof Error ? error.message : error})`,
							rawBytes: 0,
						};
					}
				},
			);

			const sections = ["Commands:", ...summaries.map((s) => s.line)];
			for (const query of queries) {
				const passages = store
					.search(query, 20)
					.filter((r) => r.source.startsWith(`${batch}:`))
					.slice(0, 3);
				sections.push(
					"",
					`Query "${query}":`,
					passages.length > 0
						? passages
								.map((p) => `[${p.source.slice(batch.length + 1)}]\n${p.body}`)
								.join("\n---\n")
						: "no match.",
				);
			}
			sections.push(
				"",
				`All outputs are indexed under "${batch}:<label>": use ctx_search for more.`,
			);

			const answer = sections.join("\n");
			const rawBytes = summaries.reduce((sum, s) => sum + s.rawBytes, 0);
			stats.record("ctx_batch_execute", rawBytes, Buffer.byteLength(answer));
			return reply(answer);
		},
	);
}

function registerIndexTools(server: McpServer, deps: Deps): void {
	const { stats, store } = deps;
	server.registerTool(
		"ctx_index",
		{
			title: "Index text",
			description:
				"Stores a text or a file in the local search index, without returning it to the context. " +
				"Give either `content` or `path`. Then find the useful passages with ctx_search.",
			inputSchema: z.object({
				source: z
					.string()
					.min(1)
					.describe(
						"Short name to find this content later (e.g. 'doc-api', 'build.log').",
					),
				content: z.string().optional().describe("Text to index."),
				path: z.string().optional().describe("Text file to read and index."),
				ttl_hours: z
					.number()
					.positive()
					.optional()
					.describe(
						"Lifetime before automatic purge. Without a value: permanent.",
					),
			}),
		},
		async ({ source, content, path, ttl_hours }) => {
			if ((content === undefined) === (path === undefined))
				return failure(
					"Give either `content` or `path` (exactly one of the two).",
				);
			let text: string;
			try {
				text = content ?? (await readFile(path as string, "utf8"));
			} catch (error) {
				return failure(
					`Read failed: ${error instanceof Error ? error.message : error}`,
				);
			}
			const { chunks } = store.index(
				source,
				text,
				ttl_hours === undefined ? {} : { ttlMs: ttl_hours * 3_600_000 },
			);
			const answer = `Indexed: ${chunks} chunk(s) under '${source}'. Search it with ctx_search.`;
			stats.record(
				"ctx_index",
				Buffer.byteLength(text),
				Buffer.byteLength(answer),
			);
			return reply(answer);
		},
	);

	server.registerTool(
		"ctx_fetch_and_index",
		{
			title: "Fetch and index a web page",
			description:
				"Downloads a web page (documentation, changelog…), converts it to text and indexes it without returning it. " +
				"Returns a short outline; then use ctx_search to read only the relevant passages. " +
				"Pages are cached: fetching the same URL again within its lifetime does nothing.",
			inputSchema: z.object({
				url: z.string().url(),
				ttl_hours: z
					.number()
					.positive()
					.default(24)
					.describe("How long the page stays indexed."),
				force: z
					.boolean()
					.default(false)
					.describe("Fetch again even if the page is cached."),
			}),
		},
		async ({ url, ttl_hours, force }) => {
			if (!force && store.hasSource(url))
				return reply(`Already indexed: ${url}. Search it with ctx_search.`);
			let page: FetchedPage;
			try {
				page = await (deps.fetchPage ?? fetchPage)(url);
			} catch (error) {
				return failure(
					`Could not fetch ${url}: ${error instanceof Error ? error.message : error}`,
				);
			}
			const isHtml = page.contentType.includes("html");
			const text = isHtml ? htmlToText(page.body) : page.body;
			const title = (isHtml ? extractTitle(page.body) : undefined) ?? url;
			// The source is the requested URL, so the cache check above finds it next time.
			const { chunks } = store.index(url, `# ${title}\n\n${text}`, {
				ttlMs: ttl_hours * 3_600_000,
			});
			const headings = [...text.matchAll(/^#{1,3} (.+)$/gm)]
				.slice(0, 8)
				.map((m) => `- ${m[1]}`);
			const answer = [
				`Indexed "${title}" (${chunks} chunks) from ${page.url}.`,
				...(headings.length > 0 ? ["Outline:", ...headings] : []),
				"Search it with ctx_search.",
			].join("\n");
			stats.record(
				"ctx_fetch_and_index",
				Buffer.byteLength(page.body),
				Buffer.byteLength(answer),
			);
			return reply(answer);
		},
	);

	server.registerTool(
		"ctx_search",
		{
			title: "Search the index",
			description:
				"Search across everything that has been indexed (full-text, plus meaning when semantic search is on). " +
				"Returns only the most relevant passages.",
			inputSchema: z.object({
				query: z
					.string()
					.min(1)
					.describe("Keywords or identifiers to search for."),
				limit: z
					.number()
					.int()
					.min(1)
					.max(20)
					.default(5)
					.describe("Maximum number of passages."),
			}),
		},
		async ({ query, limit }) => {
			let semantic: { model: string; vector: Float32Array } | undefined;
			let note = "";
			if (deps.embedder) {
				// shortcut: chunks are embedded lazily here, so the first search after indexing a big
				// output waits for it; move it to a background queue if that becomes annoying.
				try {
					await store.embedPending(deps.embedder);
					const [vector] = await deps.embedder.embed([query]);
					if (vector) semantic = { model: deps.embedder.model, vector };
				} catch (error) {
					// The embedding server being down must not break search: fall back to full-text.
					note = `\n\n(Semantic search unavailable, full-text only: ${error instanceof Error ? error.message : error})`;
				}
			}
			const results = store.search(query, limit, semantic);
			if (results.length === 0)
				return reply(`No results for '${query}'.${note}`);
			return reply(
				results
					.map(
						(r) =>
							`### ${r.source}${r.title ? ` > ${r.title}` : ""}\n${r.body}`,
					)
					.join("\n\n") + note,
			);
		},
	);

	server.registerTool(
		"ctx_stats",
		{
			title: "Context statistics",
			description:
				"Shows how many bytes the Free-Context tools kept out of the context during this session.",
		},
		async () => reply(JSON.stringify(stats.summary(), null, 2)),
	);
}

function formatOutput(result: ExecuteResult): string {
	const notes = [
		`exit code: ${result.exitCode ?? "none"}`,
		`${result.durationMs} ms`,
	];
	if (result.timedOut) notes.push("timed out, process stopped");
	if (result.truncated) notes.push("output truncated");
	let text = `[${notes.join(", ")}]`;
	if (result.stdout) text += `\n${result.stdout}`;
	if (result.stderr) text += `\n--- stderr ---\n${result.stderr}`;
	return text;
}

/** Refusal message if a Protect rule applies to the script, otherwise undefined. */
function protectRefusal(
	code: string,
	cwd: string,
	config: ProtectConfig,
): string | undefined {
	const match = findRule({ kind: "shell", command: code }, cwd, config);
	if (!match || match.rule.action === "allow" || config.mode === "audit")
		return undefined;
	const reason = `[Free-Context Protect · ${match.rule.id} (${match.level})] ${match.rule.message}`;
	// ctx_execute cannot ask the user a question: an "ask" rule becomes a refusal
	// with instructions, so that the confirmation goes through the agent's shell tool.
	return match.rule.action === "ask"
		? `${reason}\nThis action requires confirmation: run it with your usual shell tool.`
		: reason;
}

function registerMemoryTools(
	server: McpServer,
	memory: Memory,
	scopes: [MemoryScope, ...MemoryScope[]],
): void {
	const scope = z.enum(scopes);
	const format = (notes: { id: string; scope: string; text: string }[]) =>
		notes.map((n) => `[${n.id} · ${n.scope}] ${n.text}`).join("\n");

	server.registerTool(
		"memory_save",
		{
			title: "Save a project note",
			description:
				"Remembers a short fact about this project for future sessions: a decision, a convention, a build command, a known pitfall. " +
				(scopes.includes("personal")
					? "Scope `team` is stored in the project (.free-context/memory.jsonl) to be committed and shared; `personal` stays on this machine. "
					: "Notes are stored on your team's shared server and seen by the whole team. ") +
				"Notes containing a secret are refused.",
			inputSchema: z.object({
				text: z.string().min(1).max(MAX_NOTE_CHARS),
				scope: scope.default(scopes[0]),
			}),
		},
		async ({ text, scope }) => {
			try {
				const note = memory.save(text, scope);
				return reply(`Saved (${note.scope}, id ${note.id}).`);
			} catch (error) {
				return failure(error instanceof Error ? error.message : String(error));
			}
		},
	);

	server.registerTool(
		"memory_search",
		{
			title: "Search project notes",
			description:
				"Full-text search in this project's notes (team and personal).",
			inputSchema: z.object({
				query: z.string().min(1),
				limit: z.number().int().min(1).max(20).default(5),
			}),
		},
		async ({ query, limit }) => {
			const notes = memory.search(query, limit);
			return reply(
				notes.length > 0 ? format(notes) : `No note matches "${query}".`,
			);
		},
	);

	server.registerTool(
		"memory_list",
		{
			title: "List project notes",
			description: "Lists this project's notes, newest first.",
			inputSchema: z.object({ scope: scope.optional() }),
		},
		async ({ scope }) => {
			const notes = memory.list(scope);
			return reply(notes.length > 0 ? format(notes) : "No note yet.");
		},
	);

	server.registerTool(
		"memory_delete",
		{
			title: "Delete a project note",
			description:
				"Deletes a note by its id (shown by memory_list and memory_search).",
			inputSchema: z.object({ id: z.string().min(1), scope }),
		},
		async ({ id, scope }) =>
			memory.delete(id, scope)
				? reply(`Note ${id} deleted.`)
				: failure(`No ${scope} note with id ${id}.`),
	);
}

/** Like Promise.all over items.map(work), but with at most `limit` tasks running at once. Keeps the order. */
async function mapWithConcurrency<T, R>(
	items: readonly T[],
	limit: number,
	work: (item: T) => Promise<R>,
): Promise<R[]> {
	const results: R[] = new Array(items.length);
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const index = next++;
			results[index] = await work(items[index] as T);
		}
	};
	await Promise.all(
		Array.from({ length: Math.min(limit, items.length) }, worker),
	);
	return results;
}
