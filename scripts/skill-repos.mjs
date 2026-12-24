// Adds the missing GitHub numbers to assets/skill-repos.txt, after a repository was added there.
// Usage: node scripts/skill-repos.mjs
import { readFileSync, writeFileSync } from "node:fs";

const file = new URL("../assets/skill-repos.txt", import.meta.url);
const lines = readFileSync(file, "utf8").split("\n");
for (const [i, line] of lines.entries()) {
	const repo = /^github:([\w-]+\/[\w.-]+)\s*$/.exec(line)?.[1];
	if (!repo) continue;
	const response = await fetch(`https://api.github.com/repos/${repo}`, {
		headers: { "user-agent": "free-context" },
	});
	if (!response.ok)
		throw new Error(`${repo}: GitHub answered ${response.status}.`);
	const { id } = await response.json();
	lines[i] = `github:${repo} ${id}`;
	console.log(lines[i]);
}
writeFileSync(file, lines.join("\n"));
