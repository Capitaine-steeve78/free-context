// Isolation of the code run by ctx_execute, on top of the subprocess of sandbox.ts.
// The code sees only its temporary folder and the project folder, and has no network, unless
// sandbox.json says otherwise. How, by system:
// - Linux with bubblewrap: a new mount, network, PID and user namespace (every language);
// - macOS: sandbox-exec, with a profile written for the run (every language);
// - otherwise, for JavaScript and TypeScript: Node's permission model (Node 25+ for the network);
// - otherwise: no isolation, and `free-context doctor` says so.
// "isolation": "docker" in sandbox.json runs every script in a throwaway container instead
// (for servers: Linux or macOS hosts).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, posix } from "node:path";
import { z } from "zod";

export const SANDBOX_FILE = "sandbox.json";

export const sandboxFileSchema = z.object({
	/** Lets the code reach the network. */
	network: z.boolean().default(false),
	/** "off": the code runs as a plain subprocess, with the user's rights. */
	isolation: z.enum(["auto", "off", "docker"]).default("auto"),
	/** With "docker": the image of each language, to replace a default one. */
	images: z.record(z.string(), z.string().min(1)).default({}),
});

/** Default images for "docker", and the interpreter each one runs. */
export const DOCKER_IMAGES: Record<
	string,
	{ image: string; interpreter: string }
> = {
	javascript: { image: "node:26-slim", interpreter: "node" },
	typescript: { image: "node:26-slim", interpreter: "node" },
	python: { image: "python:3-slim", interpreter: "python3" },
	shell: { image: "debian:stable-slim", interpreter: "bash" },
	powershell: { image: "mcr.microsoft.com/powershell", interpreter: "pwsh" },
};
export type SandboxSettings = z.infer<typeof sandboxFileSchema>;

/** sandbox.json of the data folder, read at each run so a change applies at once. */
export function readSandboxSettings(dataDir: string): SandboxSettings {
	try {
		return sandboxFileSchema.parse(
			JSON.parse(readFileSync(join(dataDir, SANDBOX_FILE), "utf8")),
		);
	} catch {
		// Missing or broken file: the safe defaults (a broken file is shown in the dashboard).
		return sandboxFileSchema.parse({});
	}
}

export interface IsolationInput {
	command: string;
	args: string[];
	/** True when `command` is Node.js (JavaScript, TypeScript). */
	isNode: boolean;
	language: string;
	/** Working folder of the run. */
	cwd: string;
	timeoutMs: number;
	/** Folders the code may read and write: its temporary folder and the project. */
	dirs: string[];
	/**
	 * Inside those, folders kept read-only: what runs later outside the sandbox (git hooks and
	 * config, agent settings, team rules). Pentest finding 10.
	 */
	readOnly?: string[];
	settings: SandboxSettings;
}

export interface Isolated {
	command: string;
	args: string[];
	/** What protects the run, in a few words (shown by doctor). */
	level: string;
	/** True when the network is really cut. */
	networkBlocked: boolean;
}

/** What this machine can do, found once. */
export interface IsolationTools {
	platform: NodeJS.Platform;
	/** Path of a working bwrap, if any. */
	bwrap?: string;
	/** bubblewrap 0.8+ can forbid user namespaces inside the sandbox. */
	bwrapDisableUserns?: boolean;
	/** Path of macOS's sandbox-exec, if any. */
	sandboxExec?: string;
	/** Path of the docker command, if any. */
	docker?: string;
	/** Major version of the `node` that runs JavaScript, if found. */
	nodeMajor?: number;
}

