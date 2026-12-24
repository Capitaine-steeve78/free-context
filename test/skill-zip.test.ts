import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readSkillZip } from "../src/core/skill-zip.js";
import { frontMatter, Skills } from "../src/core/skills.js";
import { DASHBOARD_HTML } from "../src/dashboard/page.js";

interface File {
	path: string;
	data: string | Buffer;
	/** What the .zip announces, when it lies. */
	bytes?: number;
	mode?: number;
	flags?: number;
	stored?: boolean;
}

/** A .zip with these files, written by hand so that it can also be a wrong one. */
function zip(...files: File[]): Buffer {
	const parts: Buffer[] = [];
	const list: Buffer[] = [];
	let offset = 0;
	for (const {
		path,
		data,
		bytes,
		mode = 0o100644,
		flags = 0,
		stored,
	} of files) {
		const raw = Buffer.from(data);
		const packed = stored ? raw : deflateRawSync(raw);
		const name = Buffer.from(path);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(name.length, 26);
		const entry = Buffer.alloc(46);
		entry.writeUInt32LE(0x02014b50, 0);
		entry.writeUInt16LE(flags, 8);
		entry.writeUInt16LE(stored ? 0 : 8, 10);
		entry.writeUInt32LE(crc32(raw), 16);
		entry.writeUInt32LE(packed.length, 20);
		entry.writeUInt32LE(bytes ?? raw.length, 24);
		entry.writeUInt16LE(name.length, 28);
		entry.writeUInt32LE((mode << 16) >>> 0, 38);
		entry.writeUInt32LE(offset, 42);
		parts.push(local, name, packed);
		list.push(entry, name);
		offset += 30 + name.length + packed.length;
	}
	const directory = Buffer.concat(list);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(files.length, 10);
	end.writeUInt32LE(directory.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...parts, directory, end]);
}

const text = "---\nname: report\ndescription: Monthly report.\n---\n\n1. Go.\n";
const main = { path: "report/SKILL.md", data: text };

describe("a skill in a .zip", () => {
	it("is read with its files, hidden ones left out", () => {
		const skill = readSkillZip(
			zip(
				{ path: "report/", data: "", stored: true },
				main,
				{ path: "report/references/é.md", data: "Été", stored: true },
				{ path: "report\\scripts\\build.py", data: "print(1)" },
				{ path: "report/.git/config", data: "x" },
				{ path: "__MACOSX/report/._SKILL.md", data: "x" },
				{ path: "other.txt", data: "x" },
			),
		);
		expect(skill).toEqual({
			name: "report",
			description: "Monthly report.",
			content: text,
			files: [
				{ path: "references/é.md", content: "Été" },
				{ path: "scripts/build.py", content: "print(1)" },
			],
			hidden: 2,
		});
	});

	it("is refused when it is dangerous, too big or not a skill", () => {
		const refused = (...files: File[]) =>
			expect(() => readSkillZip(zip(...files)));
		refused(main, { path: "report/../../x", data: "x" }).toThrow("leads out");
		refused(main, { path: "/etc/x", data: "x" }).toThrow("leads out");
		refused(main, { path: "C:\\x", data: "x" }).toThrow("leads out");
		refused(main, { path: "report/l", data: "/etc", mode: 0o120777 }).toThrow(
			"a link",
		);
		refused({ ...main, flags: 1 }).toThrow("password");
		refused(main, { path: "report/big", data: "a".repeat(1_000_000) }).toThrow(
			"1 MB",
		);
		// It announces less than it holds.
		refused(main, {
			path: "report/bomb",
			data: "a".repeat(5_000_000),
			bytes: 10,
		}).toThrow("damaged");
		refused(
			main,
			...Array.from({ length: 51 }, (_, i) => ({
				path: `report/${i}`,
				data: "x",
			})),
		).toThrow("50 files");
		refused(
			main,
			{ path: "report/a.md", data: "x" },
			{ path: "report/a.md", data: "y" },
		).toThrow("given twice");
		refused(main, {
			path: "report/i.png",
			data: Buffer.from([0xff, 0xd8]),
		}).toThrow("not a text file");
		refused({ path: "a.md", data: "x" }).toThrow("no SKILL.md");
		refused(main, { path: "b/SKILL.md", data: text }).toThrow("several skills");
		expect(() => readSkillZip(Buffer.from("not a zip"))).toThrow("damaged");
		const cut = zip(main);
		expect(() => readSkillZip(cut.subarray(40))).toThrow("damaged");
	});
});

describe("the page's SKILL.md", () => {
	const from = DASHBOARD_HTML.indexOf("function splitSkill");
	const code = DASHBOARD_HTML.slice(
		from,
		DASHBOARD_HTML.indexOf("/** What is typed for the description", from),
	);
	const { splitSkill, joinSkill } = new Function(
		`${code}; return { splitSkill, joinSkill };`,
	)() as {
		splitSkill: (text: string) => { head: string; body: string };
		joinSkill: (
			head: string,
			name: string,
			when: string,
			body: string,
		) => string;
	};

	it("changes the name and description, and keeps the rest", () => {
		const { head, body } = splitSkill(
			"---\r\nname: old\r\ndescription: >-\r\n  First.\r\n\r\n  Second.\r\nlicense: MIT\r\nmetadata:\r\n  a: b\r\n---\r\n\r\n# Steps\r\n---\r\nEnd",
		);
		expect(body).toBe("# Steps\r\n---\r\nEnd");
		const joined = joinSkill(head, "new", 'Before: a "release"', body);
		expect(joined).toBe(
			'---\nname: new\ndescription: >-\n  Before: a "release"\nlicense: MIT\nmetadata:\n  a: b\n---\n\n# Steps\r\n---\r\nEnd',
		);
		expect(frontMatter(joined).description).toBe('Before: a "release"');
		expect(splitSkill(joined).body).toBe(body);
		// Accepted by the server.
		new Skills(mkdtempSync(join(tmpdir(), "fc-skills-"))).save("new", joined);
	});

	it("gives a front matter to a text without one", () => {
		const { head, body } = splitSkill("# Steps\n");
		expect(joinSkill(head, "a", "When.", body)).toBe(
			"---\nname: a\ndescription: >-\n  When.\n---\n\n# Steps\n",
		);
	});
});
