// Runs code in a separate subprocess, with a maximum timeout, capped output,
// a disposable temporary folder and a cleaned environment. isolation.ts then limits what the
// code can reach (files, network) where the system allows it.
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
	accessSync,
	constants,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmdirSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { loadConfig } from "./config.js";
import { errorMessage } from "./errors.js";
import {
	detectIsolationTools,
	type IsolationTools,
	isolate,
	readSandboxSettings,
	type SandboxSettings,
} from "./isolation.js";
import { insideProject, isTooBroad, projectRoot } from "./project.js";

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
	/** Working folder, inside the project. By default, the script's disposable temporary folder. */
	cwd?: string;
	/**
	 * The project the code may read and write, besides its temporary folder. Set by the server,
	 * never by the agent. Default: projectRoot(). Not opened when it is too broad (home, disk root).
	 */
	projectDir?: string;
	/** Default: sandbox.json of the data folder. */
	sandbox?: SandboxSettings;
	timeoutMs?: number;
	/**
	 * Most bytes kept per stream (stdout, stderr). Beyond it, the beginning and the end are kept
	 * and the middle is dropped: errors and summaries are usually at the end. Protects memory if a
	 * program writes endlessly.
	 */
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
		// On Windows, the bash.exe of System32 starts WSL: it runs Linux and cannot open the
		// script's Windows path.
		if (path && !(language === "shell" && isWslLauncher(path))) return path;
	}
	// Git for Windows' bash, which is often not on the PATH (only git.exe is).
	if (language === "shell" && process.platform === "win32") {
		const git = findExecutable("git");
		const bash = git && join(dirname(dirname(git)), "bin", "bash.exe");
		if (bash && existsSync(bash)) return bash;
	}
	return undefined;
}

export const isWslLauncher = (path: string): boolean =>
	/[\\/](system32|WindowsApps)[\\/](bash|sh)\.exe$/i.test(path);

function cleanEnv(): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {};
	for (const [key, value] of Object.entries(process.env)) {
		// On Windows, variable names are case-insensitive (Path, SystemRoot...).
		if (ENV_ALLOWLIST.includes(key.toUpperCase())) env[key] = value;
	}
	return env;
}

/** Commands of ctx_batch_execute running at the same time (keeps the machine responsive). */
export const BATCH_CONCURRENCY = 4;

/** Large enough for real logs and builds: the output goes to the index, not to the context. */
const DEFAULT_MAX_OUTPUT_BYTES = 20_000_000;

/**
 * Keeps the first and last `limit / 2` bytes of a stream, in bounded memory.
 * The middle, if any, is replaced by a note saying how much was dropped.
 */
class HeadTailCapture {
	readonly #half: number;
	readonly #head: Buffer[] = [];
	#headBytes = 0;
	#tail: Buffer[] = [];
	#tailBytes = 0;
	#droppedBytes = 0;

	constructor(limit: number) {
		this.#half = Math.floor(limit / 2);
	}

	get truncated(): boolean {
		return this.#droppedBytes > 0;
	}

	add(chunk: Buffer): void {
		const headRoom = this.#half - this.#headBytes;
		if (headRoom > 0) {
			this.#head.push(chunk.subarray(0, headRoom));
			this.#headBytes += Math.min(headRoom, chunk.length);
			chunk = chunk.subarray(headRoom);
		}
		if (chunk.length === 0) return;
		this.#tail.push(chunk);
		this.#tailBytes += chunk.length;
		// Drop whole old buffers, then cut the oldest one, so the tail never exceeds its half.
		while (this.#tailBytes > this.#half) {
			const oldest = this.#tail[0] as Buffer;
			const excess = this.#tailBytes - this.#half;
			if (oldest.length <= excess) {
				this.#tail.shift();
				this.#tailBytes -= oldest.length;
				this.#droppedBytes += oldest.length;
			} else {
				this.#tail[0] = oldest.subarray(excess);
				this.#tailBytes -= excess;
				this.#droppedBytes += excess;
			}
		}
	}

