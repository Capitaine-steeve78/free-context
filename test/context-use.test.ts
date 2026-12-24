import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { contextTokens } from "../src/adapters/claude-code-transcript.js";
import { readContextUse } from "../src/dashboard/context-use.js";
import { processHook } from "../src/hook-runner.js";

const claudeDir = mkdtempSync(join(tmpdir(), "fc-claude-"));
const dir = join(claudeDir, "projects", "-work-shop");
mkdirSync(dir, { recursive: true });

const answer = (id: string, tokens: number, output: number, tool?: string) => ({
	type: "assistant",
	message: {
		id,
		usage: {
			input_tokens: 0,
			cache_read_input_tokens: tokens,
			output_tokens: output,
		},
		content: tool ? [{ type: "tool_use", id: `use-${id}`, name: tool }] : [],
	},
});
const result = (id: string, text: string) => ({
	type: "user",
	message: {
		content: [{ type: "tool_result", tool_use_id: `use-${id}`, content: text }],
	},
});
const write = (name: string, lines: unknown[]) => {
	const path = join(dir, name);
	writeFileSync(
		path,
		`${lines.map((line) => JSON.stringify(line)).join("\n")}\n{"half`,
	);
	return path;
};

const lines = [
	{ type: "user", cwd: "/work/shop", message: { content: "x".repeat(400) } },
	{
		type: "attachment",
		attachment: {
			type: "skill_listing",
			names: ["mine", "big:one"],
			content: `- mine: a\n- big:one: ${"y".repeat(400)}\n${"y".repeat(400)}`,
		},
	},
	answer("a", 1000, 50, "Bash"),
	answer("a", 1000, 100, "Bash"), // the same answer, on a second line
	result("a", "z".repeat(1200)),
	{ ...answer("side", 9999, 1), isSidechain: true },
	answer("b", 1400, 10),
];

it("shares out what the model read, without counting an answer twice", async () => {
	write("s1.jsonl", lines);
	const [use] = await readContextUse(claudeDir);
	expect(use).toMatchObject({
		project: "shop",
		calls: 2,
		compactions: 0,
		now: 1400,
		peak: 1400,
	});
	// 1000 (100 of messages) at the first call, then 100 of answer and 300 of output.
	const read = Object.fromEntries(
		Object.entries(use?.read ?? {}).map(([k, n]) => [k, Math.round(n)]),
	);
	expect(read).toEqual({
		messages: 200,
		start: 1800,
		replies: 100,
		shell: 300,
	});
	expect(use?.start.big).toBeGreaterThan(200);
	expect(Object.keys(use?.start ?? {}).sort()).toEqual(["", "big"]);
	expect(JSON.stringify(use)).not.toMatch(/xxx|yyy|zzz/);
});

it("estimates what Free-Context spared over the whole session, less what it costs", async () => {
	const own = "mcp__free-context__";
	write("s4.jsonl", [
		answer("a", 1000, 0, "Bash"),
		result("a", "[… Free-Context: this output is 20000 bytes. …]"),
		answer("b", 1100, 0, `${own}ctx_search`),
		result("b", "s".repeat(4000)),
		answer("c", 2100, 0, "Read"),
		result("c", "Free-Context: this output is 9000 bytes"), // only quoted
		answer("d", 2200, 0, "Bash"),
		// Claude Code shortens this one by itself: nothing more was spared.
		result("d", "[… Free-Context: this output is 3000000 bytes. …]"),
		{ type: "system", subtype: "compact_boundary" },
		answer("e", 500, 0),
	]);
	const uses = await readContextUse(claudeDir);
	const use = uses.find((u) => u.calls === 5);
	// 5,000 tokens at b, then 1,000 less for the search at c and d.
	expect(Math.round((use?.avoided ?? 0) / 100)).toBe(50 + 40 + 40);

	// Only the definitions of its tools, read at each call: it cost more than it spared.
	write("s5.jsonl", [
		{
			type: "attachment",
			attachment: {
				type: "prompt_snapshot",
				tools: [{ name: `${own}ctx_execute`, description: "d".repeat(2000) }],
			},
		},
		...Array.from({ length: 6 }, (_, i) => answer(`f${i}`, 1000 + i, 0)),
	]);
	const idle = (await readContextUse(claudeDir)).find((u) => u.calls === 6);
	expect(idle?.avoided).toBeLessThan(-3000);
});

it("gives the size of a session to the hook, and nothing right after a compaction", () => {
	const hook = (path: string) =>
		contextTokens({
			hook_event_name: "UserPromptSubmit",
			transcript_path: path,
		});
	expect(hook(write("s2.jsonl", lines))).toBe(1400);
	expect(
		hook(
			write("s3.jsonl", [
				...lines,
				{ type: "system", subtype: "compact_boundary" },
			]),
		),
	).toBeUndefined();
	expect(hook(join(dir, "missing.jsonl"))).toBeUndefined();
});

it("speaks to the person for a heavy session, and guides the summary", () => {
	const dataDir = mkdtempSync(join(tmpdir(), "fc-heavy-"));
	const run = (input: object, more: object) =>
		processHook(
			"claude-code",
			{ session_id: "s", cwd: dir, ...input },
			{ dataDir, ...more },
		);
	const prompt = { hook_event_name: "UserPromptSubmit", prompt: "hi" };
	const heavy = JSON.parse(run(prompt, { contextTokens: 130_000 }) ?? "");
	expect(Object.keys(heavy)).toEqual(["systemMessage"]);
	expect(heavy.systemMessage).toContain("130,000 tokens");

	// Plain text: Claude Code adds it to its instructions for the summary.
	expect(run({ hook_event_name: "PreCompact", trigger: "auto" }, {})).toMatch(
		/^Keep in the summary/,
	);
});
