// The journal of the Protect rules: one JSON line for each action a rule blocked, sent for
// confirmation or, in audit mode, only noted. The Journal tab of the dashboard reads it, with the
// journals of other machines (cloud threads) that the person imported.
import { appendFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { maskSecrets, withoutInvisible } from "./secrets.js";

const LOCAL_FILE = "protect-audit.jsonl"; // its name since it only held what audit mode noted
const IMPORTED_FILE = "journal-imported.jsonl";

/** A text that may come from another machine: what does not show is taken out, and it is cut. */
const shown = (max: number) =>
	z.string().transform((text) => withoutInvisible(text).slice(0, max));

const entrySchema = z.object({
	at: z.iso.datetime(),
	rule: shown(200),
	level: z.enum(["team", "personal", "default"]),
	decision: z.enum(["deny", "ask"]),
	/** Audit mode: noted, but not applied. The lines written before v0.9.7 all are. */
	audit: z.boolean().default(true),
	session: shown(200).optional(),
	project: shown(400).optional(),
	action: z.object({
		kind: z.enum(["shell", "read_file", "write_file"]),
		path: shown(4000).optional(),
		command: z
			.string()
			// Cut before too: a very long line made on purpose would keep the masking busy.
			.transform((text) => maskSecrets(text.slice(0, 10_000)).slice(0, 2000))
			.optional(),
	}),
	/** Imported: the name of the file it comes from. */
	thread: shown(200).optional(),
});
export type JournalEntry = z.infer<typeof entrySchema>;

/**
 * Adds an entry. `copyTo` is a folder that outlives this machine (the files of a Claude project):
 * one file per session there, so that threads never write in the same one, and without the text of
 * the commands, which may hold a secret.
 */
export function addToJournal(
	dataDir: string,
	noted: JournalEntry,
	copyTo?: string,
): void {
	const entry = entrySchema.parse(noted);
	appendLine(join(dataDir, LOCAL_FILE), entry);
	if (!copyTo) return;
	const { command: _, ...action } = entry.action;
	mkdirSync(copyTo, { recursive: true });
	const name = (entry.session ?? "").replace(/[^\w-]/g, "") || "session";
	appendLine(join(copyTo, `${name}.jsonl`), { ...entry, action });
}

/** The latest entries, newest first, and whether some were imported. */
// shortcut: reads the whole files, nothing trims them; to change if a journal reaches many megabytes
export function readJournal(dataDir: string, limit = 500) {
	const imported = parseLines(readText(join(dataDir, IMPORTED_FILE))).entries;
	const entries = parseLines(readText(join(dataDir, LOCAL_FILE)))
		.entries.map(({ thread: _, ...entry }): JournalEntry => entry)
		.concat(imported)
		.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
		.slice(0, limit)
		.map((entry) => ({
			...entry,
			action: { ...entry.action, command: entry.action.command?.slice(0, 300) },
		}));
	return { entries, imported: imported.length > 0 };
}

/** Adds the journal of another machine, under the name `thread`. What is already there is left out. */
export function importJournal(dataDir: string, thread: string, text: string) {
	const file = join(dataDir, IMPORTED_FILE);
	const known = new Set(parseLines(readText(file)).entries.map(identity));
	const { entries, refused } = parseLines(text);
	let added = 0;
	for (const entry of entries) {
		if (known.has(identity(entry))) continue;
		known.add(identity(entry));
		appendLine(file, { ...entry, thread });
		added++;
	}
	return { added, known: entries.length - added, refused };
}

export const forgetImported = (dataDir: string) =>
	rmSync(join(dataDir, IMPORTED_FILE), { force: true });

const identity = ({ thread: _, ...entry }: JournalEntry) =>
	JSON.stringify(entry);

const appendLine = (file: string, entry: JournalEntry) =>
	appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });

/** An unreadable line is counted, not guessed: the file may come from elsewhere, or be cut. */
function parseLines(text: string) {
	const entries: JournalEntry[] = [];
	let refused = 0;
	for (const line of text.split("\n")) {
		if (!line.trim()) continue;
		try {
			entries.push(entrySchema.parse(JSON.parse(line)));
		} catch {
			refused++;
		}
	}
	return { entries, refused };
}

function readText(file: string): string {
	try {
		return readFileSync(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
		throw error;
	}
}
