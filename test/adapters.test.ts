import { describe, expect, it } from "vitest";
import { adapters, getAdapter } from "../src/adapters/index.js";
import { runAdapterContract } from "./adapter-contract.js";

for (const adapter of adapters) runAdapterContract(adapter);

describe("adapter registry", () => {
	it("finds an adapter by its id", () => {
		expect(getAdapter("claude-code").info.name).toBe("Claude Code");
	});
	it("explains which agents exist when the id is unknown", () => {
		expect(() => getAdapter("zed")).toThrow(/claude-code/);
	});
});
