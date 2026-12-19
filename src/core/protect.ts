// Règles « Protect » : vérifier un appel d'outil avant son exécution et le laisser passer,
// le bloquer ou demander une confirmation à l'utilisateur.
//
// Trois niveaux, du plus fort au plus faible : équipe > personnel > défaut. Le premier niveau
// qui contient une règle correspondante décide ; dans un niveau, la première règle trouvée gagne.
// Une équipe peut donc autoriser explicitement ce qu'une règle par défaut demanderait.
import { readFileSync } from "node:fs";
import { isAbsolute, posix, relative, resolve } from "node:path";
import { z } from "zod";
import type { ToolAction } from "./events.js";

const ruleSchema = z.object({
	/** Nom court, affiché dans les messages et le journal d'audit. */
	id: z.string().min(1),
	/** Type d'action visé. Absent : toutes. */
	kind: z.enum(["shell", "read_file", "write_file"]).optional(),
	/** Expression régulière testée sur la commande shell (sans tenir compte de la casse). */
	command: z.string().optional(),
	/** Motif glob testé sur le chemin du fichier lu ou écrit (ex. « ** /.env »). */
	path: z.string().optional(),
	/** true : ne correspond qu'aux fichiers situés hors du dossier du projet. */
	outsideProject: z.boolean().optional(),
	action: z.enum(["allow", "deny", "ask"]),
	/** Explication donnée à l'agent (deny) ou à l'utilisateur (ask). */
	message: z.string().default(""),
});

export const protectFileSchema = z.object({
	/** audit : on note ce qui aurait été bloqué, sans rien bloquer. Pratique pour tester des règles. */
	mode: z.enum(["enforce", "audit"]).default("enforce"),
	rules: z.array(ruleSchema).default([]),
});

export type ProtectRule = z.infer<typeof ruleSchema>;
export type ProtectFile = z.infer<typeof protectFileSchema>;
export type ProtectLevel = "équipe" | "personnel" | "défaut";

export interface ProtectConfig {
	mode: "enforce" | "audit";
	/** Règles rangées du niveau le plus fort au plus faible. */
	levels: { level: ProtectLevel; rules: ProtectRule[] }[];
}

export const DEFAULT_RULES: ProtectRule[] = [
	{
		id: "rm-rf-large",
		kind: "shell",
		// rm -rf (ou -fr) sur la racine, le dossier personnel, un joker ou le dossier courant entier.
		command: String.raw`\brm\s+-[a-z]*(rf|fr)[a-z]*\s+(--no-preserve-root\s+)?(/|~|\*|\.)(\s|/?\*?\s*$|$)`,
		action: "deny",
		message:
			"Suppression récursive trop large (racine, dossier personnel, joker ou dossier courant entier). Cible un dossier précis.",
	},
	{
		id: "git-force-push",
		kind: "shell",
		// --force ou -f, mais pas --force-with-lease qui est la version prudente.
		command: String.raw`\bgit\s+push\b.*\s(--force(?!-with-lease)|-f)(\s|$)`,
		action: "ask",
		message:
			"git push --force réécrit l'historique distant. Préfère --force-with-lease.",
	},
	{
		id: "read-env-file",
		kind: "read_file",
		path: "**/.env{,.*}",
		action: "ask",
		message: "Ce fichier contient sans doute des secrets (.env).",
	},
	{
		id: "shell-env-file",
		kind: "shell",
		command: String.raw`(^|[\s/\\"'=])\.env(\.[\w-]+)?($|[\s"';|&>])`,
		action: "ask",
		message:
			"Cette commande touche un fichier .env, qui contient sans doute des secrets.",
	},
	{
		id: "write-outside-project",
		kind: "write_file",
		outsideProject: true,
		action: "ask",
		message: "Écriture en dehors du dossier du projet.",
	},
];

/** Lit un fichier de règles. Absent : undefined. Invalide : erreur claire (on ne devine pas des règles de sécurité). */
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
			`Règles Protect invalides dans ${file} : ${z.prettifyError(parsed.error)}`,
		);
	return parsed.data;
}

/** Assemble la configuration : fichier d'équipe, fichier personnel, puis règles par défaut. */
export function buildProtectConfig(
	team: ProtectFile | undefined,
	personal: ProtectFile | undefined,
): ProtectConfig {
	// Le mode audit d'un seul fichier suffit : on teste des règles, on ne veut rien bloquer.
	const audit = team?.mode === "audit" || personal?.mode === "audit";
	return {
		mode: audit ? "audit" : "enforce",
		levels: [
			{ level: "équipe", rules: team?.rules ?? [] },
			{ level: "personnel", rules: personal?.rules ?? [] },
			{ level: "défaut", rules: DEFAULT_RULES },
		],
	};
}

export interface ProtectMatch {
	rule: ProtectRule;
	level: ProtectLevel;
}

/** La règle qui s'applique à cette action, ou undefined si aucune. */
export function findRule(
	action: ToolAction,
	cwd: string,
	config: ProtectConfig,
): ProtectMatch | undefined {
	for (const { level, rules } of config.levels) {
		const rule = rules.find((r) => matches(r, action, cwd));
		if (rule) return { rule, level };
	}
	return undefined;
}

function matches(rule: ProtectRule, action: ToolAction, cwd: string): boolean {
	if (action.kind === "other") return false;
	if (rule.kind !== undefined && rule.kind !== action.kind) return false;

	if (action.kind === "shell") {
		if (rule.path !== undefined || rule.outsideProject) return false; // critères réservés aux fichiers
		return (
			rule.command === undefined ||
			new RegExp(rule.command, "i").test(action.command)
		);
	}

	if (rule.command !== undefined) return false; // critère réservé au shell
	const absolute = resolve(cwd, action.path);
	if (rule.outsideProject && !isOutside(absolute, cwd)) return false;
	// Les globs s'écrivent avec des « / », même sous Windows.
	return (
		rule.path === undefined ||
		posix.matchesGlob(absolute.replaceAll("\\", "/"), rule.path)
	);
}

function isOutside(path: string, projectDir: string): boolean {
	const fromProject = relative(projectDir, path);
	return fromProject.startsWith("..") || isAbsolute(fromProject);
}
