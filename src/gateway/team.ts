// Team features of the gateway (idea 9 quater): developer accounts, quotas, rate limiting and
// log retention. Everything is optional and configured in gateway.json (data folder).
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { columnsOf, openDatabase } from "../core/database.js";
import type { ActivityLog } from "./activity.js";
import { GatewayRefusal, type Middleware } from "./pipeline.js";

/** Header in which an agent sends its gateway token (with Claude Code: ANTHROPIC_CUSTOM_HEADERS). */
export const TOKEN_HEADER = "x-free-context-token";

export const gatewayConfigSchema = z.object({
	/** required: every request must carry a developer token. off: single-user gateway, no token. */
	auth: z.enum(["off", "required"]).default("off"),
	quota: z
		.object({
			/** Requests per calendar month for the whole gateway. */
			monthlyRequests: z.number().int().positive(),
			/** soft: warn in the gateway's output only. hard: refuse beyond the limit (+ overage). */
			mode: z.enum(["soft", "hard"]).default("soft"),
			/** Extra requests allowed beyond the limit in hard mode, set by the admin. */
			overage: z.number().int().nonnegative().default(0),
		})
		.optional(),
	/** Protects the bill from an agent stuck in a loop: requests per minute, per developer. */
	requestsPerMinute: z.number().int().positive().optional(),
	/**
	 * Tool results larger than this (bytes) are shortened before they reach the model, their full
	 * text indexed for ctx_search. Off when absent.
	 */
	compressToolResultsOver: z.number().int().min(1000).optional(),
	/** Log lines older than this are deleted (checked at start, then daily). */
	retentionDays: z.number().int().positive().default(30),
});

export type GatewayConfig = z.infer<typeof gatewayConfigSchema>;

export function loadGatewayConfig(file: string): GatewayConfig {
	const raw = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
	const parsed = gatewayConfigSchema.safeParse(raw);
	if (!parsed.success)
		throw new Error(
			`Invalid gateway configuration in ${file}: ${z.prettifyError(parsed.error)}`,
		);
	return parsed.data;
}

export type Role = "admin" | "member";

/** Developer accounts. Only a hash of each token is stored: a stolen database gives no usable token. */
export class UserStore {
	readonly #db: DatabaseSync;

	constructor(path: string) {
		this.#db = openDatabase(path, (db) => {
			db.exec(`
			CREATE TABLE IF NOT EXISTS gateway_users (
				name        TEXT PRIMARY KEY,
				role        TEXT NOT NULL,
				token_hash  TEXT NOT NULL UNIQUE,
				created_at  INTEGER NOT NULL
			);`);
			if (!columnsOf(db, "gateway_users").includes("last_used_at"))
				db.exec("ALTER TABLE gateway_users ADD COLUMN last_used_at INTEGER");
		});
	}

	/** Creates a developer and returns their token. It is shown only once and cannot be recovered. */
	add(name: string, role: Role): string {
		// The name is also a folder (team notes): no "..", nothing Windows would rename or refuse.
		if (
			!ACCOUNT_NAME.test(name) ||
			/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name)
		)
			throw new Error(
				`Invalid account name "${name}": letters, digits, '.', '_' or '-', starting and ending with a letter or digit, at most 64.`,
			);
		const token = `fc_${randomBytes(24).toString("base64url")}`;
		this.#db
			.prepare(
				"INSERT INTO gateway_users (name, role, token_hash, created_at) VALUES (?, ?, ?, ?)",
			)
			.run(name, role, hashToken(token), Date.now());
		return token;
	}

	remove(name: string): boolean {
		const { changes } = this.#db
			.prepare("DELETE FROM gateway_users WHERE name = ?")
			.run(name);
		return changes > 0;
	}

	list(): {
		name: string;
		role: Role;
		createdAt: number;
		/** When its token was last used, to the minute. null: never, or not since it is noted. */
		lastUsedAt: number | null;
	}[] {
		return this.#db
			.prepare(
				"SELECT name, role, created_at AS createdAt, last_used_at AS lastUsedAt FROM gateway_users ORDER BY name",
			)
			.all() as {
			name: string;
			role: Role;
			createdAt: number;
			lastUsedAt: number | null;
		}[];
	}

	findByToken(
		token: string,
	): { name: string; role: Role; createdAt: number } | undefined {
		const hash = hashToken(token);
		const found = this.#db
			.prepare(
				"SELECT name, role, created_at AS createdAt, last_used_at AS lastUsedAt FROM gateway_users WHERE token_hash = ?",
			)
			.get(hash) as
			| {
					name: string;
					role: Role;
					createdAt: number;
					lastUsedAt: number | null;
			  }
			| undefined;
		if (!found) return undefined;
		const { lastUsedAt, ...user } = found;
		// At most one write a minute, not one per request.
		if (Date.now() - (lastUsedAt ?? 0) >= 60_000)
			try {
				this.#db
					.prepare(
						"UPDATE gateway_users SET last_used_at = ? WHERE token_hash = ?",
					)
					.run(Date.now(), hash);
			} catch {
				// A database that cannot be written does not refuse a good token.
			}
		return user;
	}

	close(): void {
		this.#db.close();
	}
}

