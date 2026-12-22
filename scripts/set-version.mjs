// Writes a version number everywhere the project keeps it: package.json, package-lock.json,
// src/version.ts, server.json and the Claude Code plugin. The release workflow runs it with the release's number.
// Usage: node scripts/set-version.mjs v0.6.0   (the leading "v" is optional)
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const version = (process.argv[2] ?? "").replace(/^v/, "");
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
	console.error(
		`Not a version number: "${process.argv[2] ?? ""}" (expected e.g. v0.6.0).`,
	);
	process.exit(2);
}

const root = join(import.meta.dirname, "..");
const edit = (file, change) => {
	const path = join(root, file);
	writeFileSync(path, change(readFileSync(path, "utf8")));
};

const setJsonVersion = (text) => {
	const data = JSON.parse(text);
	data.version = version;
	// The lock file repeats it for the project itself, under the "" package.
	if (data.packages?.[""]) data.packages[""].version = version;
	return `${JSON.stringify(data, null, "\t")}\n`;
};
edit("package.json", setJsonVersion);
edit("package-lock.json", setJsonVersion);
edit("server.json", setJsonVersion);
edit("integrations/claude-code/.claude-plugin/plugin.json", setJsonVersion);
edit("src/version.ts", (text) =>
	text.replace(/VERSION = "[^"]*"/, `VERSION = "${version}"`),
);
console.log(`Version set to ${version}.`);
