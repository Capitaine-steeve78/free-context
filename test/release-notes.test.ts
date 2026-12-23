import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

it("writes a release's notes: this version's news, then the commits since the one before", () => {
	const cwd = mkdtempSync(join(tmpdir(), "fc-notes-"));
	const git = (...args: string[]) => {
		const user = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
		const run = spawnSync("git", [...user, ...args], { cwd, encoding: "utf8" });
		expect(run.status, run.stderr).toBe(0);
	};
	const commit = (title: string) =>
		git("commit", "-q", "--no-gpg-sign", "--allow-empty", "-m", title);
	const notes = (version: string) =>
		spawnSync(
			process.execPath,
			[resolve("scripts/release-notes.mjs"), version],
			{ cwd, encoding: "utf8" },
		);

	git("init", "-q", "-b", "main");
	commit("First");
	git("tag", "v0.9.0");
	commit("Second");
	// As in a real release: the tag is on a "Version X" commit that never joins main.
	git("switch", "-q", "-c", "release");
	commit("Version 0.10.0");
	git("tag", "v0.10.0");
	git("switch", "-q", "main");
	commit("Version 0.10.0");
	commit("Third **Critical security update.**");
	mkdirSync(join(cwd, ".github"));
	writeFileSync(
		join(cwd, ".github/RELEASE_NOTES.md"),
		"<!--\nHow to\n-->\n\n# v0.11.0 - New things\n\n## What's new\n\n- A tab.\n",
	);

	const minor = notes("v0.11.0").stdout;
	expect(minor).toMatch(
		/^v0\.11\.0 - New things\n\n## What's new\n\n- A tab\.\n\n## Commits\n\n- Third Critical security update\. \(\w+\)\n\n/,
	);
	expect(minor).toContain("compare/v0.10.0...v0.11.0");

	// The notes of another version are never used: a patch does without, the others stop.
	expect(notes("0.11.1").stdout).toMatch(/^v0\.11\.1\n\n## Commits\n/);
	expect(notes("v0.12.0").status).toBe(1);

	// No version before it: the whole history is not listed.
	expect(notes("v0.8.1").stdout).toMatch(/^v0\.8\.1\n\n## Upgrading\n/);
});
