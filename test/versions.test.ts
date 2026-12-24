import { createHash } from "node:crypto";
import {
	existsSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assetName, update } from "../src/update.js";
import { lookForUpdate } from "../src/update-watch.js";
import {
	changeVersion,
	readVersions,
	restoreVersion,
} from "../src/versions.js";

function setup() {
	const dir = mkdtempSync(join(tmpdir(), "fc-versions-"));
	const executable = join(dir, "free-context.exe");
	writeFileSync(executable, "binary 1.0.0");
	let installed = "1.0.0";
	return {
		dir,
		executable,
		install(version: string) {
			const binary = Buffer.from(`binary ${version}`);
			changeVersion(dir, executable, binary, installed, version);
			installed = version;
		},
		restore(version: string) {
			const message = restoreVersion(dir, version, installed, executable);
			installed = version;
			return message;
		},
		kept: () => readVersions(dir).kept.map(({ version }) => version),
		left: () => readVersions(dir).left,
		program: () => readFileSync(executable, "utf8"),
	};
}

/** GitHub with one release, published long ago. */
function github(version: string): typeof fetch {
	const binary = `binary ${version}`;
	const digest = createHash("sha256").update(binary).digest("hex");
	return (async (url: string | URL | Request) =>
		String(url) === "https://x/bin"
			? new Response(binary)
			: Response.json([
					{
						tag_name: `v${version}`,
						published_at: "2020-01-01T00:00:00Z",
						assets: [
							{
								name: assetName(),
								browser_download_url: "https://x/bin",
								digest: `sha256:${digest}`,
							},
						],
					},
				])) as typeof fetch;
}

describe("earlier versions", () => {
	it("keeps the last 3 replaced, and no other file", () => {
		const machine = setup();
		for (const v of ["1.0.1", "1.0.2", "1.0.3", "1.0.4"]) machine.install(v);
		expect(machine.kept()).toEqual(["1.0.3", "1.0.2", "1.0.1"]);
		expect(readdirSync(join(machine.dir, "versions")).sort()).toEqual([
			"free-context-1.0.1.zst",
			"free-context-1.0.2.zst",
			"free-context-1.0.3.zst",
			"versions.json",
		]);
		expect(machine.left()).toBeUndefined();
	});

	it("goes back to one, keeps the one left, and can return to it", () => {
		const machine = setup();
		for (const v of ["1.0.1", "1.0.2", "1.0.3"]) machine.install(v);
		expect(machine.restore("1.0.1")).toContain("from 1.0.3 to 1.0.1");
		expect(machine.program()).toBe("binary 1.0.1");
		expect(machine.kept()).toEqual(["1.0.3", "1.0.2", "1.0.0"]);
		expect(machine.left()).toBe("1.0.3");
		// Still the newest one left, whatever the order.
		machine.restore("1.0.2");
		expect(machine.left()).toBe("1.0.3");
		machine.restore("1.0.3");
		expect(machine.left()).toBeUndefined();
		expect(machine.program()).toBe("binary 1.0.3");
	});

	it("refuses a damaged or unknown file, and changes nothing", () => {
		const machine = setup();
		machine.install("1.0.1");
		writeFileSync(
			join(machine.dir, "versions", "free-context-1.0.0.zst"),
			"half",
		);
		expect(() => machine.restore("1.0.0")).toThrow(/damaged/);
		expect(() => machine.restore("../../etc/passwd")).toThrow(/not kept/);
		expect(machine.program()).toBe("binary 1.0.1");
	});

	it("never replaces Node.js when built from source", () => {
		const { dir } = setup();
		expect(() => restoreVersion(dir, "1.0.0", "1.0.1")).toThrow(/from source/);
	});

	it("still updates when the version replaced cannot be kept", () => {
		const machine = setup();
		writeFileSync(join(machine.dir, "versions"), "a file in the way");
		machine.install("1.0.1");
		expect(machine.program()).toBe("binary 1.0.1");
	});

	it.skipIf(assetName() === undefined)(
		"is not undone by an automatic update, only by the person or a newer version",
		async () => {
			const machine = setup();
			const byItself = (version: string) =>
				update(machine.dir, {
					executable: machine.executable,
					fetchFn: github(version),
					minAgeMs: 1,
				});
			machine.install("99.0.0");
			machine.restore("1.0.0");
			expect((await byItself("99.0.0")).message).toContain("You went back");
			expect(machine.program()).toBe("binary 1.0.0");
			expect((await byItself("99.0.1")).updated).toBe(true);

			writeFileSync(
				join(machine.dir, "versions", "versions.json"),
				JSON.stringify({ left: "99.0.0" }),
			);
			const asked = await update(machine.dir, {
				executable: machine.executable,
				fetchFn: github("99.0.0"),
			});
			expect(asked.updated).toBe(true);
			expect(machine.left()).toBeUndefined();
		},
	);

	it("does not even try to install the version left, but a newer one", async () => {
		const machine = setup();
		machine.install("99.0.0");
		machine.restore("1.0.0");
		const installs: (string | undefined)[] = [];
		const look = (minute: number, version: string, security = "0.0.0") =>
			lookForUpdate(machine.dir, {
				now: Date.parse("2030-01-01") + minute * 60_000,
				installable: true,
				installed: () => "1.0.0",
				fetchFn: (async () => {
					const last = { version, publishedAt: "2029-01-01T00:00:00Z" };
					return Response.json({ stable: last, prerelease: last, security });
				}) as typeof fetch,
				install: async (urgent) => {
					installs.push(urgent);
					return { updated: false, message: "" };
				},
			});
		await look(0, "99.0.0"); // the try of every day
		installs.length = 0;
		await look(70, "99.0.0", "99.0.0");
		expect(installs).toEqual([]);
		await look(80, "99.0.1", "99.0.1");
		expect(installs).toEqual(["99.0.1"]);
		expect(existsSync(machine.executable)).toBe(true);
	});
});
