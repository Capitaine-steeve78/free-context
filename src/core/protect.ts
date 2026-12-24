// "Protect" rules: check a tool call before it runs, and let it pass,
// block it, or ask the user for confirmation.
//
// Three levels, from strongest to weakest: team > personal > default. The first level
// containing a matching rule decides; within a level, the first matching rule wins.
// A team can therefore explicitly allow what a default rule would ask for. The team file comes
// with the repository, so whoever wrote it is not trusted further: it never lifts a personal
// "deny", and its audit mode only covers its own rules.
import { readFileSync } from "node:fs";
import { posix, resolve } from "node:path";
import { z } from "zod";
import { errorMessage } from "./errors.js";
import type { ToolAction } from "./events.js";
import { isInside, realPath } from "./project.js";
import { testWithTimeout } from "./regex-guard.js";

const ruleSchema = z.object({
	/** Short name, shown in messages and the audit log. */
	id: z.string().min(1),
	/** Type of action targeted. Absent: all. */
	kind: z.enum(["shell", "read_file", "write_file"]).optional(),
	/** Regular expression tested against the shell command (case-insensitive). */
	command: z.string().optional(),
	/** Glob pattern tested against the path of the file read or written (e.g. "** /.env"). */
	path: z.string().optional(),
	/** true: only matches files located outside the project folder. */
	outsideProject: z.boolean().optional(),
	action: z.enum(["allow", "deny", "ask"]),
	/** Explanation given to the agent (deny) or to the user (ask). */
	message: z.string().default(""),
});

export const protectFileSchema = z.object({
	/** audit: records what would have been blocked, without blocking anything. Handy for testing rules. */
	mode: z.enum(["enforce", "audit"]).default("enforce"),
	rules: z.array(ruleSchema).default([]),
	/**
	 * Personal file only: a folder where each session also leaves its journal, for a machine that
	 * does not last (a cloud thread). Never taken from the team file, which comes with a repository.
	 */
	journal: z.string().optional(),
});

export type ProtectRule = z.infer<typeof ruleSchema>;
export type ProtectFile = z.infer<typeof protectFileSchema>;
export type ProtectLevel = "team" | "personal" | "default";

export interface ProtectConfig {
	/** Rules ordered from the strongest level to the weakest; audit: they only record. */
	levels: {
		level: ProtectLevel;
		rules: ProtectRule[];
		audit: boolean;
		/** Patterns written by someone else (a member's rules on the shared server): time-limited. */
		guarded?: boolean;
	}[];
}

export const DEFAULT_RULES: ProtectRule[] = [
	{
		id: "rm-rf-large",
		kind: "shell",
		// rm -rf (or -fr) on the root, the home folder, a wildcard or the entire current folder.
		command: String.raw`\brm\s+-[a-z]*(rf|fr)[a-z]*\s+(--no-preserve-root\s+)?(/|~|\*|\.)(\s|/?\*?\s*$|$)`,
		action: "deny",
		message:
			"Recursive deletion is too broad (root, home folder, wildcard or entire current folder). Target a specific folder.",
	},
	{
		id: "remove-item-large",
		kind: "shell",
		// The same in PowerShell, where the options may come after the folder. "rm" and the like are
		// its short names for Remove-Item; "rm" alone needs -Force here, as in rm -rf.
		command: String.raw`(\brm\b(?=[^;|&\n]*\s-fo(r|rc|rce)?\b)|\b(remove-item|ri|rmdir|rd|del|erase)\b)(?=[^;|&\n]*\s-r(e|ec|ecu|ecur|ecurs|ecurse)?\b)(?=[^;|&\n]*\s["']?(?=[^\s"';|&-])([~.]|[a-z]:|\$home|\$env:userprofile)?[\\/]?\*?["']?(\s*[;|&\n]|\s+-|\s*$))`,
		action: "deny",
		message:
			"Recursive deletion is too broad (root, home folder, wildcard or entire current folder). Target a specific folder.",
	},
	{
		id: "git-force-push",
		kind: "shell",
		// --force or -f, but not --force-with-lease, which is the safer version.
		command: String.raw`\bgit\s+push\b.*\s(--force(?!-with-lease)|-f)(\s|$)`,
		action: "ask",
		message:
			"git push --force rewrites the remote history. Prefer --force-with-lease.",
	},
	{
		id: "read-env-file",
		kind: "read_file",
		path: "**/.env{,.*}",
		action: "ask",
		message: "This file likely contains secrets (.env).",
	},
	{
		id: "shell-env-file",
		kind: "shell",
		command: String.raw`(^|[\s/\\"'=(<\x60])\.env(\.[\w-]+)?($|[\s"';|&<>)\x60])`,
		action: "ask",
		message: "This command touches a .env file, which likely contains secrets.",
	},
	{
		id: "write-outside-project",
		kind: "write_file",
		outsideProject: true,
		action: "ask",
		message: "Writing outside the project folder.",
	},
	{
		id: "agent-settings",
		kind: "write_file",
		path: "**/.claude/settings{,.*}.json",
		action: "ask",
		message:
			"This file decides what the agent may do without asking you: check what changes.",
	},
	{
		id: "agent-permissions",
		kind: "shell",
		command: String.raw`\bfree-context(\.exe)?["']?\s+permissions\s+["']?(read|run)`,
		action: "ask",
		message: "This lets the agent use more tools without asking you.",
	},
	{
		id: "skill-sources",
		kind: "write_file",
		path: "**/{skill-repos.txt,skill-market.json}",
		action: "ask",
		message:
			"This file decides which repositories may change your agent's skills on their own.",
	},
	{
		id: "shell-skill-sources",
		kind: "shell",
		command: String.raw`\bskill-(repos\.txt|market\.json)|/api/market\b`,
		action: "ask",
		message:
			"This command touches the list of repositories that may change your agent's skills on their own.",
	},
];

