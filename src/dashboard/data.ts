// Read-only queries over Free-Context's local databases, for the dashboard.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Runs a query on a database opened read-only. A missing database simply means "no data yet". */
function query<T>(file: string, sql: string): T[] {
	if (!existsSync(file)) return [];
	const db = new DatabaseSync(file, { readOnly: true });
	try {
		return db.prepare(sql).all() as T[];
	} catch {
		return []; // table not created yet (feature never used)
	} finally {
		db.close();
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
	indexedSources: {
		label: string;
		chunks: number;
		indexedAt: number;
		expiresAt: number | null;
	}[];
	recentSessions: { sessionId: string; events: number; lastAt: number }[];
}

export function readOverview(dataDir: string): Overview {
	const stats = join(dataDir, "stats.sqlite");
	return {
		savingsByDay: query(
			stats,
			`SELECT date(at / 1000, 'unixepoch', 'localtime') AS day, COUNT(*) AS calls,
				SUM(raw_bytes) AS rawBytes, SUM(returned_bytes) AS returnedBytes
			FROM tool_calls GROUP BY day ORDER BY day DESC LIMIT 30`,
		),
		savingsByTool: query(
			stats,
			`SELECT tool, COUNT(*) AS calls, SUM(raw_bytes) AS rawBytes, SUM(returned_bytes) AS returnedBytes
			FROM tool_calls GROUP BY tool ORDER BY rawBytes DESC`,
		),
		gatewayByDay: query(
			join(dataDir, "gateway.sqlite"),
			`SELECT date(at / 1000, 'unixepoch', 'localtime') AS day, model, COUNT(*) AS requests,
				SUM(input_tokens) AS inputTokens, SUM(output_tokens) AS outputTokens, SUM(cost_usd) AS costUsd
			FROM gateway_requests GROUP BY day, model ORDER BY day DESC, requests DESC LIMIT 100`,
		),
		indexedSources: query(
			join(dataDir, "index.sqlite"),
			`SELECT s.label, COUNT(c.id) AS chunks, s.indexed_at AS indexedAt, s.expires_at AS expiresAt
			FROM sources s LEFT JOIN chunks c ON c.source_id = s.id GROUP BY s.id ORDER BY s.indexed_at DESC LIMIT 100`,
		),
		recentSessions: query(
			join(dataDir, "sessions.sqlite"),
			`SELECT session_id AS sessionId, COUNT(*) AS events, MAX(at) AS lastAt
			FROM session_events GROUP BY session_id ORDER BY lastAt DESC LIMIT 20`,
		),
	};
}
