import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { frontMatter, Skills } from "../src/core/skills.js";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { createServer } from "../src/server.js";
import { call, connect } from "./helpers.js";

const deploy = `---
name: deploy
description: "Deploying to production: checks before and after."
---

# Steps
1. make deploy-prod
`;

describe("team skills", () => {
	it("saves, lists, disables and deletes skills", () => {
		const skills = new Skills(mkdtempSync(join(tmpdir(), "fc-skills-")));
		expect(skills.list()).toEqual([]);
		skills.save("deploy", deploy);
		expect(skills.list()).toEqual([
			{
				name: "deploy",
				description: "Deploying to production: checks before and after.",
				enabled: true,
			},
		]);
		expect(skills.read("deploy")).toBe(deploy);
		skills.setEnabled("deploy", false);
		expect(skills.list()[0]?.enabled).toBe(false);
		expect(skills.delete("deploy")).toBe(true);
		expect(skills.list()).toEqual([]);
		expect(skills.delete("deploy")).toBe(false);
	});

	it("refuses invalid skills with a message that says how to fix them", () => {
		const skills = new Skills(mkdtempSync(join(tmpdir(), "fc-skills-")));
		expect(() => skills.save("../etc", deploy)).toThrow(/lowercase letters/);
		expect(() => skills.save("Deploy", deploy)).toThrow(/lowercase letters/);
		expect(() => skills.save("release", deploy)).toThrow(/name is "release"/);
		expect(() => skills.save("deploy", "---\nname: deploy\n---\nx")).toThrow(
			/needs a description/,
		);
		expect(() =>
			skills.save(
				"deploy",
				`${deploy}\nkey: AKIA${"IOSFODNN7EXAMPLE"}\n` /* split: no scanner alert */,
			),
		).toThrow(/secret/);
		// Never reads outside the skills folder.
		expect(skills.read("../skills.json")).toBeUndefined();
	});

	it("reads the front matter", () => {
		expect(
			frontMatter("---\r\nname: a\r\ndescription: 'b: c'\r\n---\r\nbody"),
		).toEqual({
			name: "a",
			description: "b: c",
		});
		expect(
			frontMatter("---\nname: a\ndescription: >-\n  on two\n  lines\n---\n"),
		).toEqual({ name: "a", description: "on two lines" });
		expect(frontMatter("no front matter")).toEqual({});
	});

	it("gives agents the list, then one skill on demand", async () => {
		const dataDir = mkdtempSync(join(tmpdir(), "fc-skills-"));
		const skills = new Skills(dataDir);
		skills.save("deploy", deploy);
		skills.save(
			"old",
			"---\nname: old\ndescription: Not used anymore.\n---\n",
			false,
		);
		const client = await connect(
			createServer({
				stats: new Stats(),
				store: new Store(":memory:"),
				dataDir,
			}),
		);
		const tools = (await client.listTools()).tools;
		// The description already tells the agent which skills exist.
		expect(tools.find((t) => t.name === "skill_read")?.description).toContain(
			"deploy (Deploying to production",
		);
		const list = await call(client, "skill_list");
		expect(list.text).toBe(
			"deploy: Deploying to production: checks before and after.",
		);
		expect((await call(client, "skill_read", { name: "deploy" })).text).toBe(
			deploy,
		);
		const disabled = await call(client, "skill_read", { name: "old" });
		expect(disabled.isError).toBe(true);

		// Files beside SKILL.md: listed under the instructions, read one at a time.
		skills.saveFile("deploy", "references/rollback.md", "# Rollback\n");
		const read = (await call(client, "skill_read", { name: "deploy" })).text;
		expect(read.startsWith(deploy)).toBe(true);
		expect(read).toContain("- references/rollback.md (11 bytes)");
		expect(
			(
				await call(client, "skill_read", {
					name: "deploy",
					file: "references/rollback.md",
				})
			).text,
		).toBe("# Rollback\n");
		expect(
			(
				await call(client, "skill_read", {
					name: "deploy",
					file: "../skills.json",
				})
			).isError,
		).toBe(true);
	});

	it("saves a whole skill at once, or nothing of it", () => {
		const dir = mkdtempSync(join(tmpdir(), "fc-skills-"));
		const skills = new Skills(dir);
		const file = (path: string, content = "x") => ({ path, content });
		skills.saveWhole("deploy", deploy, [file("a.md"), file("lib/b.sh")]);
		expect(skills.files("deploy").map((f) => f.path)).toEqual([
			"a.md",
			"lib/b.sh",
		]);
		// Every refusal is given, by file, and the skill stays as it was.
		const refused = [
			file("ok.md"),
			file("../up.md"),
			file("logo.png", "PNG\0"),
			file("OK.md"),
		];
		expect(() => skills.saveWhole("deploy", deploy, refused)).toThrow(
			/^\.\.\/up\.md: a file path .*\nlogo\.png: not a text file\.\nOK\.md: given twice\.$/,
		);
		expect(() =>
			skills.saveWhole(
				"deploy",
				deploy,
				Array.from({ length: 51 }, (_, i) => file(`f${i}`)),
			),
		).toThrow(/50 files/);
		// "a" cannot be a file and a folder: found while writing.
		expect(() =>
			skills.saveWhole("deploy", deploy, [file("a"), file("a/b")]),
		).toThrow();
		expect(skills.files("deploy")).toHaveLength(2);
		// Replaced: the files that are gone do not stay.
		skills.saveWhole("deploy", deploy, [file("c.md")]);
		expect(skills.files("deploy").map((f) => f.path)).toEqual(["c.md"]);
		expect(readdirSync(join(dir, "skills"))).toEqual(["deploy"]);
	});

	it("keeps files beside a skill, within limits", () => {
		const dir = mkdtempSync(join(tmpdir(), "fc-skills-"));
		const skills = new Skills(dir);
		expect(() => skills.saveFile("deploy", "a.md", "x")).toThrow(
			/SKILL.md first/,
		);
		skills.save("deploy", deploy);
		skills.saveFile("deploy", "scripts/check.sh", "echo ok\n");
		skills.saveFile("deploy", "notes.md", "n");
		expect(skills.files("deploy")).toEqual([
			{ path: "notes.md", bytes: 1 },
			{ path: "scripts/check.sh", bytes: 8 },
		]);
		// A skill made before files existed, with one put there by hand: taken as it is.
		writeFileSync(join(dir, "skills", "deploy", "extra.txt"), "by hand");
		expect(skills.readFile("deploy", "extra.txt")).toBe("by hand");
		for (const path of [
			"../x.md",
			"a/../../x",
			".hidden",
			"SKILL.md",
			"skill.md",
			"con.md",
			"lib/NUL",
			"a.",
			"a./b.md",
			"/etc/x",
			"a\\b",
			"a/b/c/d/e.md",
			"",
		])
			expect(() => skills.saveFile("deploy", path, "x"), path).toThrow(
				/file path/,
			);
		expect(skills.readFile("deploy", "../../skills.json")).toBeUndefined();
		expect(() =>
			skills.saveFile("deploy", "big.md", "x".repeat(100_001)),
		).toThrow(/100 KB/);
		expect(() =>
			skills.saveFile("deploy", "key.md", "AKIAIOSFODNN7EXAMPLE"),
		).toThrow(/secret/);
		for (let i = 0; i < 47; i++) skills.saveFile("deploy", `f${i}.md`, "x");
		expect(() => skills.saveFile("deploy", "one-more.md", "x")).toThrow(
			/50 files/,
		);
		skills.saveFile("deploy", "notes.md", "replacing one is fine");
		expect(skills.deleteFile("deploy", "notes.md")).toBe(true);
		expect(skills.deleteFile("deploy", "notes.md")).toBe(false);
		expect(skills.delete("deploy")).toBe(true);
		expect(existsSync(join(dir, "skills", "deploy"))).toBe(false);
	});
});
