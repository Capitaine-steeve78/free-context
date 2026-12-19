import { readFile } from "node:fs/promises";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { Stats } from "./core/stats.js";
import { Store } from "./core/store.js";

export const VERSION = "0.0.0";

export interface Deps {
	stats: Stats;
	store: Store;
}

function reply(text: string) {
	return { content: [{ type: "text" as const, text }] };
}

function failure(text: string) {
	return { ...reply(text), isError: true };
}

/** Construit le serveur MCP avec tous les outils Free-Context. */
export function createServer(
	deps: Deps = { stats: new Stats(), store: new Store(":memory:") },
): McpServer {
	const { stats, store } = deps;
	const server = new McpServer({ name: "free-context", version: VERSION });

	server.registerTool(
		"ctx_index",
		{
			title: "Indexer du texte",
			description:
				"Range un texte ou un fichier dans la base de recherche locale, sans le renvoyer dans le contexte. " +
				"Donne soit `content`, soit `path`. Retrouve ensuite les passages utiles avec ctx_search.",
			inputSchema: z.object({
				source: z
					.string()
					.min(1)
					.describe(
						"Nom court pour retrouver ce contenu (ex. « doc-api », « build.log »).",
					),
				content: z.string().optional().describe("Texte à indexer."),
				path: z
					.string()
					.optional()
					.describe("Fichier texte à lire et indexer."),
				ttl_hours: z
					.number()
					.positive()
					.optional()
					.describe(
						"Durée de vie avant purge automatique. Sans valeur : permanent.",
					),
			}),
		},
		async ({ source, content, path, ttl_hours }) => {
			if ((content === undefined) === (path === undefined))
				return failure("Donne soit `content`, soit `path` (un seul des deux).");
			let text: string;
			try {
				text = content ?? (await readFile(path as string, "utf8"));
			} catch (error) {
				return failure(
					`Lecture impossible : ${error instanceof Error ? error.message : error}`,
				);
			}
			const { chunks } = store.index(
				source,
				text,
				ttl_hours === undefined ? {} : { ttlMs: ttl_hours * 3_600_000 },
			);
			const answer = `Indexé : ${chunks} morceau(x) sous « ${source} ». Cherche dedans avec ctx_search.`;
			stats.record(
				"ctx_index",
				Buffer.byteLength(text),
				Buffer.byteLength(answer),
			);
			return reply(answer);
		},
	);

	server.registerTool(
		"ctx_search",
		{
			title: "Chercher dans l'index",
			description:
				"Recherche plein texte dans tout ce qui a été indexé. Renvoie seulement les passages les plus pertinents.",
			inputSchema: z.object({
				query: z
					.string()
					.min(1)
					.describe("Mots-clés ou identifiants à chercher."),
				limit: z
					.number()
					.int()
					.min(1)
					.max(20)
					.default(5)
					.describe("Nombre maximal de passages."),
			}),
		},
		async ({ query, limit }) => {
			const results = store.search(query, limit);
			if (results.length === 0)
				return reply(`Aucun résultat pour « ${query} ».`);
			return reply(
				results
					.map(
						(r) =>
							`### ${r.source}${r.title ? ` > ${r.title}` : ""}\n${r.body}`,
					)
					.join("\n\n"),
			);
		},
	);

	server.registerTool(
		"ctx_stats",
		{
			title: "Statistiques de contexte",
			description:
				"Montre combien d'octets les outils Free-Context ont gardés hors du contexte pendant cette session.",
		},
		async () => reply(JSON.stringify(stats.summary(), null, 2)),
	);

	return server;
}
