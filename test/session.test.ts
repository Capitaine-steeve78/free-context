import { describe, expect, it } from "vitest";
import type { Event } from "../src/core/events.js";
import { DEFAULT_HOOK_OPTIONS, handleEvent } from "../src/core/hooks.js";
import { buildSessionGuide, SessionLog } from "../src/core/session.js";

const base = { sessionId: "s1", cwd: "/projet" };
const prompt = (text: string): Event => ({
	...base,
	type: "user_prompt",
	prompt: text,
});
const edited = (path: string): Event => ({
	...base,
	type: "post_tool_use",
	tool: "Edit",
	args: {},
	action: { kind: "write_file", path },
	result: {},
});
const ran = (command: string): Event => ({
	...base,
	type: "post_tool_use",
	tool: "Bash",
	args: {},
	action: { kind: "shell", command },
	result: {},
});
const compacted: Event = { ...base, type: "session_start", source: "compact" };

describe("session continuity", () => {
	it("re-injects a Session Guide after compaction", () => {
		const log = new SessionLog(":memory:");
		for (const event of [
			prompt("Add the login page"),
			edited("src/login.ts"),
			ran("npm test"),
		]) {
			handleEvent(event, log);
		}
		const decision = handleEvent(compacted, log);
		expect(decision.type).toBe("inject");
		const text = decision.type === "inject" ? decision.text : "";
		expect(text).toContain("Add the login page");
		expect(text).toContain("src/login.ts");
		expect(text).toContain("npm test");
	});

	it("does not mix sessions", () => {
		const log = new SessionLog(":memory:");
		handleEvent({ ...prompt("other session"), sessionId: "s2" }, log);
		expect(handleEvent(compacted, log).type).toBe("allow");
	});

	it("re-injects nothing on a normal startup", () => {
		const log = new SessionLog(":memory:");
		handleEvent(prompt("hello"), log);
		expect(
			handleEvent({ ...base, type: "session_start", source: "startup" }, log)
				.type,
		).toBe("allow");
	});

	it("lists each file once, most recent first", () => {
		const guide = buildSessionGuide([
			{ kind: "file_changed", path: "a.ts" },
			{ kind: "file_changed", path: "b.ts" },
			{ kind: "file_changed", path: "a.ts" },
		]);
		expect(guide).toMatch(/- a\.ts\n- b\.ts/);
		expect(guide?.match(/a\.ts/g)).toHaveLength(1);
	});

	it("stays within the size budget", () => {
		const entries = Array.from({ length: 200 }, (_, i) => ({
			kind: "file_changed" as const,
			path: `file-${i}.ts`,
		}));
		expect(
			buildSessionGuide(entries, undefined, 500)?.length,
		).toBeLessThanOrEqual(502);
	});

	it("recalls the first request, the long outputs and only the commands that did something", () => {
		const guide = buildSessionGuide([
			{ kind: "prompt", text: "Build the shop" },
			...Array.from({ length: 12 }, (_, i) => ({
				kind: "prompt" as const,
				text: `Request ${i}`,
			})),
			{ kind: "long_output", source: "shell-1", command: "npm test" },
			{ kind: "command", command: "git status" },
			{ kind: "command", command: "git commit -m done" },
		]);
		expect(guide).toContain("Build the shop");
		expect(guide).toContain("Request 11");
		expect(guide).not.toContain("Request 3\n");
		expect(guide).toContain("shell-1: `npm test`");
		expect(guide).toContain("git commit");
		expect(guide).not.toContain("git status");
	});

	it("tells the person that a session is heavy: once per step of the limit, again after a compaction", () => {
		const log = new SessionLog(":memory:");
		const at = (contextTokens: number | undefined, alertTokens = 100) =>
			handleEvent(prompt("go on"), log, {
				...DEFAULT_HOOK_OPTIONS,
				contextTokens,
				alertTokens,
			}).type;
		expect([undefined, 99, 130, 160, 229, 230].map((n) => at(n))).toEqual([
			"allow",
			"allow",
			"notify_user",
			"allow",
			"allow",
			"notify_user",
		]);
		handleEvent(compacted, log);
		expect([50, 110].map((n) => at(n))).toEqual(["allow", "notify_user"]);
		expect(at(1000, 0)).toBe("allow");
	});
});
