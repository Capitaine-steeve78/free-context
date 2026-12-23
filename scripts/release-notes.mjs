// The title (first line) and the notes of a release's draft, for .github/workflows/release.yml:
// what .github/RELEASE_NOTES.md says of this version, then the commits since the version before.
// Usage: node scripts/release-notes.mjs v0.8.0   (needs the whole history and the tags)
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const FILE = ".github/RELEASE_NOTES.md";
const REPO = "https://github.com/Capitaine-steeve78/free-context";
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

const tag = `v${(process.argv[2] ?? "").replace(/^v/, "")}`;

// "# v0.8.0 - Title", then the notes. Written for another version, they are left out.
const [, title, notes] =
	readFileSync(FILE, "utf8")
		.replaceAll("\r\n", "\n")
		.match(/^# (v.*)\n([\s\S]*)/m) ?? [];
const written = title?.split(" ")[0] === tag;
if (!written && !/^v\d+\.\d+\.[1-9]/.test(tag)) {
	console.error(
		`::error::${FILE} does not describe ${tag}: write what is new under "# ${tag} - Title", on the branch being released.`,
	);
	process.exit(1);
}

// The published version just before this one. Its commit may not be on this branch (its "Version X"
// commit never is): "previous..HEAD" handles it.
const versions = git("tag", "--list", "v[0-9]*", "--sort=version:refname")
	.split("\n")
	.filter((name) => /^v\d+\.\d+\.\d+$/.test(name));
const previous = versions.findLast(
	(name) => name.localeCompare(tag, "en", { numeric: true }) < 0,
);
const commits =
	previous &&
	git(
		"log",
		"--no-merges",
		"--invert-grep",
		"--grep=^Version [0-9]",
		"--format=- %s (%h)",
		`${previous}..HEAD`,
		// No bold: a commit's title must not be able to write the line that makes an update critical.
	).replaceAll("**", "");

// The first release of a repository has no version before it: its whole history is not listed.
console.log(`${written ? title : tag}

${written ? `${notes.trim()}\n\n` : ""}${previous ? `## Commits\n\n${commits || "None."}\n\n[Every change since ${previous}](${REPO}/compare/${previous}...${tag})\n\n` : ""}## Upgrading

Free-Context updates itself in about an hour. To update now, run \`free-context update\`.

Each binary has a signed proof of where it was built: \`gh attestation verify <file> --repo Capitaine-steeve78/free-context\`.`);
