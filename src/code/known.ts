// Does the project have a code graph? Apart from graph.ts, whose parsers a hook must not load.
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { isInside, realPath } from "../core/project.js";

/** True when the project, or a folder of it, was indexed by the code_* tools. */
export function hasCodeGraph(indexFile: string, cwd: string): boolean {
	if (!existsSync(indexFile)) return false;
	const project = realPath(process.env.CLAUDE_PROJECT_DIR ?? cwd);
	let db: DatabaseSync | undefined;
	try {
		db = new DatabaseSync(indexFile, { readOnly: true });
		const roots = db.prepare("SELECT root FROM code_roots").all();
		return roots.some(({ root }) => isInside(String(root), project));
	} catch {
		return false; // no graph yet, or the index is busy: only a piece of advice is lost
	} finally {
		db?.close();
	}
}
