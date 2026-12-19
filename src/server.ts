import { McpServer } from "@modelcontextprotocol/server";
import { Stats } from "./core/stats.js";

export const VERSION = "0.0.0";

export interface Deps {
	stats: Stats;
}

function text(value: unknown) {
	const body =
		typeof value === "string" ? value : JSON.stringify(value, null, 2);
	return { content: [{ type: "text" as const, text: body }] };
}

/** Construit le serveur MCP avec tous les outils Free-Context. */
export function createServer(deps: Deps = { stats: new Stats() }): McpServer {
	const server = new McpServer({ name: "free-context", version: VERSION });

	server.registerTool(
		"ctx_stats",
		{
			title: "Statistiques de contexte",
			description:
				"Montre combien d'octets les outils Free-Context ont gardés hors du contexte pendant cette session.",
		},
		async () => text(deps.stats.summary()),
	);

	return server;
}
