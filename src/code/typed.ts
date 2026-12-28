// What the extractors of the languages that write their types (Go, Rust, Java) have in common:
// with the type of `store`, `store.get()` leads to one method instead of every "get".
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { insideProject, realPath } from "../core/project.js";

/** The type of a variable that was seen, but whose type is not known: nothing to link. */
export const UNKNOWN = "";

/** The variables in sight and their types, from the innermost block outwards. */
export class Scopes {
	readonly #blocks: Map<string, string>[] = [new Map()];

	/** Runs `work` in a block of its own: what it declares is gone afterwards. */
	within(work: () => void): void {
		this.#blocks.push(new Map());
		work();
		this.#blocks.pop();
	}

	declare(name: string | undefined, type: string): void {
		if (name) this.#blocks.at(-1)?.set(name, type);
	}

	/** Undefined when no variable has this name: a package, a class, a function… */
	typeOf(name: string): string | undefined {
		return this.#blocks.findLast((block) => block.has(name))?.get(name);
	}
}

/** The `file` (go.mod, Cargo.toml) of each folder above the project's `extension` sources. */
export function manifests(
	root: string,
	paths: Set<string>,
	extension: string,
	file: string,
): { dir: string; text: string }[] {
	const dirs = new Set<string>();
	for (const path of paths) {
		if (!path.endsWith(extension)) continue;
		for (
			let dir = posix.dirname(path);
			!dirs.has(dir);
			dir = posix.dirname(dir)
		)
			dirs.add(dir);
	}
	return [...dirs].flatMap((dir) => {
		try {
			const real = insideProject(posix.join(dir, file), realPath(root));
			return [{ dir, text: readFileSync(real, "utf8") }];
		} catch {
			return []; // none in this folder, or a link that leaves the project
		}
	});
}
