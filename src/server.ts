import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { MAX_NOTE_CHARS, type Memory } from "./core/memory.js";
import {
	buildProtectConfig,
	findRule,
	type ProtectConfig,
} from "./core/protect.js";
import { type ExecuteResult, execute, LANGUAGES } from "./core/sandbox.js";
import { Stats } from "./core/stats.js";
import { Store } from "./core/store.js";
import { formatChecks, runDoctor } from "./doctor.js";

export const VERSION = "0.0.0";

/** Une sortie plus petite que ça revient telle quelle dans le contexte ; au-delà, elle est indexée. */
const INLINE_LIMIT_BYTES = 4000;
/** Taille de l'aperçu renvoyé quand la sortie est indexée. */
const PREVIEW_CHARS = 1000;
/** Les sorties d'exécution indexées sont purgées au bout d'un jour. */
const EXEC_OUTPUT_TTL_MS = 24 * 3_600_000;

export interface Deps {
	stats: Stats;
	store: Store;
	/** Dossier de données, vérifié par ctx_doctor. */
	dataDir: string;
	/** Règles Protect appliquées aux scripts shell de ctx_execute. Par défaut : les règles par défaut. */
	protect?: ProtectConfig;
	/** Project memory (memory_* tools). Without it, those tools are not offered. */
	memory?: Memory;
}

function reply(text: string) {
	return { content: [{ type: "text" as const, text }] };
}

function failure(text: string) {
	return { ...reply(text), isError: true };
}

/** Construit le serveur MCP avec tous les outils Free-Context. */
export function createServer(
	deps: Deps = {
		stats: new Stats(),
		store: new Store(":memory:"),
		dataDir: tmpdir(),
	},
): McpServer {
	const { stats, store } = deps;
	const server = new McpServer({ name: "free-context", version: VERSION });

	server.registerTool(
		"ctx_execute",
		{
			title: "Exécuter du code",
			description:
				"Exécute un script dans un sous-processus séparé. Une petite sortie revient telle quelle ; " +
				"une grosse sortie est indexée et seul un aperçu revient, avec les passages liés à `intent` si tu le donnes.",
			inputSchema: z.object({
				language: z.enum(LANGUAGES),
				code: z.string().min(1).describe("Le script à exécuter."),
				intent: z
					.string()
					.optional()
					.describe(
						"Ce que tu cherches dans la sortie (sert à filtrer une grosse sortie).",
					),
				cwd: z
					.string()
					.optional()
					.describe(
						"Dossier de travail. Par défaut : un dossier temporaire vide.",
					),
				timeout_seconds: z.number().positive().max(600).default(30),
			}),
		},
		async ({ language, code, intent, cwd, timeout_seconds }) => {
			// ctx_execute ne doit pas servir à contourner les règles Protect du hook shell de l'agent.
			if (language === "shell" || language === "powershell") {
				const refusal = protectRefusal(
					code,
					cwd ?? process.cwd(),
					deps.protect ?? buildProtectConfig(undefined, undefined),
				);
				if (refusal) return failure(refusal);
			}
			let result: ExecuteResult;
			try {
				result = await execute({
					language,
					code,
					timeoutMs: timeout_seconds * 1000,
					...(cwd === undefined ? {} : { cwd }),
				});
			} catch (error) {
				return failure(
					`Exécution impossible : ${error instanceof Error ? error.message : error}`,
				);
			}

			const output = formatOutput(result);
			const outputBytes = Buffer.byteLength(output);
			let answer = output;
			if (outputBytes > INLINE_LIMIT_BYTES) {
				const source = `exec-${new Date().toISOString()}`;
				store.index(source, output, { ttlMs: EXEC_OUTPUT_TTL_MS });
				answer = `${output.slice(0, PREVIEW_CHARS)}\n…\n\nSortie de ${outputBytes} octets indexée sous « ${source} ». Cherche dedans avec ctx_search.`;
				if (intent) {
					const passages = store
						.search(intent, 3)
						.filter((r) => r.source === source);
					if (passages.length > 0)
						answer += `\n\nPassages liés à « ${intent} » :\n\n${passages.map((p) => p.body).join("\n\n---\n\n")}`;
				}
			}
			stats.record("ctx_execute", outputBytes, Buffer.byteLength(answer));
			return result.exitCode === 0 ? reply(answer) : failure(answer);
		},
	);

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

	if (deps.memory) registerMemoryTools(server, deps.memory);

	server.registerTool(
		"ctx_doctor",
		{
			title: "Diagnostic",
			description:
				"Vérifie que Free-Context est bien installé : Node.js, SQLite FTS5, dossier de données, langages et agents détectés.",
		},
		async () => reply(formatChecks(await runDoctor(deps.dataDir))),
	);

	return server;
}

