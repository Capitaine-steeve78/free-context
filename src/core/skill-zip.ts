// Reads a skill from a .zip file. Such a file often comes from the internet: nothing is written on
// the disk, every size is checked before it is unpacked, and links and paths leading out are refused.
import { crc32, inflateRawSync } from "node:zlib";
import { frontMatter, MAX_FILES, MAX_TOTAL_BYTES } from "./skills.js";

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
	let all: Entry[];
	try {
		all = entries(zip);
	} catch (error) {
		// A size or a position that leads out of the file.
		if (error instanceof RangeError) throw new Error(DAMAGED);
		throw error;
	}
	const visible = all.filter(({ path }) => !/(^|\/)(\.|__MACOSX\/)/.test(path));
	const mains = visible.filter(({ path }) => /(^|\/)SKILL\.md$/.test(path));
	if (mains.length === 0) throw new Error("This .zip has no SKILL.md.");
	// The one nearest to the top; a skill may hold another as an example.
	const depth = ({ path }: Entry) => path.split("/").length;
	const top = Math.min(...mains.map(depth));
	const [main, second] = mains.filter((entry) => depth(entry) === top);
	if (!main || second)
		throw new Error("This .zip holds several skills: import them one by one.");
	const folder = main.path.slice(0, -"SKILL.md".length);
	const own = visible.filter(({ path }) => path.startsWith(folder));

	// Before unpacking anything: a small .zip can hold gigabytes.
	if (own.length > MAX_FILES + 1)
		throw new Error(`A skill holds at most ${MAX_FILES} files.`);
	if (own.reduce((sum, { bytes }) => sum + bytes, 0) > MAX_TOTAL_BYTES)
		throw new Error(TOO_BIG);

	const problems: string[] = [];
	const texts = new Map<string, string>();
	for (const entry of own) {
		const path = entry.path.slice(folder.length);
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
		hidden: all.length - visible.length,
	};
}

/** The files listed at the end of the .zip (its "central directory"), folders left out. */
function entries(zip: Buffer): Entry[] {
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
		// The file's type on Linux and macOS, in the high half of its attributes.
		if (((zip.readUInt32LE(at + 38) >>> 16) & 0xf000) === 0xa000)
			throw new Error(`${path}: a link, not a file.`);
		if (flags & 1) throw new Error("This .zip is protected by a password.");
		if (!path.endsWith("/"))
			found.push({
				path,
				method: zip.readUInt16LE(at + 10),
				crc: zip.readUInt32LE(at + 16),
				packed: zip.readUInt32LE(at + 20),
				bytes: zip.readUInt32LE(at + 24),
				offset: zip.readUInt32LE(at + 42),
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
