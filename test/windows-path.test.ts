// Windows looks for programs in the current folder first: Free-Context must not run one that a
// project holds. Uses the built CLI (dist/, made by `npm ci`), started in such a folder.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it.skipIf(process.platform !== "win32")(
	"does not run a program planted in the project folder",
	() => {
		const project = mkdtempSync(join(tmpdir(), "fc-planted-"));
		const ran = join(project, "ran.txt");
		writeFileSync(join(project, "claude.cmd"), `@echo ran> "${ran}"\r\n`);
		const env = { ...process.env, FREE_CONTEXT_DATA_DIR: join(project, "d") };

		// Proof that the trap works without the protection.
		spawnSync("claude --version", { shell: true, cwd: project, env });
		expect(existsSync(ran)).toBe(true);
		rmSync(ran);

		const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
		const doctor = spawnSync(process.execPath, [cli, "doctor"], {
			cwd: project,
			env,
			encoding: "utf8",
		});
		expect(doctor.stdout).toContain("Claude Code");
		expect(existsSync(ran)).toBe(false);
	},
	60_000,
);
