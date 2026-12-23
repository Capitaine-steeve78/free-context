// What every SQLite file of Free-Context needs: opening it, and a few helpers on it.
import {
	closeSync,
	existsSync,
	mkdirSync,
	openSync,
	renameSync,
} from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** How long a session waits for another one that is writing, before "database is locked". */
const BUSY_TIMEOUT_MS = 5000;

/**
 * Opens a database, creating its folder. ":memory:" gives a disposable one.
 * Several sessions (hooks, servers) use the same files at once: each waits for the others, and
 * readers go on while one writes (WAL). NORMAL: no disk flush on every write; the last writes
 * may be lost if the machine itself crashes, never corrupted.
 * `setup` creates or updates the tables in one transaction, one session at a time: no session
 * ever sees half of them.
 */
export function openDatabase(
	path: string,
	setup?: (db: DatabaseSync) => void,
): DatabaseSync {
	if (path !== ":memory:") {
		mkdirSync(dirname(path), { recursive: true });
		// A new file is for this account only; SQLite gives the same rights to the files next to it.
		if (!existsSync(path)) closeSync(openSync(path, "a", 0o600));
	}
	// Foreign keys wait for the setup: rebuilding a table must not delete the rows that point to it.
	const db = new DatabaseSync(path, {
		timeout: BUSY_TIMEOUT_MS,
		enableForeignKeyConstraints: false,
	});
	try {
		if (path !== ":memory:")
			db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
		if (setup) transaction(db, () => setup(db), "BEGIN IMMEDIATE");
		db.exec("PRAGMA foreign_keys = ON");
		return db;
	} catch (error) {
		db.close(); // a damaged file can then be moved aside, even on Windows
		throw error;
	}
}

const DAMAGED = /not a database|malformed|corrupt/i;

/**
 * Opens a file that can be made again (the index, the statistics), whatever state it is in, so
 * that the server always starts. Each problem is added to `problems`, for the agent and the user.
 * - Damaged: it is kept aside as <file>.damaged-<time>, never deleted, and a new one is made.
 * - Cannot be written (no rights, no room, a file where the folder should be): this session
 *   works in memory, and nothing is kept after it.
 * Memory notes are not SQLite files and never go through here.
 */
export function openRepairable<T>(
	path: string,
	open: (path: string) => T,
	problems: string[],
): T {
	try {
		return open(path);
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		if (DAMAGED.test(reason))
			try {
				const aside = `${path}.damaged-${Date.now()}`;
				for (const end of ["", "-wal", "-shm"])
					if (existsSync(path + end)) renameSync(path + end, aside + end);
				const fresh = open(path);
				problems.push(
					`${path} was damaged: it was kept aside as ${aside} and a new, empty one was made. What was indexed there must be indexed again.`,
				);
				return fresh;
			} catch {
				// Cannot be moved (another program has it open) or remade: in memory, below.
			}
		problems.push(
			`Cannot write ${path} (${reason}): this session works in memory only, and nothing is kept after it. Check the data folder's rights and free space.`,
		);
		return open(":memory:");
	}
}

/** Runs `work` in one transaction: all of its writes are kept, or none. */
export function transaction(
	db: DatabaseSync,
	work: () => void,
	begin = "BEGIN",
): void {
	db.exec(begin);
	try {
		work();
		db.exec("COMMIT");
	} catch (error) {
		db.exec("ROLLBACK");
		throw error;
	}
}

/** The columns of a table (none when it does not exist), to bring an older database up to date. */
export function columnsOf(db: DatabaseSync, table: string): string[] {
	const rows = db.prepare(`PRAGMA table_info(${table})`).all();
	return rows.map((column) => String(column.name));
}
