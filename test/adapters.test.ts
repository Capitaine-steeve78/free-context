import { describe, expect, it } from "vitest";
import { adapters, getAdapter } from "../src/adapters/index.js";
import { runAdapterContract } from "./adapter-contract.js";

for (const adapter of adapters) runAdapterContract(adapter);

describe("registre des adaptateurs", () => {
	it("retrouve un adaptateur par son id", () => {
		expect(getAdapter("claude-code").info.name).toBe("Claude Code");
	});
	it("explique quels agents existent quand l'id est inconnu", () => {
		expect(() => getAdapter("zed")).toThrow(/claude-code/);
	});
});
