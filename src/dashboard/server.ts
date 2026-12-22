// "Insight" dashboard: a small local web server to see and manage Free-Context.
// It listens on 127.0.0.1 by default; to open it to other machines, a token is mandatory.
// Every change (POST, PUT, DELETE) also needs the page's write key, so another website open
// in the same browser cannot change anything (CSRF).
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { Server as HttpsServer } from "node:https";
import { join } from "node:path";
import { z } from "zod";
import { readAsset } from "../assets.js";
import { CodeGraph } from "../code/graph.js";
import { SANDBOX_FILE, sandboxFileSchema } from "../core/isolation.js";
import { listPersonalNotes, Memory } from "../core/memory.js";
import { DEFAULT_RULES, protectFileSchema } from "../core/protect.js";
import { Skills } from "../core/skills.js";
import { Store } from "../core/store.js";
import { embeddingsFileSchema } from "../embeddings/ollama.js";
import {
	changedPrices,
	loadPrices,
	type PriceTable,
	shippedPrices,
} from "../gateway/activity.js";
import {
	ACCOUNT_NAME,
	gatewayConfigSchema,
	UserStore,
} from "../gateway/team.js";
import { remoteFileSchema } from "../shared/remote.js";
import { serveHttp, type TlsFiles } from "../shared/tls.js";
import {
	compareVersions,
	readUpdateSettings,
	UPDATE_FILE,
	type UpdateResult,
	update,
	updateFileSchema,
} from "../update.js";
import { VERSION } from "../version.js";
import { WEB_FILE, webFileSchema } from "../web/browser.js";
import { readOverview } from "./data.js";
import { FR } from "./i18n/fr.js";
import { DASHBOARD_HTML } from "./page.js";

export interface DashboardOptions {
	dataDir: string;
	/** If set, every request must carry it (?token=… or Authorization: Bearer …). */
	token?: string;
	/** Certificate files: HTTPS instead of HTTP. */
	tls?: TlsFiles | undefined;
}

/** Header that carries the write key embedded in the page. */
export const WRITE_KEY_HEADER = "x-free-context-write-key";
/** Largest request body accepted (a settings file is a few KB). */
const MAX_BODY_BYTES = 1_000_000;

/** Settings files editable from the dashboard, each with the check it must pass before being saved. */
export const CONFIG_FILES = {
	protect: {
		file: "protect.json",
		schema: protectFileSchema,
		appliesWhen:
			"Hooks: at the next agent action. MCP server: at its next start.",
	},
	gateway: {
		file: "gateway.json",
		schema: gatewayConfigSchema,
		appliesWhen: "At the next gateway start.",
	},
	prices: {
		file: "prices.json",
		schema: z.record(
			z.string(),
			z.object({
				input: z.number().nonnegative(),
				output: z.number().nonnegative(),
				cacheRead: z.number().nonnegative().optional(),
				cacheWrite: z.number().nonnegative().optional(),
				cacheWrite1h: z.number().nonnegative().optional(),
				longPrompt: z
					.object({
						over: z.number().int().positive(),
						input: z.number().nonnegative(),
						output: z.number().nonnegative(),
						cacheRead: z.number().nonnegative().optional(),
						cacheWrite: z.number().nonnegative().optional(),
						cacheWrite1h: z.number().nonnegative().optional(),
					})
					.optional(),
			}),
		),
		appliesWhen: "At the next gateway start.",
	},
	sandbox: {
		file: SANDBOX_FILE,
		schema: sandboxFileSchema,
		appliesWhen: "At the next ctx_execute.",
	},
	remote: {
		file: "remote.json",
		schema: remoteFileSchema,
		appliesWhen: "At once, on the shared server.",
	},
	update: {
		file: UPDATE_FILE,
		schema: updateFileSchema,
		appliesWhen: "At the next daily check (when the MCP server starts).",
	},
	web: {
		file: WEB_FILE,
		schema: webFileSchema,
		appliesWhen:
			"At once, on the shared team server (not on this machine's MCP server).",
	},
	embeddings: {
		file: "embeddings.json",
		schema: embeddingsFileSchema,
		appliesWhen:
			"At the next MCP server start. FREE_CONTEXT_* variables, if set, win.",
	},
} as const;

/** The prices in use, as text; the person's file as it is when it cannot be read. */
function pricesText(file: string): string {
	try {
		return `${JSON.stringify(loadPrices(file), null, "\t")}\n`;
	} catch {
		return readFileSync(file, "utf8");
	}
}

/** Either a new text (and optionally its state), or only a new state. */
const skillBodySchema = z.object({
	content: z.string().optional(),
	enabled: z.boolean().optional(),
});

