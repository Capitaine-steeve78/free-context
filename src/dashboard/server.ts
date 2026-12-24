// "Insight" dashboard: a small local web server to see and manage Free-Context.
// It listens on 127.0.0.1 by default; to open it to other machines, one must sign in: with the
// machine's token, or on a team server with one's own team token, whose role decides the rights.
// On a light client of a team server, it shows the server's data, read with the client's token.
// Every change (POST, PUT, DELETE) also needs the page's write key, so another website open
// in the same browser cannot change anything (CSRF).

import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, renameSync } from "node:fs";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { Server as HttpsServer } from "node:https";
import { arch, type as osType, version as osVersion, release } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { builtFrom, isStandalone, programPath, readAsset } from "../assets.js";
import type { RemoteConfig } from "../client/config.js";
import { CodeGraph } from "../code/graph.js";
import { CHAT_FILE, Chat, chatFileSchema } from "../core/chat.js";
import { readSettings, writeJson } from "../core/config.js";
import { DEV_FILE, devFileSchema } from "../core/debug.js";
import { errorMessage } from "../core/errors.js";
import { SANDBOX_FILE, sandboxFileSchema } from "../core/isolation.js";
import { forgetImported, importJournal, readJournal } from "../core/journal.js";
import { listPersonalNotes, Memory } from "../core/memory.js";
import { DEFAULT_RULES, protectFileSchema } from "../core/protect.js";
import {
	modelCores,
	RESOURCES_FILE,
	resourcesFileSchema,
} from "../core/resources.js";
import { SESSION_FILE, sessionFileSchema } from "../core/session-settings.js";
import { readSkillZip } from "../core/skill-zip.js";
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
	type Role,
	UserStore,
} from "../gateway/team.js";
import { Market } from "../market/market.js";
import { readLimited } from "../shared/body.js";
import {
	hostname,
	isLoopback,
	REMOTE_FILE,
	remoteFileSchema,
} from "../shared/remote.js";
import { serveHttp, type TlsFiles } from "../shared/tls.js";
import {
	installedVersion,
	readUpdateSettings,
	UPDATE_FILE,
	type UpdateResult,
	update,
	updateFileSchema,
} from "../update.js";
import { hasKnownFlaw, updateAlert } from "../update-watch.js";
import { VERSION } from "../version.js";
import { readVersions, restoreVersion } from "../versions.js";
import { WEB_FILE, webFileSchema } from "../web/browser.js";
import { readContextUse } from "./context-use.js";
import { readOverview } from "./data.js";
import { FR } from "./i18n/fr.js";
import { DASHBOARD_HTML } from "./page.js";
import { restartState, type Sessions } from "./restart.js";

export interface DashboardOptions {
	dataDir: string;
	/** This machine's dashboard beyond 127.0.0.1: whoever signs in with this token has every right. */
	token?: string;
	/** A team server's dashboard: each person signs in with their own team token and its role. */
	users?: UserStore;
	/**
	 * This machine is a light client: the data shown is the team server's, read with its token.
	 * Signing in is then needed: with that token, or the one-use link below.
	 */
	remote?: RemoteConfig;
	/** A code that signs in once, as `/?token=<code>`: the link `free-context dashboard` opens. */
	once?: string;
	/** Those already signed in, when the dashboard restarts (restart.ts); filled as others do. */
	sessions?: Sessions;
	/** Certificate files: HTTPS instead of HTTP. */
	tls?: TlsFiles | undefined;
}

/** A team account asking. Its role is read again at each request. */
export interface Account {
	name: string;
	role: Role;
	createdAt: number;
}

/** New at each start: the page reloads when it changes, so as to be the one of the program running. */
const RUN = randomBytes(8).toString("hex");

/** Where the page runs, so that it shows what makes sense there. */
type Place = "local" | "server" | "client";

/**
 * What a member may do, method and path: their own activity, memory notes, and the team's skills
 * to read. Anything else is an admin's: refused by default, whatever the page shows.
 */
const MEMBER_ROUTES: [string, RegExp][] = [
	["GET", /^\/api\/whoami$/],
	["GET", /^\/api\/overview$/],
	["GET", /^\/api\/memory$/],
	["DELETE", /^\/api\/memory\/[^/]+$/],
	["GET", /^\/api\/skills(\/.+)?$/],
	["GET", /^\/api\/chat$/],
];

