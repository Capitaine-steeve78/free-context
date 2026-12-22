// Read-only queries over Free-Context's local databases, for the dashboard.
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { loadPrices } from "../gateway/activity.js";

/**
 * Runs a query on a database opened read-only. A missing database or table simply means "no data
 * yet"; any other failure is added to `errors`, so the page says it instead of showing nothing.
 */
function query<T>(file: string, sql: string, errors: string[]): T[] {
	if (!existsSync(file)) return [];
	let db: DatabaseSync | undefined;
	try {
		db = new DatabaseSync(file, { readOnly: true });
		return db.prepare(sql).all() as T[];
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (!/no such table/i.test(message))
			errors.push(`${basename(file)}: ${message}`);
		return [];
	} finally {
		db?.close();
	}
}

export interface Overview {
	savingsByDay: {
		day: string;
		calls: number;
		rawBytes: number;
		returnedBytes: number;
	}[];
	savingsByTool: {
		tool: string;
		calls: number;
		rawBytes: number;
		returnedBytes: number;
	}[];
	gatewayByDay: {
		day: string;
		model: string | null;
		requests: number;
		inputTokens: number;
		outputTokens: number;
		costUsd: number | null;
	}[];
	/** Gateway costs over all time, per model and per team member (null: without an account). */
	costByModel: {
		model: string | null;
		requests: number;
		costUsd: number | null;
	}[];
	costByMember: {
		user: string | null;
		requests: number;
		costUsd: number | null;
	}[];
	indexedSources: {
		label: string;
		chunks: number;
		indexedAt: number;
		expiresAt: number | null;
	}[];
	recentSessions: { sessionId: string; events: number; lastAt: number }[];
	/** Databases that could not be read, with the reason. */
	errors: string[];
	/** The folder read, shown on the page. */
	dataDir: string;
	/**
	 * Price used to turn the tokens saved into dollars: the first model of prices.json, whose
	 * input price is what those tokens would have cost. Null without prices.json.
	 */
	priceReference: { model: string; inputPerMillion: number } | null;
}

export function readOverview(dataDir: string): Overview {
	const stats = join(dataDir, "stats.sqlite");
	const errors: string[] = [];
	return {
		savingsByDay: query(
			stats,
			`SELECT date(at / 1000, 'unixepoch', 'localtime') AS day, COUNT(*) AS calls,
				SUM(raw_bytes) AS rawBytes, SUM(returned_bytes) AS returnedBytes
			FROM tool_calls GROUP BY day ORDER BY day DESC LIMIT 30`,
			errors,
		),
		savingsByTool: query(
			stats,
			`SELECT tool, COUNT(*) AS calls, SUM(raw_bytes) AS rawBytes, SUM(returned_bytes) AS returnedBytes
			FROM tool_calls GROUP BY tool ORDER BY rawBytes DESC`,
			errors,
		),
		gatewayByDay: query(
			join(dataDir, "gateway.sqlite"),
			`SELECT date(at / 1000, 'unixepoch', 'localtime') AS day, model, COUNT(*) AS requests,
				SUM(input_tokens) AS inputTokens, SUM(output_tokens) AS outputTokens, SUM(cost_usd) AS costUsd
			FROM gateway_requests GROUP BY day, model ORDER BY day DESC, requests DESC LIMIT 100`,
			errors,
		),
		costByModel: query(
			join(dataDir, "gateway.sqlite"),
			`SELECT model, COUNT(*) AS requests, SUM(cost_usd) AS costUsd
			FROM gateway_requests GROUP BY model ORDER BY costUsd DESC, requests DESC LIMIT 30`,
			errors,
		),
		costByMember: query(
			join(dataDir, "gateway.sqlite"),
			`SELECT user, COUNT(*) AS requests, SUM(cost_usd) AS costUsd
			FROM gateway_requests GROUP BY user ORDER BY costUsd DESC, requests DESC LIMIT 50`,
			errors,
		),
		indexedSources: query(
			join(dataDir, "index.sqlite"),
			`SELECT s.label, COUNT(c.id) AS chunks, s.indexed_at AS indexedAt, s.expires_at AS expiresAt
			FROM sources s LEFT JOIN chunks c ON c.source_id = s.id GROUP BY s.id ORDER BY s.indexed_at DESC LIMIT 100`,
			errors,
		),
		recentSessions: query(
			join(dataDir, "sessions.sqlite"),
			`SELECT session_id AS sessionId, COUNT(*) AS events, MAX(at) AS lastAt
			FROM session_events GROUP BY session_id ORDER BY lastAt DESC LIMIT 20`,
			errors,
		),
		errors,
		dataDir,
		priceReference: firstPrice(join(dataDir, "prices.json"), errors),
	};
}

function firstPrice(
	file: string,
	errors: string[],
): Overview["priceReference"] {
	try {
		const [entry] = Object.entries(loadPrices(file));
		return entry ? { model: entry[0], inputPerMillion: entry[1].input } : null;
	} catch (error) {
		errors.push(
			`prices.json: ${error instanceof Error ? error.message : error}`,
		);
		return null;
	}
}