const teamMemberSchema = z.object({
	name: z
		.string()
		.regex(
			ACCOUNT_NAME,
			"letters, digits, '.', '_' or '-', starting and ending with a letter or digit, at most 64",
		),
	admin: z.boolean().default(false),
});

/** An error whose message is safe to show to the user, with its HTTP status. */
class HttpError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
	}
}

/** Opened on first use, then kept: the dashboard may never show the Code tab. */
const graphs = new Map<string, CodeGraph>();
function codeGraph(dataDir: string): CodeGraph {
	let graph = graphs.get(dataDir);
	if (!graph) {
		graph = new CodeGraph(join(dataDir, "index.sqlite"));
		graphs.set(dataDir, graph);
	}
	return graph;
}

/**
 * The update shown at the bottom of every tab: the last check, and the install running in the
 * background with how much has arrived. One per data folder.
 */
interface UpdateJob {
	version: string;
	/** A newer version can be installed from here. */
	available: boolean;
	running: boolean;
	/** 0 to 100 while the binary downloads; null when its size is unknown. */
	percent: number | null;
	result?: UpdateResult;
	error?: string | undefined;
	checkedAt?: number;
}
const updates = new Map<string, UpdateJob>();
const CHECK_EVERY_MS = 60 * 60 * 1000; // GitHub allows 60 unauthenticated calls an hour

async function checkUpdate(dataDir: string, job: UpdateJob): Promise<void> {
	job.checkedAt = Date.now();
	try {
		job.result = await update(dataDir, { checkOnly: true });
		job.error = undefined;
		job.available =
			job.result.latest !== undefined &&
			compareVersions(job.result.latest, VERSION) > 0 &&
			job.result.message.includes("is available");
	} catch (error) {
		job.error = error instanceof Error ? error.message : String(error);
	}
}

function installUpdate(dataDir: string, job: UpdateJob): void {
	if (job.running) return;
	Object.assign(job, { running: true, percent: 0, error: undefined });
	update(dataDir, {
		onProgress: (received, total) => {
			job.percent = total ? Math.floor((100 * received) / total) : null;
		},
	})
		.then((result) => {
			job.result = result;
			if (result.updated) job.available = false;
		})
		.catch((error: unknown) => {
			job.error = error instanceof Error ? error.message : String(error);
		})
		.finally(() => {
			job.running = false;
		});
}

export function isLoopback(host: string): boolean {
	return host === "127.0.0.1" || host === "::1" || host === "localhost";
}

export function createDashboard(
	options: DashboardOptions,
): Server | HttpsServer {
	// New at each start: only the page served by this process knows it.
	const writeKey = randomBytes(24).toString("base64url");
	const page = DASHBOARD_HTML.replace("{{WRITE_KEY}}", writeKey)
		.replace("{{FONT}}", readAsset("jetbrains-mono.woff2").toString("base64"))
		// < escaped: a text can never close the script it sits in.
		.replace(
			"{{STRINGS}}",
			JSON.stringify({ fr: FR }).replaceAll("<", "\\u003c"),
		);

	return serveHttp((req, res) => {
		handle(req, res, options, writeKey, page).catch((error: unknown) => {
			const status = error instanceof HttpError ? error.status : 500;
			const message =
				error instanceof z.ZodError
					? z.prettifyError(error)
					: error instanceof Error
						? error.message
						: String(error);
			send(res, error instanceof z.ZodError ? 400 : status, {
				error: message,
			});
		});
	}, options.tls);
}

