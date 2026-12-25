// Tries, with a real binary, what happens to the hooks of an older version (one line of text, no
// PowerShell) in a folder whose name has a space: the first MCP server brings them up to date, and
// the program they name starts and answers.
// Usage: node scripts/test-hooks.mjs <binary>
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

// The real path, the one install writes: on macOS the temporary folder is behind a link.
const home = realpathSync(mkdtempSync(join(tmpdir(), "fc hooks ")));
const binary = join(home, basename(process.argv[2]));
copyFileSync(process.argv[2], binary);
const settings = join(home, ".claude", "settings.json");
mkdirSync(join(home, ".claude"));
const old = `"${binary}" hook --agent claude-code`;
writeFileSync(
	settings,
	JSON.stringify({
		hooks: {
			PreToolUse: [
				{ matcher: "Bash", hooks: [{ type: "command", command: old }] },
			],
		},
	}),
);
const env = {
	...process.env,
	HOME: home,
	USERPROFILE: home,
	FREE_CONTEXT_DATA_DIR: join(home, "data"),
};
const run = (args, input) =>
	execFileSync(binary, args, { env, input, encoding: "utf8", timeout: 60_000 });

run(["serve"], "");
const [entry] = JSON.parse(readFileSync(settings, "utf8")).hooks.PreToolUse;
assert.match(entry.matcher, /PowerShell/);
const [{ command, args }] = entry.hooks;
assert.equal(command, binary);
const answer = run(
	args,
	JSON.stringify({
		session_id: "test",
		hook_event_name: "PreToolUse",
		tool_name: "PowerShell",
		cwd: home,
		tool_input: { command: "Get-Content .env" },
	}),
);
assert.match(answer, /"permissionDecision":"ask"/);
console.log("The hooks are up to date.");