/** Reads a rules file. Missing: undefined. Invalid: clear error (we do not guess security rules). */
export function loadProtectFile(file: string): ProtectFile | undefined {
	let raw: string;
	try {
		raw = readFileSync(file, "utf8");
	} catch {
		return undefined;
	}
	const parsed = protectFileSchema.safeParse(JSON.parse(raw));
	if (!parsed.success)
		throw new Error(
			`Invalid Protect rules in ${file}: ${z.prettifyError(parsed.error)}`,
		);
	return parsed.data;
}

/** The team file of a project: an invalid one is ignored with a warning, the other levels still apply. */
export function loadTeamProtectFile(file: string): ProtectFile | undefined {
	try {
		return loadProtectFile(file);
	} catch (error) {
		console.error(
			`free-context: team Protect rules ignored: ${errorMessage(error)}`,
		);
		return undefined;
	}
}

/** Builds the configuration: team file, personal file, then default rules. */
export function buildProtectConfig(
	team: ProtectFile | undefined,
	personal: ProtectFile | undefined,
	options: { guardTeam?: boolean } = {},
): ProtectConfig {
	// The personal audit mode is the user's own choice: it also covers the default rules.
	const personalAudit = personal?.mode === "audit";
	return {
		levels: [
			{
				level: "team",
				rules: team?.rules ?? [],
				audit: team?.mode === "audit",
				guarded: options.guardTeam ?? false,
			},
			{ level: "personal", rules: personal?.rules ?? [], audit: personalAudit },
			{ level: "default", rules: DEFAULT_RULES, audit: personalAudit },
		],
	};
}

/** What the agent or the user is told when this rule applies. */
export function ruleMessage({ rule, level }: ProtectMatch): string {
	return `[Free-Context Protect · ${rule.id} (${level})] ${rule.message}`;
}

/**
 * Why a Free-Context tool must not do `action`, or undefined. It cannot ask the user: a rule
 * that asks for a confirmation refuses too, with `askInstead`, so that the confirmation goes
 * through the agent's own tool.
 */
function refusal(
	action: ToolAction,
	cwd: string,
	config: ProtectConfig,
	askInstead: string,
): string | undefined {
	const match = findRule(action, cwd, config);
	if (!match || match.rule.action === "allow" || match.audit) return undefined;
	return match.rule.action === "ask"
		? `${ruleMessage(match)}\n${askInstead}`
		: ruleMessage(match);
}

/** Why ctx_index must not read `path` for the agent, or undefined. */
export function readRefusal(
	path: string,
	cwd: string,
	config: ProtectConfig,
): string | undefined {
	const check = (file: string, folder: string) =>
		refusal(
			{ kind: "read_file", path: file, partial: false },
			folder,
			config,
			"This file needs the user's confirmation: read it with your usual tool.",
		);
	// The name asked for, then the file it leads to when it is a link.
	return check(path, cwd) ?? check(realPath(resolve(cwd, path)), realPath(cwd));
}

/**
 * Why ctx_execute must not run this script, or undefined: it must not be used to bypass the
 * Protect rules of the agent's shell hook. Every language is checked, as text: `".env"` is found in
 * JavaScript and Python too, but not a name put together while the script runs.
 */
export function scriptRefusal(
	script: { code: string },
	cwd: string,
	config: ProtectConfig,
): string | undefined {
	return refusal(
		{ kind: "shell", command: script.code },
		cwd,
		config,
		"This action requires confirmation: run it with your usual shell tool.",
	);
}

export interface ProtectMatch {
	rule: ProtectRule;
	level: ProtectLevel;
	/** The rule's level is in audit mode: record, do not block. */
	audit: boolean;
}

/** The rule that applies to this action, or undefined if none. */
export function findRule(
	action: ToolAction,
	cwd: string,
	config: ProtectConfig,
): ProtectMatch | undefined {
	const found = config.levels.flatMap(({ level, rules, audit, guarded }) => {
		const rule = rules.find((r) => matches(r, action, cwd, guarded));
		return rule ? [{ rule, level, audit }] : [];
	});
	const first = found[0];
	// The repository's rules never lift a personal refusal.
	const personalDeny = found.find(
		(m) => m.level === "personal" && m.rule.action === "deny" && !m.audit,
	);
	return first?.level === "team" && first.rule.action !== "deny" && personalDeny
		? personalDeny
		: first;
}

function matches(
	rule: ProtectRule,
	action: ToolAction,
	cwd: string,
	guarded = false,
): boolean {
	if (action.kind === "other") return false;
	if (rule.kind !== undefined && rule.kind !== action.kind) return false;

	if (action.kind === "shell") {
		if (rule.path !== undefined || rule.outsideProject) return false; // criteria reserved for files
		if (rule.command === undefined) return true;
		return guarded
			? testWithTimeout(rule.command, action.command)
			: new RegExp(rule.command, "i").test(action.command);
	}

	if (rule.command !== undefined) return false; // criterion reserved for shell
	const absolute = resolve(cwd, action.path);
	if (rule.outsideProject && isInside(absolute, cwd)) return false;
	// Globs are written with "/", even on Windows.
	return (
		rule.path === undefined ||
		posix.matchesGlob(absolute.replaceAll("\\", "/"), rule.path)
	);
}
