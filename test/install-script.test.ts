import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assetName } from "../src/update.js";

const PROGRAM = "#!/bin/sh\nexit 0\n";

/** Runs install.sh with a fake `curl`, which serves docs/updates.json and one binary only. */
function install(binary: string, channel = "prerelease") {
	const dir = mkdtempSync(join(tmpdir(), "fc-install-"));
	const sha = createHash("sha256").update(PROGRAM).digest("hex");
	const files = { [assetName() as string]: sha };
	const announced = {
		stable: { version: "98.0.0" },
		prerelease: { version: "99.0.0", files },
	};
	writeFileSync(join(dir, "updates"), JSON.stringify(announced, null, "\t"));
	writeFileSync(join(dir, "binary"), binary);
	writeFileSync(
		join(dir, "curl"),
		`#!/bin/sh
out=/dev/stdout
while [ $# -gt 1 ]; do [ "$1" = -o ] && out=$2; shift; done
echo "$1" >>"${dir}/asked"
case "$1" in
	*/main/docs/updates.json) cat "${dir}/updates" >"$out" ;;
	*/download/v9[89].0.0/${assetName()}) cat "${dir}/binary" >"$out" ;;
	*) exit 22 ;;
esac
`,
		{ mode: 0o755 },
	);
	const run = spawnSync("sh", ["install.sh", "--server"], {
		encoding: "utf8",
		env: {
			HOME: dir,
			PATH: `${dir}:${process.env.PATH}`,
			FREE_CONTEXT_CHANNEL: channel,
			FREE_CONTEXT_SERVICE: "no",
		},
	});
	return {
		...run,
		installed: existsSync(join(dir, ".local/bin/free-context")),
		asked: readFileSync(join(dir, "asked"), "utf8").trim().split("\n"),
	};
}

describe.skipIf(process.platform === "win32" || !assetName())(
	"install.sh",
	() => {
		it("installs the channel's version with only the list of versions and the binary", () => {
			const run = install(PROGRAM);
			expect(run.status, run.stderr).toBe(0);
			expect(run.installed).toBe(true);
			expect(run.asked).toHaveLength(2);
		});

		it("installs nothing when the binary does not match its SHA-256", () => {
			const run = install(`${PROGRAM}# changed`);
			expect(run.status).toBe(1);
			expect(run.stderr).toMatch(/does not match/);
			expect(run.installed).toBe(false);
		});

		it("never takes the SHA-256 of the other channel", () => {
			const run = install(PROGRAM, "stable");
			expect(run.status).toBe(1);
			expect(run.stderr).toMatch(/no SHA-256 published/);
			expect(run.installed).toBe(false);
		});
	},
);
