// What changes between two versions of a skill: the lines shown to the person, and what makes an
// update wait for their agreement even when it comes from a verified repository.
import { createHash } from "node:crypto";
import { withoutInvisible } from "../core/secrets.js";
import type { WholeSkill } from "../core/skills.js";

/** The same for the same texts, whatever the order of the files. */
export function skillHash({ content, files }: WholeSkill): string {
	const texts = [
		["SKILL.md", content],
		...files.map((f) => [f.path, f.content]),
	];
	texts.sort(([a = ""], [b = ""]) => (a < b ? -1 : 1));
	return createHash("sha256").update(JSON.stringify(texts)).digest("hex");
}

export interface Risks {
	/** Scripts that are new, or whose text changes. */
	scripts: string[];
	/** Sites and packages named that the version before did not name. */
	sites: string[];
	/** Files with characters that do not show on the screen: they could hide an order. */
	hidden: string[];
}

export const isRisky = ({ scripts, sites, hidden }: Risks) =>
	scripts.length + sites.length + hidden.length > 0;

export function findRisks(
	before: WholeSkill | undefined,
	after: WholeSkill,
): Risks {
	const old = texts(before);
	const known = new Set([...old.values()].flatMap(sites));
	const changed = [...texts(after)].filter(
		([path, text]) => old.get(path) !== text,
	);
	return {
		scripts: changed
			.filter(([path, text]) => isScript(path, text))
			.map(([path]) => path),
		sites: [...new Set(changed.flatMap(([, text]) => sites(text)))].filter(
			(site) => !known.has(site),
		),
		hidden: changed
			.filter(([, text]) => showHidden(text) !== text)
			.map(([path]) => path),
	};
}

const texts = (skill: WholeSkill | undefined) =>
	new Map(
		skill
			? [
					["SKILL.md", skill.content] as const,
					...skill.files.map((f) => [f.path, f.content] as const),
				]
			: [],
	);

/** Any file that is not plainly a text to read. */
const isScript = (path: string, text: string) =>
	text.startsWith("#!") ||
	/(^|\/)scripts?\//i.test(path) ||
	!/\.(md|mdx|markdown|txt|rst|adoc|csv|tsv)$|(^|\/)(license|notice|authors|copying)$/i.test(
		path,
	);

/** On these, anyone can publish: the account counts, not only the site. */
const SHARED_SITE =
	/(^|\.)(github\.com|githubusercontent\.com|github\.io|gitlab\.com|bitbucket\.org|huggingface\.co|npmjs\.com|npmjs\.org|jsdelivr\.net|unpkg\.com|pypi\.org|pythonhosted\.org|docker\.com|ghcr\.io|googleapis\.com|amazonaws\.com|google\.com|dropbox\.com|pastebin\.com|t\.me|discord\.com|bit\.ly)$/;

/** Commands that reach the network: what follows is a site, even "example.zip" alone. */
const FETCHES =
	/\b(?:curl|wget|iwr|irm|invoke-(?:webrequest|restmethod|expression)|aria2c|ssh|scp|sftp|rsync|ncat|nc|telnet|ping|nslookup|dig)\b([^\n]{1,300})/gi;
