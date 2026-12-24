// Team skills: instructions written once and used by every agent on demand (the agent reads
// the short list, then only the skill it needs, then only the files of it it needs). Stored as
// `skills/<name>/SKILL.md` in the data folder, the usual Agent Skills layout: a front matter with
// `name` and `description`, then Markdown; other text files can sit beside it (references/…,
// scripts/…). `skills.json` lists the ones switched off.
import {
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { writeJson } from "./config.js";
import { findSecret } from "./secrets.js";

/** Lowercase letters, digits and hyphens: safe as a folder name on every system. */
export const SKILL_NAME = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const MAX_DESCRIPTION_CHARS = 1024;
const MAX_SKILL_BYTES = 100_000;
/** A file beside SKILL.md: up to 3 folders deep, simple names, never a hidden one or "..". */
export const SKILL_FILE =
	/^(?:[A-Za-z0-9_][A-Za-z0-9._-]{0,63}\/){0,3}[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/;
/** On Windows, a device whatever its extension ("con.md"), or a name whose last dot is dropped. */
const WINDOWS_NAME =
	/(?:^|\/)(?:(?:con|prn|aux|nul|com\d|lpt\d)(?:\.[^/]*)?|[^/]*\.)(?:\/|$)/i;
export const MAX_FILES = 50;
export const MAX_TOTAL_BYTES = 1_000_000;

export interface SkillFile {
	path: string;
	bytes: number;
}

/** A file beside SKILL.md, with its text. */
export interface SkillText {
	path: string;
	content: string;
}

/** A skill with all its texts. */
export interface WholeSkill {
	content: string;
	files: SkillText[];
}

export interface SkillSummary {
	name: string;
	description: string;
	enabled: boolean;
}

export class Skills {
	readonly #dir: string;
	readonly #stateFile: string;

	constructor(dataDir: string) {
		this.#dir = join(dataDir, "skills");
		this.#stateFile = join(dataDir, "skills.json");
	}

	list(): SkillSummary[] {
		if (!existsSync(this.#dir)) return [];
		const disabled = this.#disabled();
		return readdirSync(this.#dir, { withFileTypes: true })
			.filter((e) => e.isDirectory() && SKILL_NAME.test(e.name))
			.flatMap((e) => {
				const text = this.read(e.name);
				if (text === undefined) return [];
				const meta = frontMatter(text);
				return [
					{
						name: e.name,
						description: meta.description ?? "",
						enabled: !disabled.has(e.name),
					},
				];
			})
			.sort((a, b) => a.name.localeCompare(b.name));
	}

	/** The whole SKILL.md, or undefined when there is no such skill. */
	read(name: string): string | undefined {
		if (!SKILL_NAME.test(name)) return undefined;
		try {
			return readFileSync(join(this.#dir, name, "SKILL.md"), "utf8");
		} catch {
			return undefined;
		}
	}

	/** Creates or replaces a skill. Throws with a readable message when the file is not valid. */
	save(name: string, content: string, enabled = true): void {
		checkSkill(name, content);
		mkdirSync(join(this.#dir, name), { recursive: true });
		writeFileSync(join(this.#dir, name, "SKILL.md"), content);
		this.setEnabled(name, enabled);
	}

	/**
	 * Saves a skill with all its files, in place of the one of that name if there is one: all of
	 * it, or nothing. Throws with every refused file, one per line.
	 */
	saveWhole(
		name: string,
		content: string,
		files: SkillText[],
		enabled = true,
	): void {
		checkWhole(name, content, files);

		// Written aside, then put in place. The dots keep these folders out of list().
		const target = join(this.#dir, name);
		const next = `${target}.new`;
		const old = `${target}.old`;
		// The last replacement was cut short: the skill is still in the old folder.
		if (existsSync(old) && !existsSync(target)) renameSync(old, target);
		for (const dir of [next, old])
			rmSync(dir, { recursive: true, force: true });
		try {
			mkdirSync(next, { recursive: true });
			for (const file of [{ path: "SKILL.md", content }, ...files]) {
				mkdirSync(dirname(join(next, file.path)), { recursive: true });
				writeFileSync(join(next, file.path), file.content);
			}
			if (existsSync(target)) renameSync(target, old);
			try {
				renameSync(next, target);
			} catch (error) {
				if (existsSync(old)) renameSync(old, target);
				throw error;
			}
			rmSync(old, { recursive: true, force: true });
		} finally {
			rmSync(next, { recursive: true, force: true });
		}
		this.setEnabled(name, enabled);
	}

	/** The files beside SKILL.md, by path. Links are left out: they could point anywhere. */
	files(name: string): SkillFile[] {
		if (this.read(name) === undefined) return [];
		const root = join(this.#dir, name);
		const found: SkillFile[] = [];
		const walk = (dir: string) => {
			for (const entry of readdirSync(dir, { withFileTypes: true })) {
				const full = join(dir, entry.name);
				const path = relative(root, full).split(sep).join("/");
				if (entry.isDirectory()) walk(full);
				else if (entry.isFile() && path !== "SKILL.md" && SKILL_FILE.test(path))
					found.push({ path, bytes: lstatSync(full).size });
			}
		};
		walk(root);
		return found.sort((a, b) => a.path.localeCompare(b.path));
	}

	/** The skill with all its files, or undefined when there is no such skill. */
	whole(name: string): WholeSkill | undefined {
		const content = this.read(name);
		if (content === undefined) return undefined;
		return {
			content,
			files: this.files(name).map(({ path }) => ({
				path,
				content: this.readFile(name, path) ?? "",
			})),
		};
	}

	/** One file beside SKILL.md, or undefined when there is none. */
	readFile(name: string, path: string): string | undefined {
		if (!this.files(name).some((f) => f.path === path)) return undefined;
		const root = realpathSync(join(this.#dir, name));
		const full = realpathSync(join(root, path));
		// A folder on the way could be a link out of the skill.
		if (!full.startsWith(root + sep)) return undefined;
		return readFileSync(full, "utf8");
	}

	/** Creates or replaces a file beside SKILL.md. Throws with a readable message when refused. */
	saveFile(name: string, path: string, content: string): void {
		if (this.read(name) === undefined)
			throw new Error(`No skill named "${name}": save its SKILL.md first.`);
		const problem = fileProblem(path, content);
		if (problem) throw new Error(problem);
		const others = this.files(name).filter((f) => f.path !== path);
		checkTotal(this.read(name) ?? "", [
			...others,
			{ path, bytes: Buffer.byteLength(content) },
		]);
		const full = join(this.#dir, name, path);
		mkdirSync(join(full, ".."), { recursive: true });
		const root = realpathSync(join(this.#dir, name));
		const folder = realpathSync(join(full, ".."));
		if (folder !== root && !folder.startsWith(root + sep))
			throw new Error("The file's folder leads out of the skill.");
		writeFileSync(full, content);
	}

	deleteFile(name: string, path: string): boolean {
		if (!this.files(name).some((f) => f.path === path)) return false;
		rmSync(join(this.#dir, name, path));
		return true;
	}

	setEnabled(name: string, enabled: boolean): void {
		const disabled = this.#disabled();
		if (enabled) disabled.delete(name);
		else disabled.add(name);
		writeJson(this.#stateFile, { disabled: [...disabled].sort() });
	}

	delete(name: string): boolean {
		if (this.read(name) === undefined) return false;
		rmSync(join(this.#dir, name), { recursive: true, force: true });
		this.setEnabled(name, true); // forget it in skills.json too
		return true;
	}

	#disabled(): Set<string> {
		try {
			const { disabled } = JSON.parse(readFileSync(this.#stateFile, "utf8"));
			return new Set(Array.isArray(disabled) ? disabled : []);
		} catch {
			return new Set();
		}
	}
}

/** Why a file beside SKILL.md is refused, or undefined. */
function fileProblem(path: string, content: string): string | undefined {
	// Windows and macOS see SKILL.md in "skill.md".
	if (!SKILL_FILE.test(path) || path.toLowerCase() === "skill.md")
		return `${path}: a file path uses letters, digits, dots, hyphens and underscores, with at most 3 folders, e.g. references/api.md.`;
	if (WINDOWS_NAME.test(path))
		return `${path}: a file path must also work on Windows: no con, nul, aux…, no dot at the end.`;
	if (Buffer.byteLength(content) > MAX_SKILL_BYTES)
		return `${path}: a file must stay under 100 KB.`;
	if (content.includes("\0")) return `${path}: not a text file.`;
	const secret = findSecret(content);
	return secret && `${path}: seems to contain a secret (${secret}).`;
}

function checkTotal(content: string, files: SkillFile[]): void {
	if (files.length > MAX_FILES)
		throw new Error(`A skill holds at most ${MAX_FILES} files.`);
	if (
		files.reduce((n, f) => n + f.bytes, Buffer.byteLength(content)) >
		MAX_TOTAL_BYTES
	)
		throw new Error("A skill and its files must stay under 1 MB in all.");
}

/** The checks a skill and all its files must pass. Throws with every refused file, one per line. */
export function checkWhole(
	name: string,
	content: string,
	files: SkillText[],
): void {
	checkSkill(name, content);
	const seen = new Set<string>();
	const problems = files.flatMap((file) => {
		// Windows and macOS see one file in "A.md" and "a.md".
		const key = file.path.toLowerCase();
		const twice = seen.has(key);
		seen.add(key);
		return twice
			? `${file.path}: given twice.`
			: (fileProblem(file.path, file.content) ?? []);
	});
	if (problems.length > 0) throw new Error(problems.join("\n"));
	checkTotal(
		content,
		files.map((f) => ({ path: f.path, bytes: Buffer.byteLength(f.content) })),
	);
}

/** The checks a skill must pass before it is saved. */
export function checkSkill(name: string, content: string): void {
	if (!SKILL_NAME.test(name))
		throw new Error(
			"A skill name uses lowercase letters, digits and hyphens (at most 64), e.g. deploy-checklist.",
		);
	if (Buffer.byteLength(content) > MAX_SKILL_BYTES)
		throw new Error(
			"A skill must stay under 100 KB: link to longer documents.",
		);
	const meta = frontMatter(content);
	if (meta.name !== name)
		throw new Error(
			`The file must start with a front matter whose name is "${name}":\n---\nname: ${name}\ndescription: When to use it.\n---`,
		);
	if (!meta.description)
		throw new Error(
			"The front matter needs a description: it is what tells the agent when to use the skill.",
		);
	if (meta.description.length > MAX_DESCRIPTION_CHARS)
		throw new Error(
			`The description must stay under ${MAX_DESCRIPTION_CHARS} characters.`,
		);
	// Every agent of the team reads skills: no credentials in them.
	const secret = findSecret(content);
	if (secret)
		throw new Error(`The skill seems to contain a secret (${secret}).`);
}

/**
 * `key: value` lines between the first two `---` lines, and texts on several lines: indented under
 * their key, after `>`, `|` or nothing. Enough for name and description.
 */
export function frontMatter(text: string): Record<string, string> {
	const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
	const fields: Record<string, string> = {};
	let key: string | undefined;
	for (const line of match?.[1]?.split(/\r?\n/) ?? []) {
		const field = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
		if (field?.[1]) {
			key = field[1];
			fields[key] = (field[2] ?? "").replace(/^[>|][+-]?\s*$/, "").trim();
		} else if (key && /^\s+\S/.test(line))
			fields[key] = `${fields[key]} ${line.trim()}`.trim();
	}
	for (const [name, value] of Object.entries(fields))
		fields[name] = value.replace(/^(["'])(.*)\1$/, "$2").trim();
	return fields;
}
