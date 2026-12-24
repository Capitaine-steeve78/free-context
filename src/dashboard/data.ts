// Read-only queries over Free-Context's local databases, for the dashboard.
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { errorMessage } from "../core/errors.js";
import { COUNTED_RAW_SQL } from "../core/stats.js";
import { loadPrices } from "../gateway/activity.js";

/**
 * Runs a query on a database opened read-only. A missing database or table simply means "no data
 * yet"; any other failure is added to `errors`, so the page says it instead of showing nothing.
 */
function query<T>(
	file: string,
	sql: string,
	errors: string[],
	...params: string[]
): T[] {
	if (!existsSync(file)) return [];
	let db: DatabaseSync | undefined;
	try {
		db = new DatabaseSync(file, { readOnly: true });
		return db.prepare(sql).all(...params) as T[];
	} catch (error) {
		const message = errorMessage(error);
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

/**
 * What a dashboard shows. On a team server (`team`), the team's own files; with `user` as well,
 * only that member's part: their savings, gateway requests and indexed sources.
 */
export interface OverviewScope {
	team?: boolean;
	user?: string | undefined;
}

export function readOverview(
	dataDir: string,
	{ team = false, user }: OverviewScope = {},
): Overview {
	const stats = join(dataDir, team ? "shared-stats.sqlite" : "stats.sqlite");
	const index = join(dataDir, team ? "shared-index.sqlite" : "index.sqlite");
	const gateway = join(dataDir, "gateway.sqlite");
	// "WHERE <column> = ?" with the member's name, or nothing for everyone's data.
	const only = (column: string) =>
		user === undefined ? "" : `WHERE ${column} = ?`;
	const name = user === undefined ? [] : [user];
	const errors: string[] = [];
	return {
		savingsByDay: query(
			stats,
			`SELECT date(at / 1000, 'unixepoch', 'localtime') AS day, COUNT(*) AS calls,
				SUM(${COUNTED_RAW_SQL}) AS rawBytes, SUM(returned_bytes) AS returnedBytes
			FROM tool_calls ${only("user")} GROUP BY day ORDER BY day DESC LIMIT 30`,
			errors,
			...name,
		),
		savingsByTool: query(
			stats,
			`SELECT tool, COUNT(*) AS calls, SUM(${COUNTED_RAW_SQL}) AS rawBytes, SUM(returned_bytes) AS returnedBytes
			FROM tool_calls ${only("user")} GROUP BY tool ORDER BY rawBytes DESC`,
			errors,
			...name,
		),
		gatewayByDay: query(
			gateway,
			`SELECT date(at / 1000, 'unixepoch', 'localtime') AS day, model, COUNT(*) AS requests,
				SUM(input_tokens) AS inputTokens, SUM(output_tokens) AS outputTokens, SUM(cost_usd) AS costUsd
			FROM gateway_requests ${only("user")} GROUP BY day, model ORDER BY day DESC, requests DESC LIMIT 100`,
			errors,
			...name,
		),
		costByModel: query(
			gateway,
			`SELECT model, COUNT(*) AS requests, SUM(cost_usd) AS costUsd
			FROM gateway_requests ${only("user")} GROUP BY model ORDER BY costUsd DESC, requests DESC LIMIT 30`,
			errors,
			...name,
		),
		costByMember: query(
			gateway,
			`SELECT user, COUNT(*) AS requests, SUM(cost_usd) AS costUsd
			FROM gateway_requests ${only("user")} GROUP BY user ORDER BY costUsd DESC, requests DESC LIMIT 50`,
			errors,
			...name,
		),
		indexedSources: query(
			index,
			`SELECT s.label, COUNT(c.id) AS chunks, s.indexed_at AS indexedAt, s.expires_at AS expiresAt
			FROM sources s LEFT JOIN chunks c ON c.source_id = s.id ${only("s.owner")}
			GROUP BY s.id ORDER BY s.indexed_at DESC LIMIT 100`,
			errors,
			...name,
		),
		// Sessions are not filed per member: on a team server, an admin's only.
		recentSessions:
			user === undefined
				? query(
						join(dataDir, "sessions.sqlite"),
						`SELECT session_id AS sessionId, COUNT(*) AS events, MAX(at) AS lastAt
			FROM session_events GROUP BY session_id ORDER BY lastAt DESC LIMIT 20`,
						errors,
					)
				: [],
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
		errors.push(`prices.json: ${errorMessage(error)}`);
		return null;
	}
}
