// Journal d'activité du gateway : une ligne par requête vers un modèle.
// On n'y écrit jamais de clé d'API ni le contenu des conversations.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Usage } from "../providers/index.js";

export interface ActivityEntry {
	provider: string;
	model: string | null;
	status: number;
	durationMs: number;
	/** Client qui a fait la requête, d'après son User-Agent. */
	agent: string | null;
	/** Developer identified by the gateway token, if auth is on. */
	user?: string | null;
	usage: Usage | undefined;
}

/**
 * Prix en dollars par million de tokens, par modèle. Fichier prices.json modifiable par l'utilisateur,
 * par exemple : { "claude-sonnet-x": { "input": 3, "output": 15, "cacheRead": 0.3, "cacheWrite": 3.75 } }
 * Free-Context ne fournit pas de prix par défaut : ils changent trop souvent pour être codés en dur.
 */
export type PriceTable = Record<
	string,
	{ input: number; output: number; cacheRead?: number; cacheWrite?: number }
>;

export function loadPrices(file: string): PriceTable {
	return existsSync(file)
		? (JSON.parse(readFileSync(file, "utf8")) as PriceTable)
		: {};
}

/** Coût estimé en dollars, ou null si le modèle n'a pas de prix dans la table. */
export function estimateCost(
	usage: Usage | undefined,
	prices: PriceTable,
): number | null {
	const price = usage?.model === undefined ? undefined : prices[usage.model];
	if (!usage || !price) return null;
	const perToken = (dollarsPerMillion: number) => dollarsPerMillion / 1_000_000;
	return (
		usage.inputTokens * perToken(price.input) +
		usage.outputTokens * perToken(price.output) +
		usage.cacheReadTokens * perToken(price.cacheRead ?? price.input) +
		usage.cacheWriteTokens * perToken(price.cacheWrite ?? price.input)
	);
}

const SCHEMA = `
	CREATE TABLE IF NOT EXISTS gateway_requests (
		id                  INTEGER PRIMARY KEY,
		at                  INTEGER NOT NULL,
		provider            TEXT NOT NULL,
		model               TEXT,
		status              INTEGER NOT NULL,
		duration_ms         INTEGER NOT NULL,
		agent               TEXT,
		input_tokens        INTEGER NOT NULL DEFAULT 0,
		output_tokens       INTEGER NOT NULL DEFAULT 0,
		cache_read_tokens   INTEGER NOT NULL DEFAULT 0,
		cache_write_tokens  INTEGER NOT NULL DEFAULT 0,
		cost_usd            REAL
	);
`;

export class ActivityLog {
	readonly #db: DatabaseSync;
	readonly #prices: PriceTable;

	constructor(path: string, prices: PriceTable = {}) {
		if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
		this.#db = new DatabaseSync(path);
		this.#db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 2000;");
		this.#db.exec(SCHEMA);
		// Databases created before idea 9 quater have no "user" column: add it.
		const columns = this.#db
			.prepare("PRAGMA table_info(gateway_requests)")
			.all() as { name: string }[];
		if (!columns.some((c) => c.name === "user"))
			this.#db.exec("ALTER TABLE gateway_requests ADD COLUMN user TEXT");
		this.#prices = prices;
	}

	record(entry: ActivityEntry): void {
		const { usage } = entry;
		this.#db
			.prepare(
				`INSERT INTO gateway_requests (at, provider, model, status, duration_ms, agent, user,
					input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.run(
				Date.now(),
				entry.provider,
				usage?.model ?? entry.model,
				entry.status,
				entry.durationMs,
				entry.agent,
				entry.user ?? null,
				usage?.inputTokens ?? 0,
				usage?.outputTokens ?? 0,
				usage?.cacheReadTokens ?? 0,
				usage?.cacheWriteTokens ?? 0,
				estimateCost(usage, this.#prices),
			);
	}

	/** Totaux par jour et par modèle, du plus récent au plus ancien. */
	dailyTotals() {
		return this.#db
			.prepare(
				`SELECT date(at / 1000, 'unixepoch') AS day, model, COUNT(*) AS requests,
					SUM(input_tokens) AS inputTokens, SUM(output_tokens) AS outputTokens, SUM(cost_usd) AS costUsd
				FROM gateway_requests GROUP BY day, model ORDER BY day DESC, requests DESC`,
			)
			.all();
	}

	/** Number of requests sent to a model since a date (refusals by the gateway itself are not counted). */
	countRequestsSince(since: Date): number {
		const row = this.#db
			.prepare(
				"SELECT COUNT(*) AS n FROM gateway_requests WHERE at >= ? AND status < 400",
			)
			.get(since.getTime()) as { n: number };
		return Number(row.n);
	}

	/** Deletes log lines older than the given number of days. Returns how many were deleted. */
	purgeOlderThan(days: number): number {
		const result = this.#db
			.prepare("DELETE FROM gateway_requests WHERE at < ?")
			.run(Date.now() - days * 24 * 3_600_000);
		return Number(result.changes);
	}

	close(): void {
		this.#db.close();
	}
}
