// Exécution de code dans un sous-processus séparé, avec délai maximal, sortie plafonnée,
// dossier temporaire jetable et environnement nettoyé.
//
// shortcut: niveau d'isolation 1 seulement (sous-processus). Le code peut encore lire les fichiers
// de l'utilisateur et accéder au réseau. Passer à bubblewrap/firejail ou à un conteneur
// (niveaux 2 et 3 de l'idée 3) avant de faire tourner du code non fiable.
import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

export const LANGUAGES = [
	"javascript",
	"typescript",
	"python",
	"shell",
	"powershell",
] as const;
export type Language = (typeof LANGUAGES)[number];

interface Runtime {
	/** Exécutables candidats, du préféré au moins préféré. */
	commands: string[];
	extension: string;
	args: (scriptPath: string) => string[];
}

const RUNTIMES: Record<Language, Runtime> = {
	javascript: { commands: ["node"], extension: ".mjs", args: (f) => [f] },
	// Node 24 sait exécuter du TypeScript directement (suppression des types).
	typescript: { commands: ["node"], extension: ".ts", args: (f) => [f] },
	python: {
		// Sous Windows, « python3 » est souvent le raccourci du Microsoft Store, pas un vrai Python.
		commands:
			process.platform === "win32"
				? ["python", "python3"]
				: ["python3", "python"],
		extension: ".py",
		args: (f) => ["-I", f],
	},
	shell: { commands: ["bash", "sh"], extension: ".sh", args: (f) => [f] },
	powershell: {
		commands: ["pwsh", "powershell"],
		extension: ".ps1",
		args: (f) => ["-NoProfile", "-NonInteractive", "-File", f],
	},
};

/** Variables d'environnement transmises au code exécuté. Tout le reste (clés d'API, jetons…) est retiré. */
const ENV_ALLOWLIST = [
	"PATH",
	"PATHEXT",
	"SYSTEMROOT",
	"COMSPEC",
	"WINDIR",
	"HOME",
	"USERPROFILE",
	"LANG",
	"LC_ALL",
	"TERM",
];

export interface ExecuteOptions {
	language: Language;
	code: string;
	/** Dossier de travail. Par défaut, le dossier temporaire jetable du script. */
	cwd?: string;
	timeoutMs?: number;
	/** Au-delà, la sortie est coupée (protège la mémoire si un programme écrit sans fin). */
	maxOutputBytes?: number;
}

export interface ExecuteResult {
	exitCode: number | null;
	stdout: string;
	stderr: string;
	timedOut: boolean;
	truncated: boolean;
	durationMs: number;
}

/** Cherche un exécutable dans le PATH, comme `which`. Renvoie son chemin complet ou undefined. */
export function findExecutable(
	name: string,
	env: NodeJS.ProcessEnv = process.env,
): string | undefined {
	const extensions =
		process.platform === "win32"
			? (env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";")
			: [""];
	for (const dir of (env.PATH ?? env.Path ?? "").split(delimiter)) {
		for (const ext of extensions) {
			const candidate = join(dir, name + ext);
			try {
				accessSync(candidate, constants.X_OK);
				return candidate;
			} catch {
				// pas ici, on continue
			}
		}
	}
	return undefined;
}

/** Les langages utilisables sur cette machine, avec l'exécutable trouvé pour chacun. */
export function detectRuntimes(): Partial<Record<Language, string>> {
	const found: Partial<Record<Language, string>> = {};
	for (const language of LANGUAGES) {
		const executable = resolveRuntime(language);
		if (executable) found[language] = executable;
	}
	return found;
}

function resolveRuntime(language: Language): string | undefined {
	for (const command of RUNTIMES[language].commands) {
		const path = findExecutable(command);
		if (path) return path;
	}
	return undefined;
}

function cleanEnv(): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {};
	for (const [key, value] of Object.entries(process.env)) {
		// Sous Windows les noms de variables ne sont pas sensibles à la casse (Path, SystemRoot…).
		if (ENV_ALLOWLIST.includes(key.toUpperCase())) env[key] = value;
	}
	return env;
}

export async function execute(options: ExecuteOptions): Promise<ExecuteResult> {
	const {
		language,
		code,
		timeoutMs = 30_000,
		maxOutputBytes = 1_000_000,
	} = options;
	const runtime = RUNTIMES[language];
	const executable = resolveRuntime(language);
	if (!executable)
		throw new Error(
			`Aucun interpréteur trouvé pour ${language} (cherché : ${runtime.commands.join(", ")})`,
		);

	const workDir = await mkdtemp(join(tmpdir(), "free-context-"));
	try {
		const script = join(workDir, `script${runtime.extension}`);
		await writeFile(script, code, "utf8");
		return await run(
			executable,
			runtime.args(script),
			options.cwd ?? workDir,
			timeoutMs,
			maxOutputBytes,
		);
	} finally {
		await rm(workDir, { recursive: true, force: true });
	}
}

function run(
	command: string,
	args: string[],
	cwd: string,
	timeoutMs: number,
	maxOutputBytes: number,
): Promise<ExecuteResult> {
	return new Promise((resolve, reject) => {
		const started = Date.now();
		// shortcut: seul le processus principal est tué au timeout, pas ses enfants. Tuer l'arbre complet
		// (groupe de processus sous Unix, taskkill /T sous Windows) quand on passera au niveau 2.
		const child = spawn(command, args, {
			cwd,
			env: cleanEnv(),
			stdio: ["ignore", "pipe", "pipe"],
			windowsHide: true,
		});

		let stdout = "";
		let stderr = "";
		let totalBytes = 0;
		let truncated = false;
		let timedOut = false;

		const collect = (chunk: Buffer, append: (text: string) => void) => {
			if (truncated) return;
			const room = maxOutputBytes - totalBytes;
			if (chunk.length > room) {
				truncated = true;
				chunk = chunk.subarray(0, room);
			}
			totalBytes += chunk.length;
			append(chunk.toString("utf8"));
		};
		child.stdout.on("data", (chunk: Buffer) =>
			collect(chunk, (t) => (stdout += t)),
		);
		child.stderr.on("data", (chunk: Buffer) =>
			collect(chunk, (t) => (stderr += t)),
		);

		const timer = setTimeout(() => {
			timedOut = true;
			child.kill();
		}, timeoutMs);

		child.on("error", (error) => {
			clearTimeout(timer);
			reject(error);
		});
		child.on("close", (exitCode) => {
			clearTimeout(timer);
			resolve({
				exitCode,
				stdout,
				stderr,
				timedOut,
				truncated,
				durationMs: Date.now() - started,
			});
		});
	});
}