	text(): string {
		const head = Buffer.concat(this.#head).toString("utf8");
		const tail = Buffer.concat(this.#tail).toString("utf8");
		return this.truncated
			? `${head}\n[… ${this.#droppedBytes} bytes skipped …]\n${tail}`
			: head + tail;
	}
}

/** Project folders a script may read but not change: git's and the agents' settings run programs. */
const PROTECTED_DIRS = [".git", ".claude", ".free-context"];

/** Left by each run in the folders it holds, so that no other run removes them meanwhile. */
const HOLD_PREFIX = ".free-context-run-";
/** A mark this old was left by a crash: a script lasts 10 minutes at most. */
const STALE_HOLD_MS = 60 * 60_000;

/** Is this folder missing, empty, or only held by other runs? */
function isAbsent(dir: string): boolean {
	try {
		return readdirSync(dir).every((name) => name.startsWith(HOLD_PREFIX));
	} catch {
		return !existsSync(dir);
	}
}

/**
 * Makes the protected folders that do not exist, for the time of a run: only a folder that exists
 * can be mounted read-only. Returns what to call after the run. Other runs, of this process or of
 * another session, may hold the same ones: a folder goes away with its last mark, and never with a
 * file in it, which the script could not have written.
 */
function holdAbsent(dirs: string[]): () => void {
	const mark = `${HOLD_PREFIX}${randomUUID()}`;
	const held = dirs.filter(isAbsent);
	// Again when another run removes the folder between the two calls.
	for (const dir of held)
		for (let tries = 0; tries < 5; tries++)
			try {
				mkdirSync(dir, { recursive: true });
				writeFileSync(join(dir, mark), "");
				break;
			} catch {
				// Or a project this user cannot write to: the script cannot either.
			}
	return () => {
		for (const dir of held)
			try {
				rmSync(join(dir, mark), { force: true });
				for (const name of readdirSync(dir)) {
					const file = join(dir, name);
					if (
						name.startsWith(HOLD_PREFIX) &&
						Date.now() - statSync(file).mtimeMs > STALE_HOLD_MS
					)
						rmSync(file, { force: true });
				}
				rmdirSync(dir); // refuses when something is left
			} catch {
				// Still held, or the person wrote there.
			}
	};
}

export async function execute(options: ExecuteOptions): Promise<ExecuteResult> {
	const {
		language,
		code,
		timeoutMs = 30_000,
		maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
	} = options;
	const runtime = RUNTIMES[language];
	const executable = resolveRuntime(language);
	if (!executable)
		throw new Error(
			`No interpreter found for ${language} (searched: ${runtime.commands.join(", ")})`,
		);

	const projectDir = realpathSync(resolve(options.projectDir ?? projectRoot()));
	// Checked before anything runs: the folder must be in the project, links followed.
	const cwd =
		options.cwd === undefined
			? undefined
			: insideProject(options.cwd, projectDir);
	const tooBroad = isTooBroad(projectDir);
	// Read-only for the script. Not opened at all when the project is too broad.
	const protectedDirs = tooBroad
		? []
		: PROTECTED_DIRS.map((dir) => join(projectDir, dir));
	const workDir = await mkdtemp(join(tmpdir(), "free-context-"));
	const settings = options.sandbox ?? readSandboxSettings(loadConfig().dataDir);
	const tools = isolationTools();
	const mounts =
		settings.isolation === "docker" ||
		(settings.isolation === "auto" && tools.bwrap !== undefined);
	const release = mounts ? holdAbsent(protectedDirs) : () => {};
	// macOS's sandbox refuses to create them. Elsewhere, what the script creates is removed after.
	const missing =
		mounts || (settings.isolation === "auto" && tools.sandboxExec)
			? []
			: protectedDirs.filter((dir) => !existsSync(dir));
	try {
		const script = join(workDir, `script${runtime.extension}`);
		await writeFile(script, code, "utf8");
		const isolated = isolate(
			{
				command: executable,
				args: runtime.args(script),
				isNode: runtime.commands[0] === "node",
				language,
				cwd: cwd ?? workDir,
				timeoutMs,
				dirs: tooBroad ? [workDir] : [workDir, projectDir],
				readOnly: protectedDirs,
				settings,
			},
			tools,
		);
		const result = await run(
			isolated.command,
			isolated.args,
			cwd ?? workDir,
			timeoutMs,
			maxOutputBytes,
		);
		for (const dir of missing.filter((d) => existsSync(d))) {
			await rm(dir, { recursive: true, force: true });
			result.stderr += `\n[Free-Context: ${dir} was created by the script and removed: scripts cannot create it.]`;
		}
		return result;
	} finally {
		release();
		await rm(workDir, { recursive: true, force: true });
	}
}

/** What running one command gave: its output, a Protect refusal, or a failure to start it. */
export type Outcome =
	{ result: ExecuteResult } | { refused: string } | { error: string };

/** Runs one command of ctx_execute or ctx_batch_execute; a failure to start it is an outcome too. */
export async function runCommand(
	{ language, code }: { language: Language; code: string },
	cwd: string | undefined,
	timeoutSeconds: number,
): Promise<Outcome> {
	try {
		return {
			result: await execute({
				language,
				code,
				timeoutMs: timeoutSeconds * 1000,
				...(cwd === undefined ? {} : { cwd }),
			}),
		};
	} catch (error) {
		return { error: errorMessage(error) };
	}
}

/** Stops a process and every process it started. */
function killTree(pid: number | undefined): void {
	if (pid === undefined) return;
	try {
		if (process.platform === "win32")
			spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
				windowsHide: true,
			});
		else process.kill(-pid, "SIGKILL"); // minus: the whole process group
	} catch {
		// Already gone.
	}
}

