import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/core/config.js";

describe("config", () => {
	it("respecte FREE_CONTEXT_DATA_DIR", () => {
		expect(loadConfig({ FREE_CONTEXT_DATA_DIR: "/x" }, "linux").dataDir).toBe(
			"/x",
		);
	});
	it("utilise LOCALAPPDATA sous Windows", () => {
		expect(loadConfig({ LOCALAPPDATA: "C:\\L" }, "win32").dataDir).toMatch(
			/^C:\\L[\\/]free-context$/,
		);
	});
});
