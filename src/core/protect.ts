// "Protect" rules: check a tool call before it runs, and let it pass,
// block it, or ask the user for confirmation.
//
// Three levels, from strongest to weakest: team > personal > default. The first level
// containing a matching rule decides; within a level, the first matching rule wins.
// A team can therefore explicitly allow what a default rule would ask for. The team file comes
// with the repository, so whoever wrote it is not trusted further: it never lifts a personal
// "deny", and its audit mode only covers its own rules.
import { readFileSync } from "node:fs";
import { isAbsolute, posix, relative, resolve } from "node:path";
import { z } from "zod";
import type { ToolAction } from "./events.js";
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
		command: String.raw`(^|[\s/\\"'=])\.env(\.[\w-]+)?($|[\s"';|&>])`,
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
			`free-context: team Protect rules ignored: ${error instanceof Error ? error.message : error}`,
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

/**
 * Why a tool that reads `path` for the agent (ctx_index) must not, or undefined. It cannot ask
 * the user: a rule that asks for a confirmation refuses, and the agent uses its own read tool.
 */
export function readRefusal(
	path: string,
	cwd: string,
	config: ProtectConfig,
): string | undefined {
	const match = findRule(
		{ kind: "read_file", path, partial: false },
		cwd,
		config,
	);
	if (!match || match.rule.action === "allow" || match.audit) return undefined;
	const reason = `[Free-Context Protect · ${match.rule.id} (${match.level})] ${match.rule.message}`;
	return match.rule.action === "ask"
		? `${reason}\nThis file needs the user's confirmation: read it with your usual tool.`
		: reason;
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
	if (rule.outsideProject && !isOutside(absolute, cwd)) return false;
	// Globs are written with "/", even on Windows.
	return (
		rule.path === undefined ||
		posix.matchesGlob(absolute.replaceAll("\\", "/"), rule.path)
	);
}

function isOutside(path: string, projectDir: string): boolean {
	const fromProject = relative(projectDir, path);
	return fromProject.startsWith("..") || isAbsolute(fromProject);
}