export function isolate(
	input: IsolationInput,
	tools: IsolationTools,
): Isolated {
	const { command, args, settings } = input;
	if (settings.isolation === "off")
		return {
			command,
			args,
			level: "off (sandbox.json)",
			networkBlocked: false,
		};
	if (settings.isolation === "docker")
		return {
			command: dockerCommand(tools),
			args: dockerArgs(input),
			level: "docker",
			networkBlocked: !settings.network,
		};
	if (tools.platform === "linux" && tools.bwrap)
		return {
			command: tools.bwrap,
			args: [
				...bwrapArgs({
					...input,
					disableUserns: tools.bwrapDisableUserns === true,
				}),
				"--",
				...withLimits(input),
			],
			level: "bubblewrap",
			networkBlocked: !settings.network,
		};
	if (tools.platform === "darwin" && tools.sandboxExec)
		return {
			command: tools.sandboxExec,
			args: ["-p", seatbeltProfile(input), ...withLimits(input)],
			level: "sandbox-exec",
			networkBlocked: !settings.network,
		};
	if (input.isNode && tools.nodeMajor !== undefined && tools.nodeMajor >= 22) {
		// --allow-net exists from Node 25; before, the permission model leaves the network open.
		const netFlag = tools.nodeMajor >= 25;
		return {
			command,
			args: [...nodePermissionArgs(input, netFlag), ...args],
			level: "Node permission model",
			networkBlocked: netFlag && !settings.network,
		};
	}
	return { command, args, level: "none", networkBlocked: false };
}

function dockerCommand(tools: IsolationTools): string {
	if (tools.platform === "win32")
		throw new Error(
			'"isolation": "docker" needs a Linux or macOS host: the folders are shared at the same path.',
		);
	if (!tools.docker)
		throw new Error(
			'"isolation": "docker" is set in sandbox.json, but docker was not found.',
		);
	return tools.docker;
}

/**
 * A throwaway container: the two folders at the same path, the user's own ids (files stay
 * theirs), no network unless allowed. `timeout` inside the container stops it even if the
 * docker client is killed.
 */
export function dockerArgs(
	input: Pick<
		IsolationInput,
		"args" | "dirs" | "readOnly" | "settings" | "language" | "cwd" | "timeoutMs"
	>,
	ids = process.getuid
		? `${process.getuid()}:${process.getgid?.()}`
		: undefined,
): string[] {
	const known = DOCKER_IMAGES[input.language];
	if (!known) throw new Error(`No docker image for ${input.language}.`);
	const image = input.settings.images[input.language] ?? known.image;
	const args = [
		"run",
		"--rm",
		"--network",
		input.settings.network ? "bridge" : "none",
		// Limits and no privileges (pentest finding 7): a fork bomb or a leak stays in the box.
		"--pids-limit",
		String(MAX_PROCESSES),
		"--memory",
		`${MAX_MEMORY_MB}m`,
		"--cap-drop",
		"ALL",
		"--security-opt",
		"no-new-privileges",
		"--read-only",
		"--tmpfs",
		"/tmp",
	];
	if (ids) args.push("--user", ids);
	for (const dir of input.dirs) args.push("--volume", `${dir}:${dir}`);
	for (const dir of existing(input.readOnly))
		args.push("--volume", `${dir}:${dir}:ro`);
	args.push("--workdir", input.cwd, "--env", "HOME=/tmp", image);
	const seconds = String(Math.ceil(input.timeoutMs / 1000));
	return [
		...args,
		"timeout",
		"-s",
		"KILL",
		seconds,
		known.interpreter,
		...input.args,
	];
}

/** Node flags: files only in `dirs`, no child process, no network unless allowed. */
export function nodePermissionArgs(
	input: Pick<IsolationInput, "dirs" | "settings">,
	netFlag: boolean,
): string[] {
	const flags = ["--permission"];
	for (const dir of input.dirs) {
		// An existing folder is granted with everything inside it.
		flags.push(`--allow-fs-read=${dir}`, `--allow-fs-write=${dir}`);
	}
	if (netFlag && input.settings.network) flags.push("--allow-net");
	return flags;
}

