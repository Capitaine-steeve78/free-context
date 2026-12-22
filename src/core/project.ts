// The project the tools may touch. It is fixed by the server (the folder the agent started it
// in), never by the agent: a `cwd` or `path` chosen by the agent, or a text it read, must not
// widen what the sandbox opens or what Free-Context reads (pentest of 2026-12-21, findings 1, 3, 5).
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

/** The project folder: CLAUDE_PROJECT_DIR when the agent sets it, else the server's folder. */
export function projectRoot(): string {
	return realpathSync(resolve(process.env.CLAUDE_PROJECT_DIR ?? process.cwd()));
}

/**
 * The project's team Protect rules. They are the project's, not those of the folder worked in:
 * `cwd` only counts when the agent does not say where the project is.
 */
export function teamProtectFile(cwd = process.cwd()): string {
	return join(
		process.env.CLAUDE_PROJECT_DIR ?? cwd,
		".free-context",
		"protect.json",
	);
}

/** `path` with its links followed, or as it is when it does not exist. */
export function realPath(path: string): string {
	try {
		return realpathSync(path);
	} catch {
		return path;
	}
}

/** True when `child` is `parent` or inside it. Both must already be real paths. */
export function isInside(child: string, parent: string): boolean {
	const path = relative(parent, child);
	return path === "" || (!path.startsWith("..") && !isAbsolute(path));
}

/**
 * True for a folder that cannot be a project: a disk root, the home folder or one of its
 * parents. Some apps start their tools there; opening it would open every file of the user.
 */
export function isTooBroad(dir: string): boolean {
	const home = realPath(resolve(homedir()));
	return dirname(dir) === dir || isInside(home, dir);
}

/**
 * The real path of `path` (relative to the project), refused when it leads outside the project,
 * including through a symbolic link, or when the project itself is too broad.
 */
export function insideProject(path: string, root = projectRoot()): string {
	if (isTooBroad(root))
		throw new Error(
			`The project folder is ${root}, which is too broad (a disk root or the home folder). Start the agent in the project, or set CLAUDE_PROJECT_DIR.`,
		);
	const real = realpathSync(resolve(root, path));
	if (!isInside(real, root))
		throw new Error(`Refused: ${path} is outside the project (${root}).`);
	return real;
}
