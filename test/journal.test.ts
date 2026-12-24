import {
	appendFileSync,
	mkdtempSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	forgetImported,
	importJournal,
	readJournal,
} from "../src/core/journal.js";
import { processHook } from "../src/hook-runner.js";

const newDir = () => mkdtempSync(join(tmpdir(), "fc-journal-"));

/** Runs the hook on a command that a default rule blocks; the rules file is `protect`. */
function blocked(protect: object, owner?: string) {
	const dataDir = newDir();
	writeFileSync(join(dataDir, "protect.json"), JSON.stringify(protect));
	const answer = processHook(
		"claude-code",
		{
			session_id: "../thread-1",
			cwd: "/work/shop",
			hook_event_name: "PreToolUse",
			tool_name: "Bash",
			tool_input: { command: "API_TOKEN=s3cret-0123456789abcdef rm -rf ~" },
		},
		{ dataDir, ...(owner ? { owner } : {}) },
	);
	return { dataDir, answer };
}

describe("journal of the Protect rules", () => {
	it("notes what a rule blocks, and copies it without the command", () => {
		const folder = join(newDir(), "journals");
		const { dataDir, answer } = blocked({ journal: folder });
		expect(answer).toContain("deny");
		expect(readJournal(dataDir).entries).toMatchObject([
			{
				rule: "rm-rf-large",
				decision: "deny",
				audit: false,
				project: "/work/shop",
				action: { command: expect.stringContaining("rm -rf ~") },
			},
		]);
		const local = readFileSync(join(dataDir, "protect-audit.jsonl"), "utf8");
		expect(local).not.toContain("s3cret");
		// The session's name cannot lead out of the folder.
		const copy = readFileSync(join(folder, "thread-1.jsonl"), "utf8");
		expect(copy).toContain("rm-rf-large");
		expect(copy).not.toContain("s3cret");
	});

	it("still blocks when the journal cannot be written", () => {
		const file = join(newDir(), "file");
		writeFileSync(file, "");
		expect(blocked({ journal: join(file, "sub") }).answer).toContain("deny");
	});

	it("does not note a member's refusals on a team server", () => {
		const { dataDir } = blocked({}, "ann");
		expect(readJournal(dataDir).entries).toEqual([]);
		const audited = blocked({ mode: "audit" }, "ann");
		expect(readJournal(audited.dataDir).entries).toHaveLength(1);
	});

	it("imports a thread once, newest first, without its unreadable lines", () => {
		const folder = newDir();
		const { dataDir } = blocked({ journal: folder });
		const line = readFileSync(join(folder, "thread-1.jsonl"), "utf8");
		const later = line.replace(/"at":"\d{4}/, '"at":"2999');
		const text = `${line}${later}not json\n{"at":"now"}\n`;
		expect(importJournal(dataDir, "Fix it", text)).toEqual({
			added: 2,
			known: 0,
			refused: 2,
		});
		expect(importJournal(dataDir, "Other name", text)).toMatchObject({
			added: 0,
			known: 2,
		});
		const { entries, imported } = readJournal(dataDir);
		expect(imported).toBe(true);
		expect(entries).toHaveLength(3);
		expect(entries[0]).toMatchObject({ thread: "Fix it" });
		expect(entries[0]?.at).toMatch(/^2999/);
		forgetImported(dataDir);
		expect(readJournal(dataDir)).toMatchObject({ imported: false });
	});

	it("shows an imported line without its invisible characters", () => {
		const dataDir = newDir();
		importJournal(
			dataDir,
			"a\u202eb",
			JSON.stringify({
				at: "2026-01-01T10:00:00Z",
				rule: "x",
				level: "default",
				decision: "ask",
				action: { kind: "read_file", path: "/a/\u202e\u001b[2Jb" },
			}),
		);
		expect(readJournal(dataDir).entries).toMatchObject([
			{ thread: "ab", action: { path: "/a/[2Jb" } },
		]);
	});

	it("reads the lines written before v0.9.7, all from audit mode", () => {
		const dataDir = newDir();
		appendFileSync(
			join(dataDir, "protect-audit.jsonl"),
			'{"at":"2026-01-01T10:00:00.000Z","rule":"read-env-file","level":"default","action":{"kind":"read_file","path":"/a/.env","partial":false},"decision":"ask"}\n',
		);
		expect(readJournal(dataDir).entries).toMatchObject([
			{ audit: true, action: { path: "/a/.env" } },
		]);
	});
});