/** bubblewrap: system folders read-only, `dirs` read-write, nothing else of the user's files. */
export function bwrapArgs(
	input: Pick<IsolationInput, "command" | "dirs" | "settings" | "readOnly"> & {
		disableUserns?: boolean;
	},
): string[] {
	const args = ["--die-with-parent", "--new-session", "--unshare-all"];
	if (input.settings.network) args.push("--share-net");
	for (const dir of [
		"/usr",
		"/bin",
		"/sbin",
		"/lib",
		"/lib32",
		"/lib64",
		"/etc",
		"/opt",
	])
		args.push("--ro-bind-try", dir, dir);
	// An interpreter installed outside /usr (nvm, pyenv…) needs its own folder.
	const root = interpreterRoot(input.command);
	if (root && root !== "/usr" && !root.startsWith("/usr/")) {
		args.push("--ro-bind-try", root, root);
		// The command itself, when it is a link from elsewhere (~/bin/python3): that file only.
		args.push("--ro-bind-try", input.command, input.command);
	}
	args.push("--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp");
	// After /tmp, so that a temporary folder inside it is bound on top of the empty tmpfs.
	for (const dir of input.dirs) args.push("--bind", dir, dir);
	for (const dir of input.readOnly ?? []) args.push("--ro-bind-try", dir, dir);
	// No user namespace inside (`unshare -U` gives root in a new one: a large kernel surface).
	if (input.disableUserns) args.push("--unshare-user", "--disable-userns");
	return args;
}

/**
 * macOS sandbox profile: everything allowed except the network, writes outside `dirs`, and
 * reading the content of user files (home, other users, disks, temporary folders) outside `dirs`
 * and the interpreter's folder. File names and sizes stay visible, so paths still resolve.
 */
export function seatbeltProfile(
	input: Pick<IsolationInput, "command" | "dirs" | "settings" | "readOnly">,
	home = process.env.HOME,
): string {
	// The profile language wants real paths (/tmp is /private/tmp on macOS).
	const real = (path: string) => {
		try {
			return realpathSync(path);
		} catch {
			return path;
		}
	};
	const quote = (path: string) => JSON.stringify(real(path));
	const dirs = input.dirs.map((d) => `(subpath ${quote(d)})`).join(" ");
	const lines = ["(version 1)", "(allow default)"];
	if (!input.settings.network) lines.push("(deny network*)");
	lines.push(
		"(deny file-write*)",
		`(allow file-write* ${dirs} (subpath "/dev"))`,
	);
	// Later rules win: these stay read-only inside the project.
	if (input.readOnly?.length)
		lines.push(
			`(deny file-write* ${input.readOnly.map((d) => `(subpath ${quote(d)})`).join(" ")})`,
		);
	// Nothing started through launchd runs inside the sandbox: no opening apps or scripts
	// (`open x.command`), no Apple Events, no clipboard. Pentest finding 4.
	lines.push(
		'(deny process-exec (literal "/usr/bin/open") (literal "/usr/bin/osascript"))',
		'(deny mach-lookup (global-name "com.apple.coreservices.launchservicesd") (global-name "com.apple.coreservices.appleevents") (global-name "com.apple.pasteboard.1"))',
	);
	const userFiles = [
		"/Users",
		"/Volumes",
		"/private/var/folders",
		...(home ? [home] : []),
	];
	// The interpreter's own install, when it lives in a user folder (nvm, a CI tool cache).
	const runtime = interpreterRoot(input.command, home);
	const runtimeAllow = runtime
		? ` (subpath ${quote(runtime)}) (literal ${JSON.stringify(input.command)})`
		: "";
	lines.push(
		`(deny file-read-data ${userFiles.map((p) => `(subpath ${quote(p)})`).join(" ")})`,
		`(allow file-read-data ${dirs}${runtimeAllow})`,
	);
	return lines.join("\n");
}

const MAX_PROCESSES = 1024;
/** The shell's limit counts every process of the user, desktop included: kept higher. */
const MAX_USER_PROCESSES = 4096;
const MAX_MEMORY_MB = 4096;
/** In 512-byte blocks (the smallest unit a shell uses): 2 GB at most per file written. */
const MAX_FILE_BLOCKS = 4 * 1024 * 1024;

/**
 * The command, started by a shell that first lowers its limits: processes, file size, and memory
 * except for Node, whose engine reserves far more address space than it uses. A limit the system
 * refuses (macOS has no memory limit) is skipped. Pentest finding 7.
 * shortcut: the process limit counts all the user's processes, not only these; a cgroup would
 * count only them, if the user can create one.
 */
