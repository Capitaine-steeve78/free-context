// "Always allow" for Free-Context's tools in Claude Code. Its own prompt saves the choice for one
// tool and one project; this saves it for every project, in the user's settings.json. Nothing is
// allowed unless the person asks for it, in a terminal. The Protect rules are still checked inside
// each tool, but they read a script as text and do not stop one that hides what it does.
import { createInterface } from "node:readline/promises";
import type { Settings } from "./claude-code-install.js";

/** Tools that only read: the project, the index, the notes, the statistics. */
const READ = [
	"code_changes",
	"code_context",
	"code_impact",
	"code_search",
	"ctx_doctor",
	"ctx_search",
	"ctx_stats",
	"memory_list",
	"memory_search",
	"skill_list",
	"skill_read",
];
const RUN = ["ctx_execute", "ctx_batch_execute"];

/** What Claude Code no longer asks about. The other tools (updates, chat, notes, web) always ask. */
export const PERMISSIONS = {
	ask: {
		tools: [] as string[],
		label: "ask before each tool, as Claude Code does for any other (default)",
	},
	read: { tools: READ, label: "never ask for the tools that only read" },
	run: {
		tools: [...READ, ...RUN],
		label:
			"never ask for the tools that only read, nor before running a script (ctx_execute): the agent then runs code without your approval",
	},
};
type Permission = keyof typeof PERMISSIONS;

// Under both names Claude Code gives them: declared with "claude mcp add", or by the plugin.
const rulesFor = (tools: string[]) =>
	["mcp__free-context__", "mcp__plugin_free-context_free-context__"].flatMap(
		(prefix) => tools.map((tool) => prefix + tool),
	);
const OURS = new Set(rulesFor(PERMISSIONS.run.tools));

/** A copy of the settings where only the tools of `choice` are allowed; other rules are kept. */
export function setPermissions(
	settings: Settings,
	choice: Permission,
): Settings {
	const { permissions, ...rest } = settings;
	const { allow = [], ...others } = permissions ?? {};
	const kept = [
		...allow.filter((rule) => !OURS.has(rule)),
		...rulesFor(PERMISSIONS[choice].tools),
	];
	const next = kept.length > 0 ? { ...others, allow: kept } : others;
	return Object.keys(next).length > 0 ? { ...rest, permissions: next } : rest;
}

/** Do these settings already allow some of our tools? */
export const hasPermissions = (settings: Settings): boolean =>
	(settings.permissions?.allow ?? []).some((rule) => OURS.has(rule));

export const isPermission = (value: string): value is Permission =>
	Object.hasOwn(PERMISSIONS, value);

/** Without full isolation, `run` gives the agent the person's own rights: asked twice. */
export async function confirmRun(): Promise<boolean> {
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	try {
		console.log(
			`Warning: this machine does not isolate every script (free-context doctor says why). The agent
could then do anything you can do, without asking you: read or change your files, and allow itself
more. A page or a file it reads could trick it into doing so.`,
		);
		const answer = await rl.question('Type "yes" to allow it anyway: ');
		return answer.trim().toLowerCase() === "yes";
	} finally {
		rl.close();
	}
}

/** Asks in the terminal. */
export async function askPermission(): Promise<Permission> {
	const names = Object.keys(PERMISSIONS) as Permission[];
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	try {
		console.log("May Claude Code use Free-Context's tools without asking you?");
		for (const [i, name] of names.entries())
			console.log(`  ${i + 1}. ${PERMISSIONS[name].label}`);
		const answer = (await rl.question("Your choice [1]: ")).trim();
		return names[Number(answer || "1") - 1] ?? "ask";
	} finally {
		rl.close();
	}
}