function formatOutput(result: ExecuteResult): string {
	const notes = [
		`code de sortie : ${result.exitCode ?? "aucun"}`,
		`${result.durationMs} ms`,
	];
	if (result.timedOut) notes.push("délai dépassé, processus arrêté");
	if (result.truncated) notes.push("sortie coupée");
	let text = `[${notes.join(", ")}]`;
	if (result.stdout) text += `\n${result.stdout}`;
	if (result.stderr) text += `\n--- stderr ---\n${result.stderr}`;
	return text;
}

/** Message de refus si une règle Protect s'applique au script, sinon undefined. */
function protectRefusal(
	code: string,
	cwd: string,
	config: ProtectConfig,
): string | undefined {
	const match = findRule({ kind: "shell", command: code }, cwd, config);
	if (!match || match.rule.action === "allow" || config.mode === "audit")
		return undefined;
	const reason = `[Free-Context Protect · ${match.rule.id} (${match.level})] ${match.rule.message}`;
	// ctx_execute ne peut pas poser de question à l'utilisateur : une règle « ask » devient un refus
	// avec la marche à suivre, pour que la confirmation passe par l'outil shell de l'agent.
	return match.rule.action === "ask"
		? `${reason}\nCette action demande une confirmation : lance-la avec ton outil shell habituel.`
		: reason;
}

function registerMemoryTools(server: McpServer, memory: Memory): void {
	const scope = z.enum(["personal", "team"]);
	const format = (notes: { id: string; scope: string; text: string }[]) =>
		notes.map((n) => `[${n.id} · ${n.scope}] ${n.text}`).join("\n");

	server.registerTool(
		"memory_save",
		{
			title: "Save a project note",
			description:
				"Remembers a short fact about this project for future sessions: a decision, a convention, a build command, a known pitfall. " +
				"Scope `team` is stored in the project (.free-context/memory.jsonl) to be committed and shared; `personal` stays on this machine. " +
				"Notes containing a secret are refused.",
			inputSchema: z.object({
				text: z.string().min(1).max(MAX_NOTE_CHARS),
				scope: scope.default("personal"),
			}),
		},
		async ({ text, scope }) => {
			try {
				const note = memory.save(text, scope);
				return reply(`Saved (${note.scope}, id ${note.id}).`);
			} catch (error) {
				return failure(error instanceof Error ? error.message : String(error));
			}
		},
	);

	server.registerTool(
		"memory_search",
		{
			title: "Search project notes",
			description:
				"Full-text search in this project's notes (team and personal).",
			inputSchema: z.object({
				query: z.string().min(1),
				limit: z.number().int().min(1).max(20).default(5),
			}),
		},
		async ({ query, limit }) => {
			const notes = memory.search(query, limit);
			return reply(
				notes.length > 0 ? format(notes) : `No note matches "${query}".`,
			);
		},
	);

	server.registerTool(
		"memory_list",
		{
			title: "List project notes",
			description: "Lists this project's notes, newest first.",
			inputSchema: z.object({ scope: scope.optional() }),
		},
		async ({ scope }) => {
			const notes = memory.list(scope);
			return reply(notes.length > 0 ? format(notes) : "No note yet.");
		},
	);

	server.registerTool(
		"memory_delete",
		{
			title: "Delete a project note",
			description:
				"Deletes a note by its id (shown by memory_list and memory_search).",
			inputSchema: z.object({ id: z.string().min(1), scope }),
		},
		async ({ id, scope }) =>
			memory.delete(id, scope)
				? reply(`Note ${id} deleted.`)
				: failure(`No ${scope} note with id ${id}.`),
	);
}