// Tokens are long random values, so a plain SHA-256 is enough (no need for a slow password hash).
function hashToken(token: string): string {
	return createHash("sha256").update(token).digest("hex");
}

/** Account names: also used as folder names. */
export const ACCOUNT_NAME = /^[A-Za-z0-9]([\w.-]{0,62}[A-Za-z0-9])?$/;

/** Identifies the developer from their token, and removes the token before the request leaves. */
export function authMiddleware(users: UserStore): Middleware {
	return (request) => {
		const { [TOKEN_HEADER]: token, ...headers } = request.headers;
		const user = token ? users.findByToken(token) : undefined;
		if (!user)
			throw new GatewayRefusal(
				401,
				`Missing or unknown gateway token (header ${TOKEN_HEADER}).`,
			);
		return { ...request, headers, user: user.name };
	};
}

/** Monthly request quota for the whole gateway. */
export function quotaMiddleware(
	activity: ActivityLog,
	quota: NonNullable<GatewayConfig["quota"]>,
	warn: (message: string) => void = console.warn,
): Middleware {
	return (request) => {
		const now = new Date();
		const used = activity.countRequestsSince(
			new Date(now.getFullYear(), now.getMonth(), 1),
		);
		if (used < quota.monthlyRequests) return request;
		if (
			quota.mode === "hard" &&
			used >= quota.monthlyRequests + quota.overage
		) {
			throw new GatewayRefusal(
				429,
				`Monthly quota reached (${quota.monthlyRequests} requests). Ask the gateway admin.`,
			);
		}
		warn(
			`Free-Context gateway: monthly quota exceeded (${used + 1}/${quota.monthlyRequests}).`,
		);
		return request;
	};
}

/**
 * Token bucket per developer (or for everyone when auth is off): each one may send
 * `perMinute` requests per minute, refilled continuously.
 */
export function rateLimitMiddleware(
	perMinute: number,
	now: () => number = Date.now,
): Middleware {
	const buckets = new Map<string, { tokens: number; updatedAt: number }>();
	return (request) => {
		const key = request.user ?? "everyone";
		const bucket = buckets.get(key) ?? { tokens: perMinute, updatedAt: now() };
		const elapsedMinutes = (now() - bucket.updatedAt) / 60_000;
		bucket.tokens = Math.min(
			perMinute,
			bucket.tokens + elapsedMinutes * perMinute,
		);
		bucket.updatedAt = now();
		buckets.set(key, bucket);
		if (bucket.tokens < 1) {
			throw new GatewayRefusal(
				429,
				`Too many requests: limit is ${perMinute} per minute.`,
			);
		}
		bucket.tokens -= 1;
		return request;
	};
}

/** The team middlewares to put in front of the gateway, in order, from the configuration. */
export function teamMiddlewares(
	config: GatewayConfig,
	users: UserStore,
	activity: ActivityLog,
): Middleware[] {
	const middlewares: Middleware[] = [];
	if (config.auth === "required") middlewares.push(authMiddleware(users));
	if (config.requestsPerMinute)
		middlewares.push(rateLimitMiddleware(config.requestsPerMinute));
	if (config.quota) middlewares.push(quotaMiddleware(activity, config.quota));
	return middlewares;
}
