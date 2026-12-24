import { spawnSync } from "node:child_process";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dataFolders } from "../src/core/config.js";
import {
	askWhatToRemove,
	removeData,
	removePathLine,
	removeProgram,
} from "../src/uninstall.js";

/** The person's answers, in order. */
const answers = (...given: string[]) => {
	return async () => given.shift() ?? "";
};
const folder = () => mkdtempSync(join(tmpdir(), "fc-uninstall-"));

describe("uninstall", () => {
	it.each([
		[[""], "program"],
		[["1"], "program"],
		[["2", "yes"], "everything"],
		[["2", ""], undefined],
		[["2", "y"], undefined],
		[["no"], undefined],
	])("answers %j: %s", async (given, expected) => {
		expect(await askWhatToRemove(["/data"], answers(...given))).toBe(expected);
	});

	it("names every folder before deleting it", async () => {
		let shown = "";
		await askWhatToRemove(["/old", "/data"], async (question) => {
			shown += question;
			return "";
		});
		expect(shown).toContain("/old");
		expect(shown).toContain("/data");
	});

	it("deletes the data folders only", () => {
		const home = folder();
		const data = join(home, "free-context");
		mkdirSync(join(data, "users"), { recursive: true });
		writeFileSync(join(data, "users", "x"), "x");
		writeFileSync(join(home, "other"), "x");
		expect(removeData([data, join(home, "missing")])).toBe(true);
		expect(readdirSync(home)).toEqual(["other"]);
	});

	it("deletes the old Windows folder too: it would come back with the next install", () => {
		const home = folder();
		const old = join(home, "Local", "free-context");
		mkdirSync(old, { recursive: true });
		const env = { USERPROFILE: home, LOCALAPPDATA: join(home, "Local") };
		expect(dataFolders(env, "win32")).toEqual([
			old,
			join(home, ".free-context"),
		]);
	});

	it.each(["linux", "win32"] as const)("removes the program (%s)", (os) => {
		const bin = join(folder(), "bin");
		mkdirSync(bin);
		const program = join(bin, "free-context.exe");
		writeFileSync(program, "x");
		writeFileSync(`${program}.old-1`, "x");
		expect(removeProgram(program, os)).toBe(true);
		expect(existsSync(program)).toBe(false);
		// Windows: the whole folder is Free-Context's.
		expect(existsSync(bin)).toBe(os === "linux");
		expect(removeProgram(program, os)).toBe(false); // already gone: said, not thrown
	});

	it.skipIf(process.platform === "win32")(
		"takes only the installer's line out of the shells' files",
		() => {
			const home = folder();
			const line =
				'export PATH="/x/.local/bin:$PATH" # added by the Free-Context installer\n';
			const mine = Buffer.from("alias a=b # \xe9\n", "latin1");
			writeFileSync(
				join(home, "dotfile"),
				Buffer.concat([mine, Buffer.from(line), mine]),
			);
			symlinkSync(join(home, "dotfile"), join(home, ".bashrc"));
			writeFileSync(join(home, ".zshrc"), "# mine\n");
			const fish = join(home, "fish/conf.d/free-context.fish");
			mkdirSync(join(home, "fish/conf.d"), { recursive: true });
			writeFileSync(fish, line);
			removePathLine({ XDG_CONFIG_HOME: home }, home);
			expect(readFileSync(join(home, "dotfile"))).toEqual(
				Buffer.concat([mine, mine]),
			);
			expect(lstatSync(join(home, ".bashrc")).isSymbolicLink()).toBe(true);
			expect(readFileSync(join(home, ".zshrc"), "utf8")).toBe("# mine\n");
			expect(existsSync(fish)).toBe(false);
		},
	);

	// Never without a person: an agent or a script gets the previous behavior.
	it("deletes nothing without a terminal", () => {
		const home = folder();
		const data = join(home, "data");
		mkdirSync(data);
		writeFileSync(join(data, "index.sqlite"), "x");
		const run = spawnSync(
			process.execPath,
			[join(import.meta.dirname, "..", "dist", "cli.js"), "uninstall"],
			{
				encoding: "utf8",
				input: "2\nyes\n",
				env: {
					PATH: "",
					HOME: home,
					USERPROFILE: home,
					FREE_CONTEXT_DATA_DIR: data,
				},
			},
		);
		expect(run.stdout, run.stderr).toContain("are still there");
		expect(existsSync(join(data, "index.sqlite"))).toBe(true);
	});

	it("leaves the team server with --agent, and keeps the program and the data", () => {
		const home = folder();
		for (const file of ["client.json", "index.sqlite"])
			writeFileSync(join(home, file), "{}");
		const run = spawnSync(
			process.execPath,
			[
				join(import.meta.dirname, "..", "dist", "cli.js"),
				"uninstall",
				"--agent",
				"claude-code",
			],
			{
				encoding: "utf8",
				env: {
					PATH: "",
					HOME: home,
					USERPROFILE: home,
					FREE_CONTEXT_DATA_DIR: home,
				},
			},
		);
		expect(run.status, run.stderr).toBe(0);
		expect(readdirSync(home)).toEqual(["index.sqlite"]);
	});
});
