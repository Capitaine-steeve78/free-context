// Reads a skill from a .zip file, or every skill of a repository's. Such a file often comes from the
// internet: nothing is written on the disk, every size is checked before it is unpacked, and links
// and paths leading out are refused.
import { crc32, inflateRawSync } from "node:zlib";
import {
	checkWhole,
	frontMatter,
	MAX_FILES,
	MAX_TOTAL_BYTES,
} from "./skills.js";

const TOO_BIG = "A skill and its files must stay under 1 MB in all.";
const DAMAGED =
	"This .zip file cannot be read: it is damaged, or of a kind not supported.";

interface Entry {
	path: string;
	method: number;
	crc: number;
	packed: number;
	bytes: number;
	/** Where its data starts, after a header of its own. */
	offset: number;
	/** A link to another place, not a file. */
	link: boolean;
}

export interface ZippedSkill {
	/** From its front matter, or its folder; empty when neither gives one. */
	name: string;
	description: string;
	content: string;
	files: { path: string; content: string }[];
	/** Hidden files (.git, .DS_Store…), left out. */
	hidden: number;
}

/** The skill of a .zip, to be shown before it is saved. Throws with what is wrong with the file. */
export function readSkillZip(zip: Buffer): ZippedSkill {
	const all = entries(zip);
	const link = all.find((entry) => entry.link);
	if (link) throw new Error(`${link.path}: a link, not a file.`);
	const visible = all.filter(isVisible);
	const mains = visible.filter(isMain);
	if (mains.length === 0) throw new Error("This .zip has no SKILL.md.");
	// The one nearest to the top; a skill may hold another as an example.
	const top = Math.min(...mains.map(depth));
	const [main, second] = mains.filter((entry) => depth(entry) === top);
	if (!main || second)
		throw new Error("This .zip holds several skills: import them one by one.");
	return {
		...readSkill(zip, main, visible),
		hidden: all.length - visible.length,
	};
}

/** Past these, a repository is refused: it is not a list of skills to choose from. */
const MAX_REPO_SKILLS = 300;
const MAX_REPO_BYTES = 30_000_000;

export interface RepoSkills {
	/** The commit the .zip was made from. */
	commit: string;
	skills: (Omit<ZippedSkill, "hidden"> & { path: string })[];
	/** The skills that cannot be installed, with the reason. */
	refused: { path: string; reason: string }[];
	/** Other repositories its Claude Code marketplace file points to. */
	elsewhere: string[];
}

/** The skills of a repository, from the .zip GitHub makes of a commit. */
export function readRepoZip(zip: Buffer): RepoSkills {
	const all = entries(zip);
	// Git writes the commit as the comment of the .zip; everything is in one folder.
	const commit = zip.toString("latin1", zip.length - 40);
	const root = `${all[0]?.path.split("/")[0]}/`;
	if (!/^[0-9a-f]{40}$/.test(commit) || !all.every((e) => inside(e, root)))
		throw new Error(DAMAGED);
	const visible = all.filter(isVisible);
	const found = visible.filter(isMain).sort((a, b) => depth(a) - depth(b));
	// With other skills, a SKILL.md at the top would take them all as its own files.
	const mains = found.filter(
		(e) => found.length === 1 || e.path !== `${root}SKILL.md`,
	);
	if (mains.length > MAX_REPO_SKILLS)
		throw new Error(
			`This repository holds more than ${MAX_REPO_SKILLS} skills.`,
		);

	const result: RepoSkills = {
		commit,
		skills: [],
		refused: [],
		elsewhere: otherRepos(zip, all, root),
	};
	const folders: string[] = [];
	const names = new Set<string>();
	let bytes = 0;
	for (const main of mains) {
		const folder = main.path.slice(0, -"SKILL.md".length);
		// A skill may hold another as an example.
		if (folders.some((f) => folder.startsWith(f))) continue;
		folders.push(folder);
		const path = folder.slice(root.length, -1) || "SKILL.md";
		try {
			const skill = readSkill(zip, main, visible);
			// A command only a person starts, in Claude Code: not for an agent to read.
			if (frontMatter(skill.content)["disable-model-invocation"] === "true")
				continue;
			checkWhole(skill.name, skill.content, skill.files);
			if (names.has(skill.name))
				throw new Error(
					`Another skill of this repository is named "${skill.name}".`,
				);
			names.add(skill.name);
			for (const text of [skill.content, ...skill.files.map((f) => f.content)])
				bytes += Buffer.byteLength(text);
			result.skills.push({ ...skill, path });
		} catch (error) {
			const reason = (error as Error).message.split("\n")[0] ?? "";
			result.refused.push({ path, reason });
		}
		if (bytes > MAX_REPO_BYTES)
			throw new Error("The skills of this repository are too big: over 30 MB.");
	}
	return result;
}

