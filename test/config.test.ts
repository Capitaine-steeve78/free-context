import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/core/config.js";

describe("config", () => {
	it("honors FREE_CONTEXT_DATA_DIR", () => {
		expect(loadConfig({ FREE_CONTEXT_DATA_DIR: "/x" }, "linux").dataDir).toBe(
			"/x",
		);
	});
	it("uses LOCALAPPDATA on Windows", () => {
		expect(loadConfig({ LOCALAPPDATA: "C:\\L" }, "win32").dataDir).toMatch(
			/^C:\\L[\\/]free-context$/,
		);
	});
});
