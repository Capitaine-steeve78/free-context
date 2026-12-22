import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { CodeGraph, IndexReport } from "./code/graph.js";
import {
	MAX_NOTE_CHARS,
	type Memory,
	type MemoryScope,
} from "./core/memory.js";
import { problemLines } from "./core/output.js";
import { insideProject, projectRoot } from "./core/project.js";
import {
	buildProtectConfig,
	findRule,
	type ProtectConfig,
	readRefusal,
} from "./core/protect.js";
import {
	type ExecuteResult,
	execute,
	LANGUAGES,
	type Language,
} from "./core/sandbox.js";
import { Skills } from "./core/skills.js";
import { Stats } from "./core/stats.js";
import { type Embedder, OUTPUT_MEANING_PASSAGES, Store } from "./core/store.js";
import { formatChecks, runDoctor } from "./doctor.js";
import {
	installedVersion,
	readUpdateSettings,
	type UpdateResult,
	update,
} from "./update.js";
import { VERSION } from "./version.js";
import { crawlSite } from "./web/crawl.js";
import { type FetchedPage, fetchPage } from "./web/fetch.js";
import { extractTitle, htmlToText } from "./web/html.js";

export { VERSION } from "./version.js";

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
/** How long ctx_search waits for the vectors before answering with full-text search alone. */
const SEARCH_WAIT_MS = 5_000;
/**
 * Above this many passages still without a vector, ctx_search does not wait for them: at about
 * 0.7 s each on a laptop, they would not be ready within SEARCH_WAIT_MS anyway.
 */
const SEARCH_WAIT_PASSAGES = 5;

/** Rejects if `promise` takes longer than `ms`. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
	let timer: NodeJS.Timeout | undefined;
	const late = new Promise<never>((_, reject) => {
		timer = setTimeout(
			() => reject(new Error("still computing the vectors, try again later")),
			ms,
		);
	});
	return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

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
	/** Pause between two pages of ctx_crawl (tests set 0). */
	crawlDelayMs?: number;
	/**
	 * Shared team server (`serve --http`): only the tools that make sense on a remote machine.
	 * Running code needs the developer's files, so ctx_execute and ctx_batch_execute stay local;
	 * memory only offers the team scope, since every developer reaches the same files.
	 */
	shared?: boolean;
	/**
	 * Team server: the member making the request. Command outputs and texts they index are
	 * theirs alone; web pages are everyone's.
	 */
	user?: string;
	/**
	 * With `shared`: the caller is a Free-Context thin client. It runs the commands on the
	 * developer's machine and sends their outcome (`precomputed`); the server does the rest.
	 */
	thinClient?: boolean;
	/** With `shared`: the caller's account is an admin of the team server. */
	admin?: boolean;
	/** ctx_update's updater (tests replace it: no network). */
	update?: typeof update;
	/** Code graph (code_* tools). Needs the project's files, so not on the shared server. */
	code?: CodeGraph;
	/** Optional semantic search (FREE_CONTEXT_EMBEDDINGS). Without it, ctx_search is full-text only. */
	embedder?: Embedder | undefined;
}

