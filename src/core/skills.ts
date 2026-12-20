// Team skills: instructions written once and used by every agent on demand (the agent reads
// the short list, then only the skill it needs). Stored as `skills/<name>/SKILL.md` in the data
// folder, the usual Agent Skills layout: a front matter with `name` and `description`, then
// Markdown. `skills.json` lists the ones switched off.
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { findSecret } from "./secrets.js";

/** Lowercase letters, digits and hyphens: safe as a folder name on every system. */
export const SKILL_NAME = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const MAX_DESCRIPTION_CHARS = 1024;
const MAX_SKILL_BYTES = 100_000;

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

	setEnabled(name: string, enabled: boolean): void {
		const disabled = this.#disabled();
		if (enabled) disabled.delete(name);
		else disabled.add(name);
		writeFileSync(
			this.#stateFile,
			`${JSON.stringify({ disabled: [...disabled].sort() }, null, "\t")}\n`,
		);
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

/** `key: value` lines between the first two `---` lines. Enough for name and description. */
export function frontMatter(text: string): Record<string, string> {
	const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
	const fields: Record<string, string> = {};
	for (const line of match?.[1]?.split(/\r?\n/) ?? []) {
		const field = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
		if (field?.[1])
			fields[field[1]] = (field[2] ?? "")
				.replace(/^(["'])(.*)\1$/, "$2")
				.trim();
	}
	return fields;
}