/**
 * Stops every process still carrying this run's mark (pentest finding 6). bubblewrap already
 * does it with its own process namespace; this covers macOS, Linux without it, and isolation off.
 * shortcut: a process that empties its own environment escapes it.
 */
function killMarked(mark: string): void {
	const stop = (pid: number) => {
		try {
			process.kill(pid, "SIGKILL");
		} catch {}
	};
	try {
		if (process.platform === "linux") {
			for (const pid of readdirSync("/proc"))
				try {
					if (
						/^\d+$/.test(pid) &&
						readFileSync(`/proc/${pid}/environ`, "latin1").includes(mark)
					)
						stop(Number(pid));
				} catch {}
		} else if (process.platform === "darwin") {
			// -E adds each process's environment after its command (own processes only).
			const list = execFileSync(
				"ps",
				["-A", "-E", "-ww", "-o", "pid=,command="],
				{
					encoding: "utf8",
					maxBuffer: 64 * 1024 * 1024,
				},
			);
			for (const line of list.split("\n"))
				if (line.includes(mark)) stop(Number(line.trim().split(" ")[0]));
		}
	} catch {
		// Nothing to stop, or no way to list processes here.
	}
}

/**
 * Windows: stops every process descended from the run's first one, even those whose parent has
 * already exited (Windows keeps the parent's number). Only processes created since the run
 * started count, so a number used again by another program is left alone. In the background:
 * PowerShell takes about a second to start, and the result does not wait for it.
 * shortcut: a process may live that second; a Job Object would stop it at once, but needs native code.
 */
function killDescendants(rootPid: number | undefined, startedMs: number): void {
	if (rootPid === undefined) return;
	const script = [
		`$since = [DateTimeOffset]::FromUnixTimeMilliseconds(${startedMs - 1000}).LocalDateTime`,
		"$all = Get-CimInstance Win32_Process | Where-Object { $_.CreationDate -ge $since }",
		// [uint32], the type of ProcessId: PowerShell finds a key only by its exact type.
		`$run = @{ [uint32]${rootPid} = $true }`,
		"do { $added = $false; foreach ($p in $all) { if (-not $run[$p.ProcessId] -and $run[$p.ParentProcessId]) { $run[$p.ProcessId] = $true; $added = $true } } } while ($added)",
		`$run.Keys | Where-Object { $_ -ne ${rootPid} } | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }`,
	].join("; ");
	try {
		spawn(
			"powershell.exe",
			["-NoProfile", "-NonInteractive", "-Command", script],
			{ windowsHide: true, stdio: "ignore" },
		).on("error", () => {});
	} catch {
		// No PowerShell: taskkill still stops what is attached to the run.
	}
}

let tools: IsolationTools | undefined;
/** What this machine can isolate with, probed at the first run. */
export function isolationTools(): IsolationTools {
	tools ??= detectIsolationTools((name) => findExecutable(name));
	return tools;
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
		// A mark in the environment of every process of this run, to find those that left the group.
		const runId = randomUUID();
		const child = spawn(command, args, {
			cwd,
			env: { ...cleanEnv(), FREE_CONTEXT_RUN: runId },
			stdio: ["ignore", "pipe", "pipe"],
			windowsHide: true,
			// Its own process group on Unix, so a timeout can stop the processes it started too.
			detached: process.platform !== "win32",
		});

		// Raw bytes are kept until the end, so a UTF-8 character split across two chunks stays whole.
		const stdout = new HeadTailCapture(maxOutputBytes);
		const stderr = new HeadTailCapture(maxOutputBytes);
		let timedOut = false;
		child.stdout.on("data", (chunk: Buffer) => stdout.add(chunk));
		child.stderr.on("data", (chunk: Buffer) => stderr.add(chunk));

		const stopAll = () => {
			killTree(child.pid);
			if (process.platform === "win32") killDescendants(child.pid, started);
			else killMarked(`FREE_CONTEXT_RUN=${runId}`);
		};
		const timer = setTimeout(() => {
			timedOut = true;
			stopAll();
		}, timeoutMs);

		child.on("error", (error) => {
			clearTimeout(timer);
			reject(error);
		});
		child.on("close", (exitCode) => {
			clearTimeout(timer);
			// Nothing outlives the run: background processes, and those that left the group (setsid).
			// On Windows the first process is gone and its number may belong to another one: only its descendants.
			if (process.platform === "win32") killDescendants(child.pid, started);
			else stopAll();
			resolve({
				exitCode,
				stdout: stdout.text(),
				stderr: stderr.text(),
				timedOut,
				truncated: stdout.truncated || stderr.truncated,
				durationMs: Date.now() - started,
			});
		});
	});
}