/** Converts a fetched page to text and indexes it under its URL. */
function indexPage(
	store: Store,
	url: string,
	page: FetchedPage,
	ttlHours: number,
) {
	const isHtml = page.contentType.includes("html");
	const text = isHtml ? htmlToText(page.body) : page.body;
	const title = (isHtml ? extractTitle(page.body) : undefined) ?? url;
	// The source is the requested URL, so the cache check finds it next time.
	const { chunks } = store.index(url, `# ${title}\n\n${text}`, {
		ttlMs: ttlHours * 3_600_000,
	});
	return { title, text, chunks };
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
	const server = new McpServer({ name: "free-context", version: VERSION });
	if (deps.embedder) deps.store.embedInBackground(deps.embedder);

	if (!deps.shared || deps.thinClient) registerExecutionTools(server, deps);
	registerIndexTools(server, deps);
	if (deps.code && !deps.shared) registerCodeTools(server, deps.code);
	registerSkillTools(server, new Skills(deps.dataDir));
	if (deps.memory)
		registerMemoryTools(
			server,
			deps.memory,
			// On the shared server, personal notes are filed per team member (see shared/http.ts).
			deps.shared ? ["team", "personal"] : ["personal", "team"],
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
	// On a team server, it is the server's version and update, for its admins only.
	registerUpdateTool(server, deps);
	return server;
}

/** What the agent must do once a newer binary is installed but the old one still runs. */
const RESTART_NOTE =
	"The agent's application (Claude Code or another) must be restarted to use it. Tell the user, " +
	"finish the current work cleanly, then wait for their go-ahead before stopping: never stop or " +
	"restart it yourself.";
const SERVER_RESTART_NOTE =
	"The team server must be restarted to use it: its systemd service (install.sh) does it on its " +
	"own, otherwise restart free-context server. Tell the user. This machine and its agent are not changed.";

function registerUpdateTool(server: McpServer, deps: Deps): void {
	const { dataDir, shared } = deps;
	const runUpdate = deps.update ?? update;
	server.registerTool(
		"ctx_update",
		{
			title: "Free-Context version and update",
			description:
				"Shows the Free-Context version running, the one installed and the newest one of the user's channel. " +
				"With install: true, installs that newest official release (checked by SHA-256), if the user allows it.",
			inputSchema: z.object({
				install: z
					.boolean()
					.default(false)
					.describe(
						"Install the newest version. Only when the user asked for it.",
					),
			}),
		},
		async ({ install }) => {
			// Checked at each call, from the account of the request's token.
			if (shared && !deps.admin)
				return failure(
					"Only an admin of the team server can see its version and update it.",
				);
			const settings = readUpdateSettings(dataDir);
			if (install && !settings.agent)
				return failure(
					"The user does not let the agent install updates (update.json, agent: false): they can run free-context update.",
				);
			let result: UpdateResult;
			try {
				result = await runUpdate(dataDir, { checkOnly: !install });
			} catch (error) {
				return failure(
					`Update failed: ${error instanceof Error ? error.message : error}`,
				);
			}
			const installed = result.updated
				? (result.latest?.replace(/^v/, "") ?? installedVersion())
				: installedVersion();
			const lines = [
				...(shared ? ["The team server (not this machine):"] : []),
				`Running: ${VERSION}`,
				`Installed: ${installed}`,
				`Channel: ${settings.channel}, newest: ${result.latest ?? "unknown"}`,
				result.message,
			];
			if (installed !== VERSION)
				lines.push(shared ? SERVER_RESTART_NOTE : RESTART_NOTE);
			return reply(lines.join("\n"));
		},
	);
}

/** What running one command gave: its output, a Protect refusal, or a failure to start it. */
export type Outcome =
	{ result: ExecuteResult } | { refused: string } | { error: string };

const outcomeSchema = z.union([
	z.object({
		result: z.object({
			exitCode: z.number().int().nullable(),
			stdout: z.string(),
			stderr: z.string(),
			timedOut: z.boolean(),
			truncated: z.boolean(),
			durationMs: z.number(),
		}),
	}),
	z.object({ refused: z.string() }),
	z.object({ error: z.string() }),
]);

/** Checks Protect then runs the command on this machine. */
async function runHere(
	command: { language: Language; code: string },
	cwd: string | undefined,
	timeoutSeconds: number,
	protect: ProtectConfig,
): Promise<Outcome> {
	// ctx_execute must not be used to bypass the Protect rules of the agent's shell hook.
	if (command.language === "shell" || command.language === "powershell") {
		const refusal = protectRefusal(command.code, cwd ?? process.cwd(), protect);
		if (refusal) return { refused: refusal };
	}
	try {
		return {
			result: await execute({
				...command,
				timeoutMs: timeoutSeconds * 1000,
				...(cwd === undefined ? {} : { cwd }),
			}),
		};
	} catch (error) {
		return { error: error instanceof Error ? error.message : String(error) };
	}
}

function registerExecutionTools(server: McpServer, deps: Deps): void {
	const { stats, store } = deps;
	const protect = deps.protect ?? buildProtectConfig(undefined, undefined);
	// Thin clients run the commands themselves and send what happened.
	const precomputed = (schema: z.ZodType) =>
		deps.thinClient
			? {
					precomputed: schema.describe("Filled in by the Free-Context client."),
				}
			: {};
	server.registerTool(
		"ctx_execute",
		{
			title: "Run code",
			description:
				"Runs a script in a separate subprocess that sees only its temporary folder and the project, " +
				"without network unless the user allowed it. A small output is returned as-is; " +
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
						"Working directory, inside the project. Default: an empty temporary directory.",
					),
				timeout_seconds: z.number().positive().max(600).default(30),
				...precomputed(outcomeSchema),
			}),
		},
		async ({ language, code, intent, cwd, timeout_seconds, precomputed }) => {
			const outcome =
				(precomputed as Outcome | undefined) ??
				(deps.thinClient
					? {
							error:
								"This server cannot run code: use the Free-Context client.",
						}
					: await runHere({ language, code }, cwd, timeout_seconds, protect));
			if ("refused" in outcome) return failure(outcome.refused);
			if ("error" in outcome)
				return failure(`Execution failed: ${outcome.error}`);
			const { result } = outcome;

			const output = formatOutput(result);
			const outputBytes = Buffer.byteLength(output);
			let answer = output;
			if (outputBytes > INLINE_LIMIT_BYTES) {
				const source = `exec-${new Date().toISOString()}`;
				store.index(source, output, {
					ttlMs: EXEC_OUTPUT_TTL_MS,
					owner: deps.user,
					meaningPassages: OUTPUT_MEANING_PASSAGES,
				});
				answer = `${output.slice(0, PREVIEW_CHARS)}\n…\n\nOutput of ${outputBytes} bytes indexed under '${source}'. Search it with ctx_search.`;
				if (intent) {
					const passages = store.search(
						intent,
						3,
						undefined,
						source,
						deps.user,
					);
					if (passages.length > 0)
						answer += `\n\nPassages related to '${intent}':\n\n${passages.map((p) => p.body).join("\n\n---\n\n")}`;
				}
				// The intent's words do not always appear in the line that matters ("why did it
				// crash" vs a Traceback): lines that look like a problem are always shown.
				const problems = problemLines(output).filter(
					(line) => !answer.includes(line),
				);
				if (problems.length > 0)
					answer += `\n\nLines that look like problems:\n${problems.join("\n")}`;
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
						"Working directory for every command, inside the project. Default: a temporary directory each.",
					),
				timeout_seconds: z
					.number()
					.positive()
					.max(600)
					.default(30)
					.describe("Per command."),
				...precomputed(z.array(outcomeSchema)),
			}),
		},
		async ({ commands, queries, cwd, timeout_seconds, precomputed }) => {
			const given = precomputed as Outcome[] | undefined;
			if (deps.thinClient && given?.length !== commands.length)
				return failure(
					"This server cannot run code: use the Free-Context client.",
				);
			// One prefix per batch, so the queries only look at this batch's outputs.
			const batch = `batch-${new Date().toISOString()}`;

			const summaries = await mapWithConcurrency(
				commands,
				BATCH_CONCURRENCY,
				async ({ label, language, code }, index) => {
					const outcome =
						given?.[index] ??
						(await runHere({ language, code }, cwd, timeout_seconds, protect));
					if ("refused" in outcome)
						return {
							line: `- ${label}: refused. ${outcome.refused}`,
							rawBytes: 0,
						};
					if ("error" in outcome)
						return {
							line: `- ${label}: could not run (${outcome.error})`,
							rawBytes: 0,
						};
					const { result } = outcome;
					const output = formatOutput(result);
					const { chunks } = store.index(`${batch}:${label}`, output, {
						ttlMs: EXEC_OUTPUT_TTL_MS,
						owner: deps.user,
						meaningPassages: OUTPUT_MEANING_PASSAGES,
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
				},
			);

			const sections = ["Commands:", ...summaries.map((s) => s.line)];
			for (const query of queries) {
				const passages = store.search(
					query,
					3,
					undefined,
					`${batch}:`,
					deps.user,
				);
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

function registerSkillTools(server: McpServer, skills: Skills): void {
	// The list goes in the description, so the agent knows when a skill fits without a call.
	const enabled = skills.list().filter((s) => s.enabled);
	const catalog = enabled.length
		? ` Available now: ${enabled.map((s) => `${s.name} (${s.description})`).join("; ")}.`
		: "";
	server.registerTool(
		"skill_list",
		{
			title: "List the team's skills",
			description:
				"Lists the team's skills: instructions for recurring tasks (deploying, reviewing, writing a release…), " +
				"with when to use each. Read one with skill_read when the task matches.",
			inputSchema: z.object({}),
		},
		async () => {
			const list = skills.list().filter((s) => s.enabled);
			return reply(
				list.length
					? list.map((s) => `${s.name}: ${s.description}`).join("\n")
					: "No skill yet. They are added in the dashboard (Skills tab).",
			);
		},
	);
	server.registerTool(
		"skill_read",
		{
			title: "Read a team skill",
			description: `Returns the full instructions of one of the team's skills, and the list of its other files. Use it when the task matches the skill's description; read one of its files (file) only when the instructions call for it.${catalog}`,
			inputSchema: z.object({
				name: z.string().min(1).describe("Skill name, from skill_list."),
				file: z
					.string()
					.optional()
					.describe(
						"A file of the skill, as listed under its instructions (e.g. references/api.md). Leave out for the instructions.",
					),
			}),
		},
		async ({ name, file }) => {
			const known = skills.list().find((s) => s.name === name && s.enabled);
			const text = known ? skills.read(name) : undefined;
			if (text === undefined)
				return failure(`No enabled skill named "${name}". See skill_list.`);
			if (file !== undefined) {
				const content = skills.readFile(name, file);
				return content === undefined
					? failure(`The skill ${name} has no file "${file}".`)
					: reply(content);
			}
			const files = skills.files(name);
			return reply(
				files.length
					? `${text}\n\n---\nFiles of this skill (read one with skill_read and file, only when needed):\n${files.map((f) => `- ${f.path} (${f.bytes} bytes)`).join("\n")}`
					: text,
			);
		},
	);
}

function registerCodeTools(server: McpServer, code: CodeGraph): void {
	const cwd = z
		.string()
		.optional()
		.describe(
			"Folder inside the project. Default: the project (the folder the agent was started in).",
		);
	server.registerTool(
		"code_context",
		{
			title: "Callers and callees of a symbol",
			description:
				"Answers structural questions without reading whole files: where a function, class or method " +
				"is defined, who uses it, what it uses, and what its file imports. Give a name or Class.method. " +
				"Indexes the project first (only changed files after the first time). TypeScript and JavaScript.",
			inputSchema: z.object({
				symbol: z
					.string()
					.min(1)
					.describe("Function, class or method: `name` or `Class.method`."),
				cwd,
			}),
		},
		async ({ symbol, cwd }) =>
			reply(await indexed(cwd, (root) => code.context(root, symbol))),
	);

	server.registerTool(
		"code_impact",
		{
			title: "What a change may affect",
			description:
				"Before changing a function, class or method: lists its users, their users, and so on (by level), " +
				"with the files involved. Only certain links are followed; uses that could not be linked are counted. " +
				"Give a name or Class.method. TypeScript and JavaScript.",
			inputSchema: z.object({
				symbol: z
					.string()
					.min(1)
					.describe("Function, class or method: `name` or `Class.method`."),
				depth: z
					.number()
					.int()
					.min(1)
					.max(10)
					.default(3)
					.describe("How many levels of users to follow."),
				cwd,
			}),
		},
		async ({ symbol, depth, cwd }) =>
			reply(await indexed(cwd, (root) => code.impact(root, symbol, depth))),
	);

	server.registerTool(
		"code_search",
		{
			title: "Find symbols in the code",
			description:
				"Finds functions, classes, methods, interfaces and types whose name, class or file contains all " +
				"the given words (e.g. `protect refusal` finds protectRefusal). Returns where each one is, " +
				"without reading the files.",
			inputSchema: z.object({
				query: z.string().min(1).describe("Words of the name, class or file."),
				cwd,
			}),
		},
		async ({ query, cwd }) =>
			reply(await indexed(cwd, (root) => code.search(root, query))),
	);

	server.registerTool(
		"code_changes",
		{
			title: "Impact of the current changes",
			description:
				"Before committing or reviewing: lists the functions, classes and methods touched by the uncommitted " +
				"changes (git diff, untracked files included), then what uses them, level by level. " +
				"Give `base` (a branch, tag or commit) to compare with it instead of HEAD.",
			inputSchema: z.object({
				base: z
					.string()
					.min(1)
					.default("HEAD")
					.describe("Revision to compare with, e.g. main. Default: HEAD."),
				depth: z
					.number()
					.int()
					.min(1)
					.max(10)
					.default(2)
					.describe("How many levels of users to follow."),
				cwd,
			}),
		},
		async ({ base, depth, cwd }) => {
			const root = insideProject(cwd ?? ".");
			const report = await code.index(root);
			return reply(noteOf(report) + (await code.changes(root, base, depth)));
		},
	);

	/** Brings the project's graph up to date, then answers; says when files were (re)read. */
	async function indexed(
		folder: string | undefined,
		answer: (root: string) => string,
	): Promise<string> {
		const root = insideProject(folder ?? ".");
		return noteOf(await code.index(root)) + answer(root);
	}

	function noteOf(report: IndexReport): string {
		return report.changed > 0 || report.removed > 0
			? `(indexed ${report.changed} changed file${report.changed === 1 ? "" : "s"} of ${report.files} in ${report.ms} ms)\n\n`
			: "";
	}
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
			// The server's files are not the developer's: the Free-Context client reads the file
			// on the developer's machine and sends its content instead.
			if (path !== undefined && deps.shared)
				return failure(
					"This server cannot read files: give `content`, or use the Free-Context client, which reads the file on your machine.",
				);
			if (path !== undefined) {
				const refusal = readRefusal(
					path,
					projectRoot(),
					deps.protect ?? buildProtectConfig(undefined, undefined),
				);
				if (refusal) return failure(refusal);
			}
			let text: string;
			try {
				// Only files of the project: the agent's path, or a link in the project, must not
				// reach a file the sandbox hides (a key in ~/.ssh…).
				text =
					content ?? (await readFile(insideProject(path as string), "utf8"));
			} catch (error) {
				return failure(
					`Read failed: ${error instanceof Error ? error.message : error}`,
				);
			}
			const { chunks } = store.index(source, text, {
				...(ttl_hours === undefined ? {} : { ttlMs: ttl_hours * 3_600_000 }),
				owner: deps.user,
			});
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
			const { title, text, chunks } = indexPage(store, url, page, ttl_hours);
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
		"ctx_crawl",
		{
			title: "Crawl and index a documentation site",
			description:
				"Indexes the pages of a site (a library's docs, an API reference) without returning them: " +
				"from its sitemap.xml, or by following links from the start URL, on the same site and under " +
				"the start URL's folder. Respects robots.txt and fetches one page at a time. Returns a short " +
				"report; then use ctx_search. Running it again only fetches the pages not indexed yet.",
			inputSchema: z.object({
				url: z
					.string()
					.url()
					.describe("Start page, e.g. https://example.com/docs/"),
				max_pages: z.number().int().min(1).max(500).default(50),
				max_depth: z
					.number()
					.int()
					.min(0)
					.max(10)
					.default(3)
					.describe("Link hops from the start page (ignored with a sitemap)."),
				path_prefix: z
					.string()
					.startsWith("/")
					.optional()
					.describe(
						"Only pages under this path. Default: the start URL's folder.",
					),
				ttl_hours: z.number().positive().default(24),
			}),
		},
		async ({ url, max_pages, max_depth, path_prefix, ttl_hours }) => {
			let bytes = 0;
			const titles: string[] = [];
			let chunkCount = 0;
			const report = await crawlSite(
				url,
				{
					maxPages: max_pages,
					maxDepth: max_depth,
					pathPrefix: path_prefix,
					isIndexed: (page) => store.hasSource(page),
					onPage: (pageUrl, page) => {
						bytes += Buffer.byteLength(page.body);
						const { title, chunks } = indexPage(
							store,
							pageUrl,
							page,
							ttl_hours,
						);
						chunkCount += chunks;
						titles.push(title);
					},
					...(deps.crawlDelayMs === undefined
						? {}
						: { delayMs: deps.crawlDelayMs }),
				},
				deps.fetchPage ?? fetchPage,
			);
			const answer = [
				`Indexed ${report.indexed.length} page(s) (${chunkCount} chunks) found through the ${report.source === "sitemap" ? "sitemap" : "links"}` +
					(report.alreadyIndexed
						? `; ${report.alreadyIndexed} already indexed`
						: "") +
					(report.failed.length ? `; ${report.failed.length} failed` : "") +
					".",
				...(report.stoppedBy === "max_pages"
					? [`Stopped at max_pages (${max_pages}): run it again to fetch more.`]
					: report.stoppedBy
						? ["Stopped at the time limit (5 minutes): run it again to go on."]
						: []),
				...(titles.length
					? ["Pages:", ...titles.slice(0, 10).map((t) => `- ${t}`)]
					: []),
				...(titles.length > 10 ? [`- ... and ${titles.length - 10} more`] : []),
				...report.failed
					.slice(0, 5)
					.map((f) => `Failed: ${f.url}: ${f.reason}`),
				"Search them with ctx_search.",
			].join("\n");
			stats.record("ctx_crawl", bytes, Buffer.byteLength(answer));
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
					.describe(
						"Keywords or identifiers to search for, in the language of the indexed text " +
							"(full-text search matches its exact words; when unsure, write the query in English).",
					),
				limit: z
					.number()
					.int()
					.min(1)
					.max(20)
					.default(5)
					.describe("Maximum number of passages."),
				source: z
					.string()
					.optional()
					.describe(
						"Only search sources whose name starts with this, e.g. the name given when an output was indexed.",
					),
			}),
		},
		async ({ query, limit, source }) => {
			let semantic: { model: string; vector: Float32Array } | undefined;
			let note = "";
			if (deps.embedder) {
				// Passages are embedded in the background since they were indexed: a short wait for
				// the last ones, then the search goes on with the vectors that are ready.
				try {
					const waiting = store.pendingVectors(deps.embedder.model);
					if (waiting <= SEARCH_WAIT_PASSAGES)
						await withTimeout(store.embedded(), SEARCH_WAIT_MS).catch(() => {});
					else
						note = `\n\n(${waiting} recent passages are still being read for their meaning: until then they are found by their words.)`;
					const [vector] = await withTimeout(
						deps.embedder.embed([query], "query"),
						SEARCH_WAIT_MS,
					);
					if (vector) semantic = { model: deps.embedder.model, vector };
				} catch (error) {
					// The embedding server being down must not break search: fall back to full-text.
					note = `\n\n(Semantic search unavailable, full-text only: ${error instanceof Error ? error.message : error})`;
				}
			}
			const results = store.search(query, limit, semantic, source, deps.user);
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
export function protectRefusal(
	code: string,
	cwd: string,
	config: ProtectConfig,
): string | undefined {
	const match = findRule({ kind: "shell", command: code }, cwd, config);
	if (!match || match.rule.action === "allow" || match.audit) return undefined;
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
				(scopes[0] === "personal"
					? "Scope `team` is stored in the project (.free-context/memory.jsonl) to be committed and shared; `personal` stays on this machine. "
					: "Notes are stored on your team's shared server: `team` notes are seen by the whole team, `personal` ones only by you. ") +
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
	work: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
	const results: R[] = new Array(items.length);
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const index = next++;
			results[index] = await work(items[index] as T, index);
		}
	};
	await Promise.all(
		Array.from({ length: Math.min(limit, items.length) }, worker),
	);
	return results;
}