export function withLimits(
	input: Pick<IsolationInput, "command" | "args" | "isNode">,
): string[] {
	const limits = [
		// -u in bash and zsh; dash (Debian's sh) calls it -p.
		`ulimit -u ${MAX_USER_PROCESSES} 2>/dev/null || ulimit -p ${MAX_USER_PROCESSES}`,
		`ulimit -f ${MAX_FILE_BLOCKS}`,
		...(input.isNode ? [] : [`ulimit -v ${MAX_MEMORY_MB * 1024}`]),
	];
	const script = `${limits.map((l) => `${l} 2>/dev/null;`).join(" ")} exec "$@"`;
	return ["/bin/sh", "-c", script, "sh", input.command, ...input.args];
}

function existing(dirs: string[] = []): string[] {
	return dirs.filter((dir) => existsSync(dir));
}

/**
 * The folder an interpreter is installed in (`<root>/bin/python3`), opened read-only so it can
 * load its libraries. Links are followed first: `~/bin/python3` is not an install of `~`. None
 * when that folder would open the user's files: a disk root, the home folder, a parent of it, or
 * a folder right inside it (`~/.local`, `~/Library`). Pentest of 2026-12-21, finding 2.
 */
export function interpreterRoot(
	command: string,
	home = process.env.HOME ?? homedir(),
): string | undefined {
	let real = command;
	try {
		real = realpathSync(command);
	} catch {}
	// POSIX paths: only bubblewrap and macOS use it.
	const { dirname, isAbsolute, relative, sep } = posix;
	const root = dirname(dirname(real));
	// A system interpreter (/bin/bash is /usr/bin/bash on most Linux): nothing more to open.
	if (dirname(root) === root || root === "/usr") return undefined;
	let realHome = home;
	try {
		realHome = realpathSync(home);
	} catch {}
	const fromHome = relative(realHome, root);
	const inHome = !fromHome.startsWith("..") && !isAbsolute(fromHome);
	const parentOfHome = !relative(root, realHome).startsWith("..");
	if (parentOfHome || (inHome && fromHome.split(sep).length < 2))
		return undefined;
	return root;
}

/** Finds what this machine offers. Each probe runs a tiny command, so it is done once. */
export function detectIsolationTools(
	findExecutable: (name: string) => string | undefined,
	platform = process.platform,
): IsolationTools {
	const tools: IsolationTools = { platform };
	const node = findExecutable("node");
	if (node) {
		try {
			const version = execFileSync(node, ["--version"], { encoding: "utf8" });
			tools.nodeMajor = Number(/^v(\d+)/.exec(version)?.[1]);
		} catch {
			// No usable node: JavaScript will fail anyway, with a clear error.
		}
	}
	const docker = findExecutable("docker");
	if (docker) tools.docker = docker;
	if (platform === "darwin") {
		const sandboxExec = findExecutable("sandbox-exec");
		if (sandboxExec) tools.sandboxExec = sandboxExec;
	}
	const bwrap = platform === "linux" ? findExecutable("bwrap") : undefined;
	if (bwrap) {
		try {
			// Some systems forbid the user namespaces bwrap needs (Ubuntu 24.04's AppArmor rule).
			execFileSync(bwrap, ["--unshare-all", "--ro-bind", "/", "/", "true"], {
				stdio: "ignore",
				timeout: 5000,
			});
			tools.bwrap = bwrap;
		} catch {
			// Not usable here: fall back to the next level.
		}
		if (tools.bwrap)
			try {
				execFileSync(
					bwrap,
					[
						"--unshare-all",
						"--unshare-user",
						"--disable-userns",
						"--ro-bind",
						"/",
						"/",
						"true",
					],
					{ stdio: "ignore", timeout: 5000 },
				);
				tools.bwrapDisableUserns = true;
			} catch {
				// Older bubblewrap: nested user namespaces stay possible.
			}
	}
	return tools;
}
