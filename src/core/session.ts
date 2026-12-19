// Continuité de session : on note ce qui se passe (demandes, fichiers modifiés, commandes)
// pour pouvoir le rappeler à l'agent quand il a compacté son contexte et en a perdu le détail.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Event } from "./events.js";

export type SessionEntry =
	| { kind: "prompt"; text: string }
	| { kind: "file_changed"; path: string }
	| { kind: "command"; command: string };

/** Les événements plus vieux que ça sont supprimés à l'ouverture du journal. */
const RETENTION_MS = 7 * 24 * 3_600_000;
/** Taille maximale d'une entrée enregistrée (un prompt peut contenir un énorme copier-coller). */
const MAX_ENTRY_CHARS = 2000;

const SCHEMA = `
	CREATE TABLE IF NOT EXISTS session_events (
		id          INTEGER PRIMARY KEY,
		session_id  TEXT NOT NULL,
		at          INTEGER NOT NULL,
		entry       TEXT NOT NULL   -- SessionEntry en JSON
	);
	CREATE INDEX IF NOT EXISTS session_events_by_session ON session_events (session_id, id);
`;

export class SessionLog {
	readonly #db: DatabaseSync;

	/** @param path chemin du fichier SQLite, ou ":memory:" pour un journal jetable. */
	constructor(path: string) {
		if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
		this.#db = new DatabaseSync(path);
		// Plusieurs hooks peuvent écrire en même temps : WAL + attente courte plutôt qu'une erreur « database is locked ».
		this.#db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 2000;");
		this.#db.exec(SCHEMA);
		this.#db
			.prepare("DELETE FROM session_events WHERE at < ?")
			.run(Date.now() - RETENTION_MS);
	}

	record(sessionId: string, entry: SessionEntry): void {
		this.#db
			.prepare(
				"INSERT INTO session_events (session_id, at, entry) VALUES (?, ?, ?)",
			)
			.run(sessionId, Date.now(), JSON.stringify(entry));
	}

	/** Toutes les entrées d'une session, de la plus ancienne à la plus récente. */
	entries(sessionId: string): SessionEntry[] {
		const rows = this.#db
			.prepare(
				"SELECT entry FROM session_events WHERE session_id = ? ORDER BY id",
			)
			.all(sessionId) as { entry: string }[];
		return rows.map((row) => JSON.parse(row.entry) as SessionEntry);
	}

	close(): void {
		this.#db.close();
	}
}

/** Note dans le journal ce qui mérite d'être retenu dans un événement d'agent. */
export function recordEvent(log: SessionLog, event: Event): void {
	const cut = (text: string) => text.slice(0, MAX_ENTRY_CHARS);
	if (event.type === "user_prompt") {
		log.record(event.sessionId, { kind: "prompt", text: cut(event.prompt) });
	}
	if (event.type === "post_tool_use") {
		if (event.action.kind === "write_file")
			log.record(event.sessionId, {
				kind: "file_changed",
				path: event.action.path,
			});
		if (event.action.kind === "shell")
			log.record(event.sessionId, {
				kind: "command",
				command: cut(event.action.command),
			});
	}
}

/**
 * Construit le « Session Guide » : un rappel court de la session, réinjecté après une compaction.
 * Renvoie undefined s'il n'y a rien à rappeler.
 */
export function buildSessionGuide(
	entries: SessionEntry[],
	maxChars = 3000,
): string | undefined {
	const prompts: string[] = [];
	const files: string[] = [];
	const commands: string[] = [];
	for (const entry of entries) {
		if (entry.kind === "prompt") prompts.push(entry.text);
		if (entry.kind === "file_changed") files.push(entry.path);
		if (entry.kind === "command") commands.push(entry.command);
	}
	if (prompts.length + files.length + commands.length === 0) return undefined;

	const oneLine = (text: string, max: number) => {
		const flat = text.replace(/\s+/g, " ").trim();
		return flat.length > max ? `${flat.slice(0, max)}…` : flat;
	};
	// Fichiers : sans doublon, les plus récemment modifiés d'abord.
	const recentFiles = [...new Set(files.reverse())].slice(0, 20);

	const sections = [
		"# Session Guide (Free-Context)",
		"Ton contexte vient d'être compacté. Voici un rappel de ce qui s'est passé avant, pour reprendre sans rien perdre.",
	];
	if (prompts.length > 0) {
		sections.push(
			"## Dernières demandes de l'utilisateur",
			...prompts.slice(-3).map((p) => `- ${oneLine(p, 300)}`),
		);
	}
	if (recentFiles.length > 0)
		sections.push("## Fichiers modifiés", ...recentFiles.map((f) => `- ${f}`));
	if (commands.length > 0) {
		sections.push(
			"## Dernières commandes",
			...commands.slice(-10).map((c) => `- \`${oneLine(c, 200)}\``),
		);
	}

	const guide = sections.join("\n");
	return guide.length > maxChars ? `${guide.slice(0, maxChars)}\n…` : guide;
}