/** owner/repo of the plugins a marketplace file takes from other repositories. */
function otherRepos(zip: Buffer, all: Entry[], root: string): string[] {
	const file = all.find(
		(e) => e.path === `${root}.claude-plugin/marketplace.json`,
	);
	if (!file || file.link || file.bytes > MAX_TOTAL_BYTES) return [];
	try {
		const { plugins } = JSON.parse(unpack(zip, file).toString("utf8"));
		const repos = (plugins as { source?: { repo?: string; url?: string } }[])
			.map(({ source }) => source?.repo ?? source?.url ?? "")
			.map(
				(from) =>
					/^(?:https:\/\/github\.com\/)?([\w-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(
						from,
					)?.[1] ?? "",
			);
		return [...new Set(repos.filter(Boolean))].slice(0, MAX_REPO_SKILLS);
	} catch {
		return []; // only a hint: a wrong file hides nothing that could be installed
	}
}

const isVisible = ({ path }: Entry) => !/(^|\/)(\.|__MACOSX\/)/.test(path);
const isMain = ({ path }: Entry) => /(^|\/)SKILL\.md$/.test(path);
const inside = ({ path }: Entry, folder: string) => path.startsWith(folder);
const depth = ({ path }: Entry) => path.split("/").length;

/** One skill: its SKILL.md, and the files of its folder among `visible`. */
function readSkill(
	zip: Buffer,
	main: Entry,
	visible: Entry[],
): Omit<ZippedSkill, "hidden"> {
	const folder = main.path.slice(0, -"SKILL.md".length);
	const own = visible.filter((entry) => inside(entry, folder));

	// Before unpacking anything: a small .zip can hold gigabytes.
	if (own.length > MAX_FILES + 1)
		throw new Error(`A skill holds at most ${MAX_FILES} files.`);
	if (own.reduce((sum, { bytes }) => sum + bytes, 0) > MAX_TOTAL_BYTES)
		throw new Error(TOO_BIG);

	const problems: string[] = [];
	const texts = new Map<string, string>();
	for (const entry of own) {
		const path = entry.path.slice(folder.length);
		if (entry.link) {
			problems.push(`${path}: a link, not a file.`);
			continue;
		}
		if (texts.has(path)) problems.push(`${path}: given twice.`);
		const data = unpack(zip, entry);
		try {
			texts.set(path, new TextDecoder("utf-8", { fatal: true }).decode(data));
		} catch {
			problems.push(`${path}: not a text file.`);
		}
	}
	if (problems.length > 0) throw new Error(problems.join("\n"));

	const content = texts.get("SKILL.md") ?? "";
	texts.delete("SKILL.md");
	const meta = frontMatter(content);
	return {
		name: meta.name || (folder.split("/").at(-2) ?? ""),
		description: meta.description ?? "",
		content,
		files: [...texts].map(([path, text]) => ({ path, content: text })),
	};
}

/** The files listed at the end of the .zip. Throws when it is damaged. */
function entries(zip: Buffer): Entry[] {
	try {
		return readDirectory(zip);
	} catch (error) {
		// A size or a position that leads out of the file.
		if (error instanceof RangeError) throw new Error(DAMAGED);
		throw error;
	}
}

/** The .zip's "central directory", folders left out. */
function readDirectory(zip: Buffer): Entry[] {
	// The end record: 22 bytes, then a comment of at most 65,535.
	const end = zip.lastIndexOf(Buffer.from("PK\x05\x06"));
	if (end < 0 || end < zip.length - 22 - 0xffff) throw new Error(DAMAGED);
	const count = zip.readUInt16LE(end + 10);
	let at = zip.readUInt32LE(end + 16);
	const found: Entry[] = [];
	for (let i = 0; i < count; i++) {
		if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error(DAMAGED);
		const flags = zip.readUInt16LE(at + 8);
		const nameEnd = at + 46 + zip.readUInt16LE(at + 28);
		// Some Windows programs write "\" between folders.
		const path = zip.toString("utf8", at + 46, nameEnd).replaceAll("\\", "/");
		if (path.startsWith("/") || /^[A-Za-z]:|(^|\/)\.\.(\/|$)/.test(path))
			throw new Error(`${path}: leads out of the .zip.`);
		if (flags & 1) throw new Error("This .zip is protected by a password.");
		if (!path.endsWith("/"))
			found.push({
				path,
				method: zip.readUInt16LE(at + 10),
				crc: zip.readUInt32LE(at + 16),
				packed: zip.readUInt32LE(at + 20),
				bytes: zip.readUInt32LE(at + 24),
				offset: zip.readUInt32LE(at + 42),
				// The file's type on Linux and macOS, in the high half of its attributes.
				link: ((zip.readUInt32LE(at + 38) >>> 16) & 0xf000) === 0xa000,
			});
		at = nameEnd + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
	}
	return found;
}

/** A file's bytes, never more than the size it announced. */
function unpack(zip: Buffer, entry: Entry): Buffer {
	try {
		const start =
			entry.offset +
			30 +
			zip.readUInt16LE(entry.offset + 26) +
			zip.readUInt16LE(entry.offset + 28);
		const packed = zip.subarray(start, start + entry.packed);
		const data =
			entry.method === 8
				? inflateRawSync(packed, { maxOutputLength: entry.bytes || 1 })
				: packed;
		if (
			(entry.method === 0 || entry.method === 8) &&
			data.length === entry.bytes &&
			crc32(data) === entry.crc
		)
			return data;
	} catch {
		// Damaged data, or more of it than announced.
	}
	throw new Error(DAMAGED);
}
