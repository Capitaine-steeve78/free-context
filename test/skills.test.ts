import { mkdtempSync } from "node:fs";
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
	});
});
