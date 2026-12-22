// What every SQLite file of Free-Context needs: opening it, and a few helpers on it.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Opens a database, creating its folder. ":memory:" gives a disposable one. */
export function openDatabase(path: string): DatabaseSync {
	if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
	return new DatabaseSync(path);
}

/** Runs `work` in one transaction: all of its writes are kept, or none. */
export function transaction(db: DatabaseSync, work: () => void): void {
	db.exec("BEGIN");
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
