import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Event, ToolAction } from "../src/core/events.js";
import { handleEvent } from "../src/core/hooks.js";

const dir = mkdtempSync(join(tmpdir(), "free-context-hooks-"));
writeFileSync(join(dir, "gros.log"), "x".repeat(60_000));
writeFileSync(join(dir, "petit.txt"), "bonjour");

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

describe("règles d'interception", () => {
	it("bloque la lecture complète d'un gros fichier et propose ctx_index", () => {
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

	it("laisse passer une lecture partielle", () => {
		const decision = handleEvent(
			preToolUse({
				kind: "read_file",
				path: join(dir, "gros.log"),
				partial: true,
			}),
		);
		expect(decision.type).toBe("allow");
	});

	it("laisse passer un petit fichier ou un fichier absent", () => {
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
		"bloque « %s » sur un gros fichier",
		(command) => {
			expect(handleEvent(preToolUse({ kind: "shell", command })).type).toBe(
				"deny",
			);
		},
	);

	it.each(["cat gros.log | head", "grep x gros.log", "cat petit.txt"])(
		"laisse passer « %s »",
		(command) => {
			expect(handleEvent(preToolUse({ kind: "shell", command })).type).toBe(
				"allow",
			);
		},
	);
});