async function handle(
	req: IncomingMessage,
	res: ServerResponse,
	options: DashboardOptions,
	writeKey: string,
	page: string,
): Promise<void> {
	if (options.token && !sameSecret(bearerOrQuery(req), options.token))
		throw new HttpError(401, "Missing or wrong token.");
	// Without a token the dashboard is local only. Checking the Host header stops a website
	// whose domain name points to 127.0.0.1 (DNS rebinding) from reading the page.
	if (!options.token && !isLoopback(hostname(req.headers.host)))
		throw new HttpError(403, "Unexpected Host header.");

	const method = req.method ?? "GET";
	if (method !== "GET") {
		if (!sameSecret(header(req, WRITE_KEY_HEADER), writeKey))
			throw new HttpError(403, "Missing or wrong write key: reload the page.");
	}

	const url = new URL(req.url ?? "/", "http://dashboard");
	const path = url.pathname;
	const { dataDir } = options;

	if (method === "GET" && path === "/") {
		res
			.writeHead(200, {
				"content-type": "text/html; charset=utf-8",
				// The page loads nothing from outside, so it can forbid it outright.
				"content-security-policy":
					"default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; frame-ancestors 'none'",
				"referrer-policy": "no-referrer",
			})
			.end(page);
		return;
	}
	if (method === "GET" && path === "/api/overview")
		return send(res, 200, readOverview(dataDir));

	// --- Updates: the version, a check, and the install of a newer one (Settings tab) ---
	if (method === "GET" && path === "/api/version")
		return send(res, 200, { version: VERSION, ...readUpdateSettings(dataDir) });
	if (path === "/api/update") {
		let job = updates.get(dataDir);
		if (!job) {
			job = {
				version: VERSION,
				available: false,
				running: false,
				percent: null,
			};
			updates.set(dataDir, job);
		}
		if (method === "POST") {
			const { checkOnly } = z
				.object({ checkOnly: z.boolean().default(false) })
				.parse(await readBody(req));
			// The install goes on in the background: the page asks how far it is.
			if (checkOnly) await checkUpdate(dataDir, job);
			else installUpdate(dataDir, job);
		} else if (
			method === "GET" &&
			!job.running &&
			Date.now() - (job.checkedAt ?? 0) > CHECK_EVERY_MS
		)
			await checkUpdate(dataDir, job);
		return send(res, 200, job);
	}

	// --- Code graph (read only: indexing happens when the agent uses the code_* tools) ---
	if (method === "GET" && path === "/api/code")
		return send(res, 200, codeGraph(dataDir).projects());
	if (method === "GET" && path === "/api/code/search") {
		const root = url.searchParams.get("root") ?? "";
		const query = url.searchParams.get("q") ?? "";
		return send(res, 200, codeGraph(dataDir).searchSymbols(root, query, 50));
	}

	// --- Settings files ---
	const config = /^\/api\/config\/(\w+)$/.exec(path)?.[1];
	if (config !== undefined) {
		if (!Object.hasOwn(CONFIG_FILES, config))
			throw new HttpError(404, "Unknown settings file.");
		const { file, schema, appliesWhen } =
			CONFIG_FILES[config as keyof typeof CONFIG_FILES];
		const fullPath = join(dataDir, file);
		if (method === "GET") {
			return send(res, 200, {
				file: fullPath,
				// The raw text, so a broken file can still be seen and fixed. Prices: the shipped ones
				// with the person's on top.
				content:
					config === "prices"
						? pricesText(fullPath)
						: existsSync(fullPath)
							? readFileSync(fullPath, "utf8")
							: null,
				appliesWhen,
				// What the page builds its form from: field types, choices, limits and defaults.
				schema: z.toJSONSchema(schema, { io: "input" }),
				...(config === "protect" ? { defaultRules: DEFAULT_RULES } : {}),
				// Prices: the shipped ones, to mark the person's changes and go back to them.
				...(config === "prices" ? { shipped: shippedPrices() } : {}),
			});
		}
		if (method === "PUT") {
			const body = await readBody(req);
			schema.parse(body); // throws a readable error if invalid: nothing is written
			// Prices: only those that differ from the shipped ones, so a new version brings its own.
			const saved =
				config === "prices" ? changedPrices(body as PriceTable) : body;
			// Written to a temporary file then renamed, so a reader never sees half a file.
			writeFileSync(
				`${fullPath}.tmp`,
				`${JSON.stringify(saved, null, "\t")}\n`,
			);
			renameSync(`${fullPath}.tmp`, fullPath);
			return send(res, 200, { saved: fullPath, appliesWhen });
		}
	}

	// --- Gateway accounts ---
	if (path === "/api/team" || path.startsWith("/api/team/")) {
		const users = new UserStore(join(dataDir, "gateway.sqlite"));
		try {
			if (method === "GET" && path === "/api/team")
				return send(res, 200, users.list());
			if (method === "POST" && path === "/api/team") {
				const { name, admin } = teamMemberSchema.parse(await readBody(req));
				if (users.list().some((u) => u.name === name))
					throw new HttpError(409, `"${name}" already exists.`);
				// The token is only shown once: it is stored as a hash.
				return send(res, 201, {
					name,
					token: users.add(name, admin ? "admin" : "member"),
				});
			}
			if (method === "DELETE") {
				const name = decodeURIComponent(path.slice("/api/team/".length));
				if (!users.remove(name))
					throw new HttpError(404, `No account named "${name}".`);
				return send(res, 200, { removed: name });
			}
		} finally {
			users.close();
		}
	}

	// --- Personal memory notes (team notes live in each project's repository) ---
	// --- Team skills ---
	if (path === "/api/skills" && method === "GET")
		return send(res, 200, new Skills(dataDir).list());
	// A file beside a skill's SKILL.md: /api/skills/<name>/files/<path>.
	const skillFile = /^\/api\/skills\/([^/]+)\/files\/(.+)$/.exec(path);
	if (skillFile) {
		const skills = new Skills(dataDir);
		const name = decodeURIComponent(skillFile[1] ?? "");
		const file = decodeURIComponent(skillFile[2] ?? "");
		if (method === "GET") {
			const content = skills.readFile(name, file);
			if (content === undefined)
				throw new HttpError(404, `The skill ${name} has no file "${file}".`);
			return send(res, 200, { path: file, content });
		}
		if (method === "PUT") {
			const { content } = z
				.object({ content: z.string() })
				.parse(await readBody(req));
			try {
				skills.saveFile(name, file, content);
			} catch (error) {
				throw new HttpError(
					400,
					error instanceof Error ? error.message : String(error),
				);
			}
			return send(res, 200, { saved: file });
		}
		if (method === "DELETE") {
			if (!skills.deleteFile(name, file))
				throw new HttpError(404, `The skill ${name} has no file "${file}".`);
			return send(res, 200, { deleted: file });
		}
	}
	if (path.startsWith("/api/skills/")) {
		const skills = new Skills(dataDir);
		const name = decodeURIComponent(path.slice("/api/skills/".length));
		if (method === "GET") {
			const content = skills.read(name);
			if (content === undefined)
				throw new HttpError(404, `No skill named "${name}".`);
			return send(res, 200, { name, content, files: skills.files(name) });
		}
		if (method === "PUT") {
			const { content, enabled } = skillBodySchema.parse(await readBody(req));
			try {
				if (content === undefined) {
					if (skills.read(name) === undefined)
						throw new HttpError(404, `No skill named "${name}".`);
					skills.setEnabled(name, enabled ?? true);
				} else skills.save(name, content, enabled ?? true);
			} catch (error) {
				if (error instanceof HttpError) throw error;
				throw new HttpError(
					400,
					error instanceof Error ? error.message : String(error),
				);
			}
			return send(res, 200, { saved: name });
		}
		if (method === "DELETE") {
			if (!skills.delete(name))
				throw new HttpError(404, `No skill named "${name}".`);
			return send(res, 200, { deleted: name });
		}
	}

	if (method === "GET" && path === "/api/memory")
		return send(res, 200, listPersonalNotes(dataDir));
	if (method === "DELETE" && path.startsWith("/api/memory/")) {
		const id = decodeURIComponent(path.slice("/api/memory/".length));
		const note = listPersonalNotes(dataDir).find((n) => n.id === id);
		if (!note || !new Memory(dataDir, note.project).delete(id, "personal"))
			throw new HttpError(404, `No personal note with id ${id}.`);
		return send(res, 200, { removed: id });
	}

	// --- Indexed sources (labels contain ':' and '/', so it is a query parameter) ---
	if (method === "DELETE" && path === "/api/sources") {
		const label = url.searchParams.get("label") ?? "";
		const store = new Store(join(dataDir, "index.sqlite"));
		try {
			if (!store.deleteSource(label))
				throw new HttpError(404, `No source named "${label}".`);
		} finally {
			store.close();
		}
		return send(res, 200, { removed: label });
	}

	throw new HttpError(404, "Not found.");
}

