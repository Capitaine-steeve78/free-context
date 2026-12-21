import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Event, ToolAction } from "../src/core/events.js";
import { handleEvent } from "../src/core/hooks.js";

const dir = mkdtempSync(join(tmpdir(), "free-context-hooks-"));
writeFileSync(join(dir, "gros.log"), "x".repeat(60_000));
writeFileSync(join(dir, "petit.txt"), "bonjour");
writeFileSync(join(dir, "capture.png"), "x".repeat(60_000));

function preToolUse(action: ToolAction): Event {
	return {
		type: "pre_tool_use",
		sessionId: "s",
		cwd: dir,
		tool: "t",
		args: {},
		action,
	};
}

describe("interception rules", () => {
	it("blocks a full read of a large file and suggests ctx_index", () => {
		const decision = handleEvent(
			preToolUse({
				kind: "read_file",
				path: join(dir, "gros.log"),
				partial: false,
			}),
		);
		expect(decision).toMatchObject({
			type: "deny",
			message: expect.stringContaining("ctx_index"),
		});
	});

	it("lets a large image through: it cannot be indexed as text", () => {
		const decision = handleEvent(
			preToolUse({
				kind: "read_file",
				path: join(dir, "capture.png"),
				partial: false,
			}),
		);
		expect(decision).toEqual({ type: "allow" });
	});

	it("lets a partial read through", () => {
		const decision = handleEvent(
			preToolUse({
				kind: "read_file",
				path: join(dir, "gros.log"),
				partial: true,
			}),
		);
		expect(decision.type).toBe("allow");
	});

	it("lets a small file or a missing file through", () => {
		expect(
			handleEvent(
				preToolUse({ kind: "read_file", path: "petit.txt", partial: false }),
			).type,
		).toBe("allow");
		expect(
			handleEvent(
				preToolUse({ kind: "read_file", path: "absent.txt", partial: false }),
			).type,
		).toBe("allow");
	});

	it.each(["cat gros.log", 'type "gros.log"', "Get-Content gros.log"])(
		"blocks '%s' on a large file",
		(command) => {
			expect(handleEvent(preToolUse({ kind: "shell", command })).type).toBe(
				"deny",
			);
		},
	);

	it.each(["cat gros.log | head", "grep x gros.log", "cat petit.txt"])(
		"lets '%s' through",
		(command) => {
			expect(handleEvent(preToolUse({ kind: "shell", command })).type).toBe(
				"allow",
			);
		},
	);
});