/** Commands that run or install what anyone can publish. */
const PACKAGES =
	/\b(?:(?:npx|bunx|uvx|pipx)|(?:npm|pnpm|yarn|bun|deno|pip3?|uv|cargo|go|gem|brew|choco|winget|scoop|apt|apt-get)\s+(?:install|i|add|exec|x|dlx|create|get|tool\s+(?:run|install)|pip\s+install)|(?:uv|deno|docker|podman)\s+(?:run|pull))\s+[^\n`;|&]{1,200}/gi;

/** The sites and packages a text names, with or without https://. */
function sites(text: string): string[] {
	const found: string[] = [];
	const add = (host: string, path = "") => {
		const site = host.toLowerCase().replace(/\.$/, "");
		// "github.com/owner", but "docs.google.com/document/d/number".
		const owner = path
			.split("/")
			.filter(Boolean)
			.slice(0, /^(raw\.)?(git|bitbucket)/.test(site) ? 1 : 3);
		found.push(SHARED_SITE.test(site) ? [site, ...owner].join("/") : site);
	};
	// With "//", the part before an "@" is a name, not the site.
	for (const [, address = ""] of text.matchAll(
		/\b[a-z][a-z0-9+.-]{1,20}:\/\/([^\s<>"'`)\]]{1,500})/gi,
	)) {
		const [authority = ""] = address.split(/[/?#\\]/);
		add(
			authority.split("@").at(-1) ?? "",
			address.slice(authority.length).split(/[?#]/)[0],
		);
	}
	// "example.org/page", "git@example.org:x", "http:/example.org/".
	for (const [, host = "", path] of text.matchAll(
		/(?<![\w.-]|[\w.-]\/)((?:[a-z0-9-]{1,63}\.){1,8}[a-z]{2,24})(?::\d{1,5})?[/:]([\w./-]{0,200})/gi,
	))
		if (!isScriptName(host)) add(host, path);
	for (const [, line = ""] of text.matchAll(FETCHES))
		for (const [host] of line.matchAll(
			/(?<![\w.-]|[\w.-]\/)(?:[a-z0-9-]{1,63}\.){1,8}[a-z]{2,24}/gi,
		))
			if (!SHARED_SITE.test(host)) add(host);
	for (const [address] of text.matchAll(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g))
		found.push(address);
	for (const [command] of text.matchAll(PACKAGES))
		found.push(command.trim().replace(/\s+/g, " "));
	return found;
}

/** "api.md:" or "build.py/": a file, not a site. */
const isScriptName = (name: string) =>
	/\.(md|txt|py|js|mjs|cjs|ts|tsx|jsx|json|ya?ml|toml|html|css|csv|java|go|rb|php|lua|cfg|ini|xml|sql|bash|zsh|ps1|bat|cmd|exe|zip|tar|gz)$/i.test(
		name,
	);

/** The text with what does not show on the screen written out, e.g. "⟨U+200B⟩". */
export function showHidden(text: string): string {
	if (withoutInvisible(text) === text) return text;
	// An emoji is often followed by characters that only change its look.
	return text.replace(
		/(\p{Extended_Pictographic}\p{Emoji_Modifier}?\uFE0F?(?:\u200D(?=\p{Extended_Pictographic}))?|[#*0-9]\uFE0F\u20E3)|[\s\S]/gu,
		(part, emoji?: string) =>
			emoji || withoutInvisible(part) === part
				? part
				: `⟨U+${(part.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}⟩`,
	);
}

/** " " kept, "+" added, "-" removed, "…" lines left out. */
export type DiffLine = [kind: " " | "+" | "-" | "…", text: string];

export interface FileChange {
	path: string;
	state: "new" | "deleted" | "changed";
	lines: DiffLine[];
}

export function diffSkills(
	before: WholeSkill | undefined,
	after: WholeSkill,
): FileChange[] {
	const old = texts(before);
	const now = texts(after);
	return [...new Set([...now.keys(), ...old.keys()])].flatMap((path) => {
		const a = old.get(path);
		const b = now.get(path);
		if (a === b) return [];
		return {
			path,
			state: a === undefined ? "new" : b === undefined ? "deleted" : "changed",
			lines: diffLines(toLines(a), toLines(b)),
		} satisfies FileChange;
	});
}

/** A line end is shown when only it changes, as it is part of the line. */
const toLines = (text: string | undefined) =>
	text === undefined ? [] : text.split("\n");

const AROUND = 3;
const MAX_CELLS = 4_000_000;

function diffLines(a: string[], b: string[]): DiffLine[] {
	let start = 0;
	while (start < a.length && start < b.length && a[start] === b[start]) start++;
	let end = 0;
	while (
		end < a.length - start &&
		end < b.length - start &&
		a[a.length - 1 - end] === b[b.length - 1 - end]
	)
		end++;
	const lines: DiffLine[] = [
		...a.slice(0, start).map((t): DiffLine => [" ", t]),
		...middle(a.slice(start, a.length - end), b.slice(start, b.length - end)),
		...a.slice(a.length - end).map((t): DiffLine => [" ", t]),
	];
	return shorten(lines).map(([kind, text]) => [kind, showHidden(text)]);
}

/** The longest lines in common stay, the others are removed or added. */
function middle(a: string[], b: string[]): DiffLine[] {
	// shortcut: two very long texts are shown whole, one after the other, until someone needs better.
	if (a.length * b.length > MAX_CELLS)
		return [
			...a.map((t): DiffLine => ["-", t]),
			...b.map((t): DiffLine => ["+", t]),
		];
	const width = b.length + 1;
	const common = new Uint32Array((a.length + 1) * width);
	const at = (i: number, j: number) => common[i * width + j] ?? 0;
	for (let i = a.length - 1; i >= 0; i--)
		for (let j = b.length - 1; j >= 0; j--)
			common[i * width + j] =
				a[i] === b[j]
					? at(i + 1, j + 1) + 1
					: Math.max(at(i + 1, j), at(i, j + 1));
	const lines: DiffLine[] = [];
	let i = 0;
	let j = 0;
	while (i < a.length || j < b.length) {
		if (i < a.length && j < b.length && a[i] === b[j]) {
			lines.push([" ", a[i] ?? ""]);
			i++;
			j++;
		} else if (i < a.length && (j === b.length || at(i + 1, j) >= at(i, j + 1)))
			lines.push(["-", a[i++] ?? ""]);
		else lines.push(["+", b[j++] ?? ""]);
	}
	return lines;
}

/** Without the unchanged lines far from any change. */
function shorten(lines: DiffLine[]): DiffLine[] {
	const near = new Uint8Array(lines.length);
	lines.forEach(([kind], i) => {
		if (kind !== " ") near.fill(1, Math.max(0, i - AROUND), i + AROUND + 1);
	});
	return lines.flatMap((line, i): DiffLine[] =>
		near[i] ? [line] : near[i - 1] || i === 0 ? [["…", ""]] : [],
	);
}
