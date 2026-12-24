// Windows: the running program is moved aside before the new one takes its name. When that
// second step fails, the old program must be back.
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { assetName, update } from "../src/update.js";

vi.mock("node:fs", async (original) => {
	const fs = await original<typeof import("node:fs")>();
	return {
		...fs,
		renameSync: (from: string, to: string) => {
			if (from.includes(".new")) throw new Error("EPERM: locked");
			fs.renameSync(from, to);
		},
	};
});

const { platform } = process;
afterEach(() => {
	Object.defineProperty(process, "platform", { value: platform });
});

it.skipIf(process.arch !== "x64")(
	"puts the old program back when the new one cannot take its place",
	async () => {
		Object.defineProperty(process, "platform", { value: "win32" });
		const dir = mkdtempSync(join(tmpdir(), "fc-rollback-"));
		const executable = join(dir, "free-context.exe");
		writeFileSync(executable, "old binary");
		const digest = createHash("sha256").update("new binary").digest("hex");
		const github = (async (url: string | URL | Request) =>
			String(url) === "https://x/bin"
				? new Response("new binary")
				: Response.json([
						{
							tag_name: "v99.0.0",
							assets: [
								{
									name: assetName(),
									browser_download_url: "https://x/bin",
									digest: `sha256:${digest}`,
								},
							],
						},
					])) as typeof fetch;
		await expect(update(dir, { executable, fetchFn: github })).rejects.toThrow(
			/locked/,
		);
		expect(readFileSync(executable, "utf8")).toBe("old binary");
		expect(readdirSync(dir).sort()).toEqual(["free-context.exe", "versions"]);
		// Nothing was replaced, so nothing is kept.
		expect(readdirSync(join(dir, "versions"))).toEqual([]);
	},
);