/** On a light client, what stays this machine's own: its version and update, code index and sessions. A .zip is read here too. */
const CLIENT_LOCAL = /^\/api\/(update|version|code|context|skill-zip)(\/|$)/;

const SESSION_COOKIE = "fc_session";
const SESSION_MS = 12 * 60 * 60 * 1000;
/** Wrong tokens allowed from one address before it must wait. */
const SIGN_IN_TRIES = 5;
const SIGN_IN_WAIT_MS = 15 * 60 * 1000;

/** Latest messages shown in the Chat tab. */
const CHAT_SHOWN = 200;

/** Header that carries the write key embedded in the page. */
export const WRITE_KEY_HEADER = "x-free-context-write-key";
/** Largest request body accepted: a whole skill, 1 MB of text, with its JSON escapes. */
const MAX_BODY_BYTES = 3_000_000;

const price = z.number().nonnegative();
/** A model's prices, for every request and again for its long prompts. */
const priceFields = {
	input: price,
	output: price,
	cacheRead: price.optional(),
	cacheWrite: price.optional(),
	cacheWrite1h: price.optional(),
};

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
				...priceFields,
				longPrompt: z
					.object({ over: z.number().int().positive(), ...priceFields })
					.optional(),
			}),
		),
		appliesWhen: "At the next gateway start.",
	},
	session: {
		file: SESSION_FILE,
		schema: sessionFileSchema,
		appliesWhen: "At your next message to the agent.",
	},
	sandbox: {
		file: SANDBOX_FILE,
		schema: sandboxFileSchema,
		appliesWhen: "At the next ctx_execute.",
	},
	remote: {
		file: REMOTE_FILE,
		schema: remoteFileSchema,
		appliesWhen: "At once, on the shared server.",
	},
	update: {
		file: UPDATE_FILE,
		schema: updateFileSchema,
		appliesWhen: "At the next look for updates (every five minutes).",
	},
	dev: {
		file: DEV_FILE,
		schema: devFileSchema,
		appliesWhen: "At once.",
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
	resources: {
		file: RESOURCES_FILE,
		schema: resourcesFileSchema,
		appliesWhen: "At the next MCP server start.",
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

/** Either a new text (alone or with all its files, and optionally its state), or only a new state. */
const skillBodySchema = z.object({
	content: z.string().optional(),
	enabled: z.boolean().optional(),
	/** With it, the whole skill is saved at once: these files and no others. */
	files: z
		.array(z.object({ path: z.string(), content: z.string() }))
		.optional(),
	/** With files: the person agreed to replace the skill of that name. */
	replace: z.boolean().default(false),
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

const agreementSchema = z.object({
	hash: z.string(),
	replace: z.boolean().default(false),
});
const repoSchema = z.object({
	repo: z.string(),
	auto: z.boolean().optional(),
	verified: z.boolean().optional(),
	/** The repository's name, typed again by the person who verifies it. */
	confirm: z.string().optional(),
});

/** The marketplace of the Skills tab: the repositories followed, and the versions of their skills. */
async function marketApi(
	method: string,
	path: string,
	dataDir: string,
	body: () => Promise<unknown>,
): Promise<unknown> {
	const market = new Market(dataDir);
	const route = `${method} ${path}`;
	try {
		const [owner = "", repo = "", name = ""] = path
			.replace(/^\/api\/market\/(skills|versions)\//, "")
			.split("/")
			.map(decodeURIComponent);
		if (route === "GET /api/market") return market.repos();
		if (route === "POST /api/market/look") {
			await market.look(true);
			return market.repos();
		}
		if (path === "/api/market/repos") {
			const change = repoSchema.parse(await body());
			if (method === "POST") return { added: await market.add(change.repo) };
			if (method === "PUT") {
				if (change.verified && change.confirm !== change.repo)
					throw new Error("Type the repository's name to confirm.");
				if (change.verified !== undefined)
					market.verify(change.repo, change.verified);
				if (change.auto !== undefined) market.setAuto(change.repo, change.auto);
				return { saved: change.repo };
			}
		}
		if (route === "POST /api/market/repos/remove") {
			const { repo } = repoSchema.parse(await body());
			market.remove(repo);
			return { removed: repo };
		}
		if (path.startsWith("/api/market/skills/") && name) {
			if (method === "GET") return market.review(`${owner}/${repo}`, name);
			const { hash, replace } = agreementSchema.parse(await body());
			if (method === "POST") {
				market.install(`${owner}/${repo}`, name, hash, replace);
				return { installed: name };
			}
		}
		if (route === "POST /api/market/skip") {
			const { name, hash } = z
				.object({ name: z.string(), hash: z.string() })
				.parse(await body());
			market.skip(name, hash);
			return { skipped: name };
		}
		if (path.startsWith("/api/market/versions/")) {
			if (method === "GET") return market.versions(owner);
			if (method === "POST") {
				market.restore(owner, agreementSchema.parse(await body()).hash);
				return { restored: owner };
			}
		}
	} catch (error) {
		throw error instanceof z.ZodError
			? error
			: new HttpError(400, errorMessage(error));
	}
	throw new HttpError(404, "Not found.");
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
	/** There is a newer version. */
	available: boolean;
	/** Built from source: it cannot install a version from here. */
	fromSource: boolean;
	/** A critical update to install, or to start using. */
	alert?: string | undefined;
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
		job.available = job.result.available === true;
	} catch (error) {
		job.error = errorMessage(error);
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
			job.error = errorMessage(error);
		})
		.finally(() => {
			job.running = false;
		});
}

export function createDashboard(
	options: DashboardOptions,
): Server | HttpsServer {
	// New at each start: only the page served by this process knows it.
	const writeKey = randomBytes(24).toString("base64url");
	const page = DASHBOARD_HTML.replace(
		"{{FONT}}",
		readAsset("jetbrains-mono.woff2").toString("base64"),
	)
		// < escaped: a text can never close the script it sits in.
		.replace(
			"{{STRINGS}}",
			JSON.stringify({ fr: FR }).replaceAll("<", "\\u003c"),
		);
	const signIn = new SignIn(options);

	return serveHttp((req, res) => {
		handle(req, res, options, writeKey, page, signIn).catch((error: unknown) =>
			fail(res, error),
		);
	}, options.tls);
}

/**
 * The team server's API, for its team tokens (the shared server checked the token): what a light
 * client's dashboard shows. Changes need no write key there, as no browser sends a Bearer token
 * on its own.
 */
export function serveTeamApi(
	req: IncomingMessage,
	res: ServerResponse,
	dataDir: string,
	account: Account,
): void {
	const url = new URL(req.url ?? "/", "http://dashboard");
	api(req, res, url, { dataDir, account, team: true, place: "server" }).catch(
		(error: unknown) => fail(res, error),
	);
}

function fail(res: ServerResponse, error: unknown): void {
	if (res.headersSent) return void res.end();
	const status = error instanceof HttpError ? error.status : 500;
	const message =
		error instanceof z.ZodError ? z.prettifyError(error) : errorMessage(error);
	send(res, error instanceof z.ZodError ? 400 : status, { error: message });
}

/**
 * Who signed in, kept in a cookie for a while. Wrong tokens slow down the address that sends them;
 * the long random team tokens cannot be guessed, so they still open (a whole team behind one proxy
 * is not locked out by a few wrong tries).
 */
class SignIn {
	/** The account of a session's token is read again at each request. */
	readonly #sessions: Sessions;
	readonly #failures = new Map<string, { count: number; since: number }>();
	#once: string | undefined;

	constructor(private readonly options: DashboardOptions) {
		this.#once = options.once;
		this.#sessions = options.sessions ?? new Map();
	}

	get required(): boolean {
		return (
			this.options.token !== undefined ||
			this.options.users !== undefined ||
			this.options.remote !== undefined
		);
	}

	/** The account a team token opens: null for a light client's own token, undefined for none. */
	#team(token: string): string | null | undefined {
		if (this.options.remote && sameSecret(token, this.options.remote.token))
			return null;
		return token ? this.options.users?.findByToken(token)?.name : undefined;
	}

	/**
	 * The account a token opens (null: every right on this machine), or undefined. Wrong tokens
	 * are counted per address: past a few, the hand-chosen token is refused for a while.
	 */
	#check(req: IncomingMessage, token: string): string | null | undefined {
		const team = this.#team(token);
		if (team !== undefined) return team;
		const address = req.socket.remoteAddress ?? "";
		const now = Date.now();
		const failed = this.#failures.get(address);
		if (failed && now - failed.since > SIGN_IN_WAIT_MS)
			this.#failures.delete(address);
		if ((this.#failures.get(address)?.count ?? 0) >= SIGN_IN_TRIES)
			throw new HttpError(
				429,
				"Too many wrong tokens: try again in 15 minutes.",
			);
		if (this.options.token && sameSecret(token, this.options.token)) {
			this.#failures.delete(address);
			return null;
		}
		const entry = this.#failures.get(address) ?? { count: 0, since: now };
		entry.count++;
		this.#failures.set(address, entry);
		return undefined;
	}

	/** A new session for a token or the one-use link, or an error: wrong token, or too many tries. */
	start(req: IncomingMessage, token: string): string {
		let kept: string | null = token;
		if (this.#once !== undefined && sameSecret(token, this.#once)) {
			this.#once = undefined;
			kept = null;
		} else if (this.#check(req, token) === undefined)
			throw new HttpError(401, "Unknown token.");
		const id = randomBytes(32).toString("base64url");
		this.#sessions.set(id, { token: kept, expires: Date.now() + SESSION_MS });
		return id;
	}

	end(req: IncomingMessage): void {
		this.#sessions.delete(cookie(req, SESSION_COOKIE));
	}

	/**
	 * Who is asking: the account of the session's or a Bearer token, read now (a removed or
	 * renewed token is out at once), or null for every right on this machine. Undefined: not
	 * signed in.
	 */
	who(req: IncomingMessage): Account | null | undefined {
		const bearer = req.headers.authorization?.replace(/^Bearer\s+/i, "");
		let name: string | null | undefined;
		if (bearer !== undefined) name = this.#check(req, bearer);
		else {
			const id = cookie(req, SESSION_COOKIE);
			const session = this.#sessions.get(id);
			if (session && session.expires < Date.now()) this.#sessions.delete(id);
			else if (session)
				name = session.token === null ? null : this.#open(session.token);
		}
		if (name === null || name === undefined) return name;
		const user = this.options.users?.list().find((u) => u.name === name);
		return user;
	}

	/** What a token still opens, without counting it as a try (it opened a session already). */
	#open(token: string): string | null | undefined {
		if (this.options.token && sameSecret(token, this.options.token))
			return null;
		return this.#team(token);
	}

	cookie(id: string): string {
		return `${SESSION_COOKIE}=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${this.options.tls ? "; Secure" : ""}`;
	}
}

async function handle(
	req: IncomingMessage,
	res: ServerResponse,
	options: DashboardOptions,
	writeKey: string,
	page: string,
	signIn: SignIn,
): Promise<void> {
	// Without signing in the dashboard is local only. Checking the Host header stops a website
	// whose domain name points to 127.0.0.1 (DNS rebinding) from reading the page.
	if (!signIn.required && !isLoopback(hostname(req.headers.host)))
		throw new HttpError(403, "Unexpected Host header.");

	const method = req.method ?? "GET";
	const url = new URL(req.url ?? "/", "http://dashboard");
	const path = url.pathname;
	// Signing in needs no write key (the page has none before), but a website may not do it.
	if (method === "POST" && path === "/api/sign-in") {
		const origin = header(req, "origin");
		if (origin && new URL(origin).host !== req.headers.host)
			throw new HttpError(403, "Sign in from the dashboard's own page.");
	} else if (method !== "GET") {
		if (!sameSecret(header(req, WRITE_KEY_HEADER), writeKey))
			throw new HttpError(403, "Missing or wrong write key: reload the page.");
	}

	if (method === "GET" && path === "/") {
		// An old link with ?token=: signed in, then the token leaves the address bar.
		const token = url.searchParams.get("token");
		if (token !== null && signIn.required) {
			const id = signIn.start(req, token);
			res
				.writeHead(303, { location: "/", "set-cookie": signIn.cookie(id) })
				.end();
			return;
		}
		res
			.writeHead(200, {
				"content-type": "text/html; charset=utf-8",
				// The page loads nothing from outside, so it can forbid it outright.
				"content-security-policy":
					"default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; frame-ancestors 'none'",
				"referrer-policy": "no-referrer",
			})
			// The write key only for who signed in: another program of this machine reading the
			// page gets nothing it can use.
			.end(
				page.replace(
					"{{WRITE_KEY}}",
					!signIn.required || signIn.who(req) !== undefined ? writeKey : "",
				),
			);
		return;
	}
	if (method === "POST" && path === "/api/sign-in") {
		const { token } = z
			.object({ token: z.string().max(200) })
			.parse(await readBody(req));
		res
			.writeHead(200, {
				"content-type": "application/json",
				"set-cookie": signIn.cookie(signIn.start(req, token.trim())),
			})
			.end("{}");
		return;
	}
	if (method === "POST" && path === "/api/sign-out") {
		signIn.end(req);
		res
			.writeHead(200, {
				"content-type": "application/json",
				"set-cookie": `${SESSION_COOKIE}=; Path=/; Max-Age=0`,
			})
			.end("{}");
		return;
	}

	let account: Account | undefined;
	if (signIn.required) {
		const who = signIn.who(req);
		if (who === undefined) throw new HttpError(401, "Sign in with your token.");
		account = who ?? undefined;
	}
	const place: Place = options.users
		? "server"
		: options.remote
			? "client"
			: "local";
	if (options.remote && path.startsWith("/api/") && !CLIENT_LOCAL.test(path))
		return forward(req, res, options.remote, `${path}${url.search}`);
	return api(req, res, url, {
		dataDir: options.dataDir,
		account,
		team: options.users !== undefined,
		place,
		signedIn: signIn.required,
	});
}

/**
 * A light client's request, sent on to its team server with the client's token. The server
 * decides what this account may see. /api/server/… is the server's own version and update.
 */
async function forward(
	req: IncomingMessage,
	res: ServerResponse,
	remote: RemoteConfig,
	path: string,
): Promise<void> {
	const method = req.method ?? "GET";
	const body =
		method === "GET" || method === "DELETE"
			? undefined
			: JSON.stringify(await readBody(req));
	let response: Response;
	try {
		response = await fetch(
			remote.server + path.replace(/^\/api\/server\//, "/api/"),
			{
				method,
				headers: {
					authorization: `Bearer ${remote.token}`,
					...(body === undefined ? {} : { "content-type": "application/json" }),
				},
				body: body ?? null,
				signal: AbortSignal.timeout(30_000),
			},
		);
	} catch (error) {
		throw new HttpError(
			502,
			`The team server ${remote.server} does not answer: ${errorMessage(error)}`,
		);
	}
	let data: unknown = await response.json().catch(() => ({}));
	if (response.status === 404 && path.startsWith("/api/whoami"))
		throw new HttpError(
			502,
			`The team server ${remote.server} is older than this machine: update it to see its data here.`,
		);
	// The page needs to know it runs on a light client, and of which server. It reloads when
	// either of the two programs restarts.
	if (response.ok && path.startsWith("/api/whoami")) {
		const team = data as { run?: string };
		data = {
			...team,
			place: "client",
			server: remote.server,
			run: `${RUN} ${team.run}`,
			restart: restartState(),
		};
	}
	send(res, response.status, data);
}

interface ApiContext {
	dataDir: string;
	/** A team account, or undefined for the person at this machine (every right). */
	account: Account | undefined;
	/** A team server: its team files (shared index and savings, each member's notes). */
	team: boolean;
	place: Place;
	signedIn?: boolean;
}

async function api(
	req: IncomingMessage,
	res: ServerResponse,
	url: URL,
	{ dataDir, account, team, place, signedIn = false }: ApiContext,
): Promise<void> {
	const method = req.method ?? "GET";
	// On the team server itself, /api/server/… is the same as /api/….
	const path = url.pathname.replace(/^\/api\/server\//, "/api/");
	const member = account?.role === "member";
	if (member && !MEMBER_ROUTES.some(([m, p]) => m === method && p.test(path)))
		throw new HttpError(
			403,
			"Only an admin of the team server can see or change this.",
		);

	if (method === "GET" && path === "/api/whoami")
		return send(res, 200, {
			place,
			run: RUN,
			restart: restartState(),
			signedIn: signedIn || place === "server",
			...(account ? { name: account.name, role: account.role } : {}),
		});
	if (method === "GET" && path === "/api/overview") {
		const overview = readOverview(dataDir, {
			team,
			user: member ? account?.name : undefined,
		});
		// The server's folders are not a member's business.
		return send(res, 200, member ? { ...overview, dataDir: "" } : overview);
	}

	// --- Updates: the version, a check, and the install of a newer one (Settings tab) ---
	if (method === "GET" && path === "/api/version")
		return send(res, 200, {
			version: VERSION,
			builtFrom: builtFrom(),
			standalone: isStandalone(),
			program: programPath(),
			dataDir,
			// Windows gives its name as the version ("Windows 11 Pro"), the others a build line.
			system: `${process.platform === "win32" ? osVersion() : osType()} ${release()} (${arch()})`,
			node: process.versions.node,
			...readUpdateSettings(dataDir),
		});
	if (path === "/api/update") {
		let job = updates.get(dataDir);
		if (!job) {
			job = {
				version: VERSION,
				available: false,
				fromSource: !isStandalone(),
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
		return send(res, 200, {
			...job,
			alert: updateAlert(),
			restart: restartState(),
		});
	}

	// --- The versions kept, and going back to one ---
	if (method === "GET" && path === "/api/versions")
		return send(
			res,
			200,
			readVersions(dataDir).kept.map(({ version, replacedAt }) => ({
				version,
				replacedAt,
				flaw: hasKnownFlaw(dataDir, version),
			})),
		);
	if (method === "POST" && path === "/api/versions") {
		const { version, acceptFlaw } = z
			.object({ version: z.string(), acceptFlaw: z.boolean().default(false) })
			.parse(await readBody(req));
		if (updates.get(dataDir)?.running)
			throw new HttpError(409, "An update is being installed: wait for it.");
		if (!acceptFlaw && hasKnownFlaw(dataDir, version))
			throw new HttpError(
				409,
				`Version ${version} has a known critical security flaw.`,
			);
		try {
			const message = restoreVersion(dataDir, version, installedVersion());
			updates.delete(dataDir); // what it said of the version before
			return send(res, 200, { message });
		} catch (error) {
			throw new HttpError(400, errorMessage(error));
		}
	}

	// --- Code graph (read only: indexing happens when the agent uses the code_* tools) ---
	if (method === "GET" && path === "/api/code")
		return send(res, 200, codeGraph(dataDir).projects());
	if (method === "GET" && path === "/api/code/search") {
		const root = url.searchParams.get("root") ?? "";
		const query = url.searchParams.get("q") ?? "";
		return send(res, 200, codeGraph(dataDir).searchSymbols(root, query, 50));
	}

	// --- What fills the context: this person's own sessions, so never on a team server ---
	if (method === "GET" && path === "/api/context" && !team)
		return send(res, 200, await readContextUse());

	// --- What the Protect rules did here, and in the threads whose journal was imported ---
	if (path === "/api/journal" && place === "local") {
		if (method === "GET") return send(res, 200, readJournal(dataDir));
		if (method === "POST") {
			const { thread, text } = z
				.object({ thread: z.string().min(1).max(200), text: z.string() })
				.parse(await readBody(req));
			const result = importJournal(dataDir, thread, text);
			if (result.added + result.known === 0)
				throw new HttpError(400, "This file is not a Free-Context journal.");
			return send(res, 200, result);
		}
		if (method === "DELETE") {
			forgetImported(dataDir);
			return send(res, 200, {});
		}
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
				// Resources: what this machine gets now, with the automatic choice when the file has none.
				...(config === "resources" ? { modelCores: modelCores(dataDir) } : {}),
			});
		}
		if (method === "PUT") {
			const body = await readBody(req);
			schema.parse(body); // throws a readable error if invalid: nothing is written
			// Prices: only those that differ from the shipped ones, so a new version brings its own.
			const saved =
				config === "prices" ? changedPrices(body as PriceTable) : body;
			// Written to a temporary file then renamed, so a reader never sees half a file.
			writeJson(`${fullPath}.tmp`, saved);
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

	// --- Chat between the team's agents: only on a team server ---
	if (method === "GET" && path === "/api/chat" && !team)
		return send(res, 200, { team, messages: [] });
	if (team && method === "PUT" && path === "/api/chat") {
		const settings = chatFileSchema.parse(await readBody(req));
		writeJson(join(dataDir, `${CHAT_FILE}.tmp`), settings);
		renameSync(join(dataDir, `${CHAT_FILE}.tmp`), join(dataDir, CHAT_FILE));
		return send(res, 200, settings);
	}
	if (team && (path === "/api/chat" || path.startsWith("/api/chat/"))) {
		const chat = new Chat(join(dataDir, "chat.sqlite"));
		try {
			if (method === "GET" && path === "/api/chat") {
				const settings = readSettings(dataDir, CHAT_FILE, chatFileSchema);
				return send(res, 200, {
					team,
					...settings,
					// A member: what their account sent or may read, while the chat is on. An admin: everything.
					messages:
						member && !settings.enabled
							? []
							: chat.history(member ? account : undefined, CHAT_SHOWN),
				});
			}
			if (method === "DELETE") {
				if (!chat.delete(Number(path.slice("/api/chat/".length))))
					throw new HttpError(404, "No such message.");
				return send(res, 200, { deleted: true });
			}
		} finally {
			chat.close();
		}
	}

	// --- Team skills ---
	if (path === "/api/skills" && method === "GET") {
		const origins = new Market(dataDir).origins();
		return send(
			res,
			200,
			new Skills(dataDir)
				.list()
				.map((skill) => ({ ...skill, origin: origins[skill.name] })),
		);
	}
	if (/^\/api\/market(\/|$)/.test(path))
		return send(
			res,
			200,
			await marketApi(method, path, dataDir, () => readBody(req)),
		);
	// A skill in a .zip, read to be shown: nothing is saved.
	if (path === "/api/skill-zip" && method === "POST") {
		const { zip } = z.object({ zip: z.base64() }).parse(await readBody(req));
		try {
			return send(res, 200, readSkillZip(Buffer.from(zip, "base64")));
		} catch (error) {
			throw new HttpError(400, errorMessage(error));
		}
	}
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
				throw new HttpError(400, errorMessage(error));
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
			const { content, enabled, files, replace } = skillBodySchema.parse(
				await readBody(req),
			);
			if (content === undefined && skills.read(name) === undefined)
				throw new HttpError(404, `No skill named "${name}".`);
			if (files && !replace && skills.read(name) !== undefined)
				throw new HttpError(409, `The skill ${name} already exists.`);
			const blocked = new Market(dataDir).blocked(name);
			if (blocked !== undefined && enabled !== false)
				throw new HttpError(409, `The skill ${name} is blocked: ${blocked}`);
			try {
				if (content === undefined) skills.setEnabled(name, enabled ?? true);
				else if (files) skills.saveWhole(name, content, files, enabled ?? true);
				else skills.save(name, content, enabled ?? true);
			} catch (error) {
				throw new HttpError(400, errorMessage(error));
			}
			return send(res, 200, { saved: name });
		}
		if (method === "DELETE") {
			if (!skills.delete(name))
				throw new HttpError(404, `No skill named "${name}".`);
			new Market(dataDir).forget(name);
			return send(res, 200, { deleted: name });
		}
	}

	// --- Personal memory notes (team notes live in each project's repository) ---
	// On a team server, each account's own, filed under its name as the shared server does.
	const notesDir =
		team && account
			? join(dataDir, "users", encodeURIComponent(account.name))
			: dataDir;
	if (method === "GET" && path === "/api/memory")
		return send(res, 200, listPersonalNotes(notesDir));
	if (method === "DELETE" && path.startsWith("/api/memory/")) {
		const id = decodeURIComponent(path.slice("/api/memory/".length));
		const note = listPersonalNotes(notesDir).find((n) => n.id === id);
		if (!note || !new Memory(notesDir, note.project).delete(id, "personal"))
			throw new HttpError(404, `No personal note with id ${id}.`);
		return send(res, 200, { removed: id });
	}

	// --- Indexed sources (labels contain ':' and '/', so it is a query parameter) ---
	if (method === "DELETE" && path === "/api/sources") {
		const label = url.searchParams.get("label") ?? "";
		const store = new Store(
			join(dataDir, team ? "shared-index.sqlite" : "index.sqlite"),
		);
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
	const text = await readLimited(
		req,
		MAX_BODY_BYTES,
		() => new HttpError(413, "Body too large."),
	);
	try {
		return JSON.parse(text);
	} catch {
		throw new HttpError(400, "The body is not valid JSON.");
	}
}

/** A cookie's value, or "" without it. */
function cookie(req: IncomingMessage, name: string): string {
	for (const part of (req.headers.cookie ?? "").split(";")) {
		const [key, ...value] = part.trim().split("=");
		if (key === name) return value.join("=");
	}
	return "";
}

function header(req: IncomingMessage, name: string): string {
	const value = req.headers[name];
	return (Array.isArray(value) ? value[0] : value) ?? "";
}

/** Constant-time comparison, so a secret cannot be guessed from response times. */
function sameSecret(given: string, expected: string): boolean {
	const a = Buffer.from(given);
	const b = Buffer.from(expected);
	return a.length === b.length && timingSafeEqual(a, b);
}