function send(res: ServerResponse, status: number, body: unknown): void {
	res
		.writeHead(status, {
			"content-type": "application/json",
			"cache-control": "no-store",
		})
		.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<unknown> {
	// JSON only: a form posted by another website cannot send this content type without CORS approval.
	if (!header(req, "content-type").startsWith("application/json"))
		throw new HttpError(415, "Send JSON.");
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of req as AsyncIterable<Buffer>) {
		size += chunk.length;
		if (size > MAX_BODY_BYTES) throw new HttpError(413, "Body too large.");
		chunks.push(chunk);
	}
	try {
		return JSON.parse(Buffer.concat(chunks).toString("utf8"));
	} catch {
		throw new HttpError(400, "The body is not valid JSON.");
	}
}

function header(req: IncomingMessage, name: string): string {
	const value = req.headers[name];
	return (Array.isArray(value) ? value[0] : value) ?? "";
}

/** The name in a Host header, without the port. */
export function hostname(host: string | undefined): string {
	if (!host) return "";
	// "[::1]:8788" → "::1", "localhost:8788" → "localhost"
	return host.startsWith("[")
		? host.slice(1, host.indexOf("]"))
		: (host.split(":")[0] ?? "");
}

function bearerOrQuery(req: IncomingMessage): string {
	return (
		req.headers.authorization?.replace(/^Bearer\s+/i, "") ??
		new URL(req.url ?? "/", "http://dashboard").searchParams.get("token") ??
		""
	);
}

/** Constant-time comparison, so a secret cannot be guessed from response times. */
function sameSecret(given: string, expected: string): boolean {
	const a = Buffer.from(given);
	const b = Buffer.from(expected);
	return a.length === b.length && timingSafeEqual(a, b);
}
