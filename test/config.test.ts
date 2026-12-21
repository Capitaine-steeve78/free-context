import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/core/config.js";

describe("config", () => {
	it("honors FREE_CONTEXT_DATA_DIR", () => {
		expect(loadConfig({ FREE_CONTEXT_DATA_DIR: "/x" }, "linux").dataDir).toBe(
			"/x",
		);
	});
	it("uses ~/.free-context on Windows, with the old AppData folder copied once", () => {
		const home = mkdtempSync(join(tmpdir(), "fc-home-"));
		const appData = join(home, "AppData", "Local");
		mkdirSync(join(appData, "free-context"), { recursive: true });
		writeFileSync(join(appData, "free-context", "embeddings.json"), "old");
		const env = { USERPROFILE: home, LOCALAPPDATA: appData };
		const { dataDir } = loadConfig(env, "win32");
		expect(dataDir).toBe(join(home, ".free-context"));
		expect(readFileSync(join(dataDir, "embeddings.json"), "utf8")).toBe("old");
		// Only once: later changes to the old folder are not copied again.
		writeFileSync(join(appData, "free-context", "stats.sqlite"), "late");
		loadConfig(env, "win32");
		expect(existsSync(join(dataDir, "stats.sqlite"))).toBe(false);
	});
});
