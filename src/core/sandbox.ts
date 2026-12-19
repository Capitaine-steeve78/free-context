// Runs code in a separate subprocess, with a maximum timeout, capped output,
// a disposable temporary folder and a cleaned environment.
//
// shortcut: isolation level 1 only (subprocess). The code can still read the user's files
// and access the network. Switch to bubblewrap/firejail or a container
// (levels 2 and 3 of idea 3) before running untrusted code.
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
	/** Candidate executables, from most to least preferred. */
	commands: string[];
	extension: string;
	args: (scriptPath: string) => string[];
}

const RUNTIMES: Record<Language, Runtime> = {
	javascript: { commands: ["node"], extension: ".mjs", args: (f) => [f] },
	// Node 24 can run TypeScript directly (type stripping).
	typescript: { commands: ["node"], extension: ".ts", args: (f) => [f] },
	python: {
		// On Windows, "python3" is often the Microsoft Store shortcut, not a real Python.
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

/** Environment variables passed to the executed code. Everything else (API keys, tokens...) is removed. */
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
	/** Working folder. By default, the script's disposable temporary folder. */
	cwd?: string;
	timeoutMs?: number;
	/** Beyond this, the output is cut (protects memory if a program writes endlessly). */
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

/** Looks up an executable in PATH, like `which`. Returns its full path, or undefined. */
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
				// not here, keep going
			}
		}
	}
	return undefined;
}

/** The languages usable on this machine, with the executable found for each. */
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
		// On Windows, variable names are case-insensitive (Path, SystemRoot...).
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
			`No interpreter found for ${language} (searched: ${runtime.commands.join(", ")})`,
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
		// shortcut: only the main process is killed on timeout, not its children. Kill the whole tree
		// (process group on Unix, taskkill /T on Windows) when we move to level 2.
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
