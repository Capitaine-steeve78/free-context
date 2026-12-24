// Gateway activity log: one line per request to a model.
// API keys and conversation content are never written here.
import { existsSync, readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { readAsset } from "../assets.js";
import { columnsOf, openDatabase } from "../core/database.js";
import type { Usage } from "../providers/index.js";

export interface ActivityEntry {
	provider: string;
	model: string | null;
	status: number;
	durationMs: number;
	/** Client that made the request, from its User-Agent. */
	agent: string | null;
	/** Developer identified by the gateway token, if auth is on. */
	user?: string | null;
	usage: Usage | undefined;
}

/** Dollars per million tokens. */
interface Prices {
	input: number;
	output: number;
	cacheRead?: number;
	/** Writing to the 5-minute cache. */
	cacheWrite?: number;
	/** Writing to the 1-hour cache (Anthropic: twice the input price). Missing: cacheWrite. */
	cacheWrite1h?: number;
}

/**
 * Price in dollars per million tokens, per model. The prices.json file is user-editable,
 * for example: { "claude-sonnet-x": { "input": 3, "output": 15, "cacheRead": 0.3, "cacheWrite": 3.75 } }
 * `longPrompt`: other prices for a request whose prompt (input, cache reads and writes together)
 * is over `over` tokens; as Anthropic and OpenAI bill it, the whole request then takes them.
 * Free-Context ships the official prices of the day of its version (assets/prices.json); the
 * person's prices.json holds only the prices they changed or added, and wins.
 */
export type PriceTable = Record<
	string,
	Prices & { longPrompt?: Prices & { over: number } }
>;

/** The prices shipped with this version. */
export const shippedPrices = (): PriceTable =>
	JSON.parse(readAsset("prices.json").toString("utf8"));

/**
 * The prices to use: the person's (prices.json in the data folder, first, so that its first
 * model stays the reference of the "$ saved" card), then the shipped ones they did not change.
 * A new version thus brings its new prices without touching the ones the person changed.
 */
export function loadPrices(file: string): PriceTable {
	const own: PriceTable = existsSync(file)
		? JSON.parse(readFileSync(file, "utf8"))
		: {};
	return { ...own, ...withoutKeys(shippedPrices(), own) };
}

/**
 * What to save in prices.json: only the prices that differ from the shipped ones, and the first
 * model when it would not come first again by itself (loadPrices): it is the one chosen for the
 * "$ saved" card. Its price is then the person's, and no longer follows the new versions.
 */
export function changedPrices(prices: PriceTable): PriceTable {
	const shipped = shippedPrices();
	const changed = Object.entries(prices).filter(
		([model, price]) => !isDeepStrictEqual(price, shipped[model]),
	);
	const [first] = Object.entries(prices);
	const firstAgain = changed[0]?.[0] ?? Object.keys(shipped)[0];
	if (first && first[0] !== firstAgain) changed.unshift(first);
	return Object.fromEntries(changed);
}

const withoutKeys = (table: PriceTable, remove: PriceTable) =>
	Object.fromEntries(
		Object.entries(table).filter(([model]) => !(model in remove)),
	);

/**
 * The price of a model, or of its name without a date at the end: APIs often answer with a dated
 * version (gpt-5.4-2026-03-05, claude-x-20261001) of the name the table holds.
 */
export function priceOf(
	model: string,
	prices: PriceTable,
): PriceTable[string] | undefined {
	return prices[model] ?? prices[model.replace(/-\d{4}-?\d{2}-?\d{2}$/, "")];
}

/** Estimated cost in dollars, or null if the model has no price in the table. */
export function estimateCost(
	usage: Usage | undefined,
	prices: PriceTable,
): number | null {
	const price =
		usage?.model === undefined ? undefined : priceOf(usage.model, prices);
	if (!usage || !price) return null;
	const prompt =
		usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
	const rates: Prices =
		price.longPrompt && prompt > price.longPrompt.over
			? price.longPrompt
			: price;
	const perToken = (dollarsPerMillion: number) => dollarsPerMillion / 1_000_000;
	return (
		usage.inputTokens * perToken(rates.input) +
		usage.outputTokens * perToken(rates.output) +
		usage.cacheReadTokens * perToken(rates.cacheRead ?? rates.input) +
		(usage.cacheWriteTokens - (usage.cacheWrite1hTokens ?? 0)) *
			perToken(rates.cacheWrite ?? rates.input) +
		(usage.cacheWrite1hTokens ?? 0) *
			perToken(rates.cacheWrite1h ?? rates.cacheWrite ?? rates.input)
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
		this.#db = openDatabase(path, (db) => {
			db.exec(SCHEMA);
			// Databases created before idea 9 quater have no "user" column: add it.
			if (!columnsOf(db, "gateway_requests").includes("user"))
				db.exec("ALTER TABLE gateway_requests ADD COLUMN user TEXT");
		});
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

	/** Totals per day and per model, from most recent to oldest. */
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
