import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	bwrapArgs,
	dockerArgs,
	interpreterRoot,
	isolate,
	readSandboxSettings,
	sandboxFileSchema,
	seatbeltProfile,
	withLimits,
} from "../src/core/isolation.js";
import {
	execute,
	findExecutable,
	isolationTools,
} from "../src/core/sandbox.js";

const closed = sandboxFileSchema.parse({});
const open = sandboxFileSchema.parse({ network: true });
const input = {
	command: "/usr/bin/python3",
	args: ["script.py"],
	isNode: false,
	language: "python",
	cwd: "/tmp/run",
	timeoutMs: 30_000,
	dirs: ["/tmp/run", "/home/me/project"],
	settings: closed,
};

describe("isolation choice", () => {
	it("uses bubblewrap on Linux: no network, only the run and project folders", () => {
		const result = isolate(input, {
			platform: "linux",
			bwrap: "/usr/bin/bwrap",
		});
		expect(result.command).toBe("/usr/bin/bwrap");
		expect(result.args).toContain("--unshare-all");
		expect(result.args).not.toContain("--share-net");
		expect(result.args.join(" ")).toContain(
			"--bind /home/me/project /home/me/project",
		);
		// Through a shell that lowers the limits first (processes, file size, memory).
		const command = result.args.slice(result.args.indexOf("--") + 1);
		expect(command.slice(0, 2)).toEqual(["/bin/sh", "-c"]);
		expect(command[2]).toMatch(
			/ulimit -u \d+.*ulimit -f \d+.*ulimit -v \d+.*exec "\$@"/,
		);
		expect(command.slice(3)).toEqual(["sh", "/usr/bin/python3", "script.py"]);
		// Node reserves much more memory than it uses: no memory limit for it.
		expect(withLimits({ ...input, isNode: true })[2]).not.toContain(
			"ulimit -v",
		);
		expect(result.networkBlocked).toBe(true);
		const withNet = isolate(
			{ ...input, settings: open },
			{ platform: "linux", bwrap: "/usr/bin/bwrap" },
		);
		expect(withNet.args).toContain("--share-net");
	});

	it("uses Node's permission model for JavaScript elsewhere", () => {
		const node = {
			...input,
			command: "node",
			args: ["script.mjs"],
			isNode: true,
		};
		const result = isolate(node, { platform: "win32", nodeMajor: 26 });
		expect(result.args).toEqual([
			"--permission",
			"--allow-fs-read=/tmp/run",
			"--allow-fs-write=/tmp/run",
			"--allow-fs-read=/home/me/project",
			"--allow-fs-write=/home/me/project",
			"script.mjs",
		]);
		expect(result.networkBlocked).toBe(true);
		expect(
			isolate({ ...node, settings: open }, { platform: "win32", nodeMajor: 26 })
				.args,
		).toContain("--allow-net");
		// Node 24 has no --allow-net: files are limited, the network is not.
		const old = isolate(node, { platform: "win32", nodeMajor: 24 });
		expect(old.args).not.toContain("--allow-net");
		expect(old.networkBlocked).toBe(false);
	});

	it("writes a macOS profile: no network, writes and home reads only in the folders", () => {
		const result = isolate(input, {
			platform: "darwin",
			sandboxExec: "/usr/bin/sandbox-exec",
		});
		expect(result.args.slice(0, 1)).toEqual(["-p"]);
		const profile = seatbeltProfile(input, "/home/me");
		expect(profile).toContain("(deny network*)");
		expect(profile).toContain(
			'(allow file-write* (subpath "/tmp/run") (subpath "/home/me/project")',
		);
		// User files: /Users, other disks, temporary folders and the home folder.
		expect(profile).toMatch(
			/\(deny file-read-data .*Volumes.*\(subpath "\/home\/me"\)\)/,
		);
		expect(
			seatbeltProfile({ ...input, settings: open }, "/home/me"),
		).not.toContain("network");
		// A shell in /bin must not open the whole disk to reading.
		expect(
			seatbeltProfile({ ...input, command: "/bin/bash" }, "/home/me"),
		).not.toMatch(/subpath "(\/|[A-Z]:\\\\)"/);
		expect(
			bwrapArgs({ ...input, command: "/bin/bash" }).join(" "),
		).not.toContain("--ro-bind-try / /");
	});

	it("runs in a throwaway container with isolation docker", () => {
		const docker = sandboxFileSchema.parse({
			isolation: "docker",
			images: { python: "my/python" },
		});
		const args = dockerArgs({ ...input, settings: docker }, "1000:1000");
		expect(args).toEqual([
			"run",
			"--rm",
			"--network",
			"none",
			"--pids-limit",
			"1024",
			"--memory",
			"4096m",
			"--cap-drop",
			"ALL",
			"--security-opt",
			"no-new-privileges",
			"--read-only",
			"--tmpfs",
			"/tmp",
			"--user",
			"1000:1000",
			"--volume",
			"/tmp/run:/tmp/run",
			"--volume",
			"/home/me/project:/home/me/project",
			"--workdir",
			"/tmp/run",
			"--env",
			"HOME=/tmp",
			"my/python",
			"timeout",
			"-s",
			"KILL",
			"30",
			"python3",
			"script.py",
		]);
		expect(
			isolate(
				{ ...input, settings: docker },
				{ platform: "linux", docker: "/usr/bin/docker" },
			).command,
		).toBe("/usr/bin/docker");
		expect(() =>
			isolate({ ...input, settings: docker }, { platform: "linux" }),
		).toThrow(/docker was not found/);
		expect(() =>
			isolate(
				{ ...input, settings: docker },
				{ platform: "win32", docker: "docker" },
			),
		).toThrow(/Linux or macOS/);
	});

	it("says when nothing isolates, and obeys isolation off", () => {
		expect(isolate(input, { platform: "win32" }).level).toBe("none");
		const off = isolate(
			{ ...input, settings: sandboxFileSchema.parse({ isolation: "off" }) },
			{ platform: "linux", bwrap: "/usr/bin/bwrap" },
		);
		expect(off.command).toBe("/usr/bin/python3");
	});

	it("falls back to safe settings when sandbox.json is missing or broken", () => {
		const dir = mkdtempSync(join(tmpdir(), "fc-sbx-"));
		expect(readSandboxSettings(dir)).toEqual({
			network: false,
			isolation: "auto",
			images: {},
		});
		writeFileSync(join(dir, "sandbox.json"), "{ broken");
		expect(readSandboxSettings(dir).network).toBe(false);
		writeFileSync(join(dir, "sandbox.json"), '{"network": true}');
		expect(readSandboxSettings(dir).network).toBe(true);
	});
});

// On a real machine: what the code can and cannot reach.
const tools = isolationTools();
const osIsolated = tools.bwrap !== undefined || tools.sandboxExec !== undefined;
const jsIsolated = osIsolated || (tools.nodeMajor ?? 0) >= 25;

describe.skipIf(!jsIsolated)("isolated run", () => {
	const project = mkdtempSync(join(tmpdir(), "fc-project-"));
	writeFileSync(join(project, "inside.txt"), "visible");
	const outside = join(
		mkdtempSync(join(tmpdir(), "fc-outside-")),
		"secret.txt",
	);
	writeFileSync(outside, "hidden");
	const run = (
		code: string,
		network = false,
		language: "javascript" | "shell" = "javascript",
	) =>
		execute({
			language,
			code,
			projectDir: project,
			sandbox: sandboxFileSchema.parse({ network }),
		});

	it("reads the project, not the rest of the disk", async () => {
		const read = (path: string) =>
			`import { readFileSync } from "node:fs"; console.log(readFileSync(${JSON.stringify(path)}, "utf8"));`;
		expect((await run(read(join(project, "inside.txt")))).stdout).toContain(
			"visible",
		);
		const denied = await run(read(outside));
		expect(denied.exitCode).not.toBe(0);
		expect(denied.stdout).not.toContain("hidden");
	});

	it("has no network unless sandbox.json allows it", async () => {
		const server = createServer((_req, res) => res.end("pong"));
		await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
		const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
		const code = `console.log(await (await fetch(${JSON.stringify(url)})).text());`;
		try {
			const blocked = await run(code);
			expect(blocked.stdout).not.toContain("pong");
			// bwrap's own network namespace has a loopback, but not the host's: still unreachable.
			if (tools.bwrap === undefined)
				expect((await run(code, true)).stdout).toContain("pong");
		} finally {
			server.close();
		}
	}, 30_000); // two Node processes: slow on a busy machine

	it.skipIf(tools.docker === undefined || process.platform === "win32")(
		"runs in docker without network nor the rest of the disk",
		async () => {
			const settings = sandboxFileSchema.parse({ isolation: "docker" });
			const read = await execute({
				language: "javascript",
				projectDir: project,
				sandbox: settings,
				code: `import { readFileSync } from "node:fs"; console.log(readFileSync(${JSON.stringify(join(project, "inside.txt"))}, "utf8")); try { readFileSync(${JSON.stringify(outside)}); console.log("leak"); } catch { console.log("no outside"); } try { await fetch("https://example.com"); console.log("online"); } catch { console.log("offline"); }`,
				timeoutMs: 120_000,
			});
			expect(read.stdout).toContain("visible");
			expect(read.stdout).toContain("no outside");
			expect(read.stdout).toContain("offline");
		},
		180_000,
	);

	it.skipIf(!osIsolated)(
		"isolates shell scripts too (bubblewrap, sandbox-exec)",
		async () => {
			const denied = await run(
				`cat ${JSON.stringify(outside)}`,
				false,
				"shell",
			);
			expect(denied.stdout).not.toContain("hidden");
			expect(
				(
					await run(
						`cat inside.txt || cat ${JSON.stringify(join(project, "inside.txt"))}`,
						false,
						"shell",
					)
				).stdout,
			).toContain("visible");
		},
	);
});

describe.skipIf(
	findExecutable("python") === undefined &&
		findExecutable("python3") === undefined,
)("timeout", () => {
	it("stops the processes the script started, not only the script", async () => {
		const project = mkdtempSync(join(tmpdir(), "fc-tree-"));
		const marker = join(project, "late.txt");
		// The child writes the marker 15 s later; the script itself would wait 30 s. 15 s, because
		// taskkill can take several seconds to start on a busy Windows CI machine.
		const code = [
			"import subprocess, sys, time",
			`subprocess.Popen([sys.executable, "-c", "import time; time.sleep(15); open(${JSON.stringify(JSON.stringify(marker)).slice(1, -1)}, 'w').write('x')"])`,
			"time.sleep(30)",
		].join("\n");
		const started = Date.now();
		const result = await execute({
			language: "python",
			code,
			projectDir: project,
			timeoutMs: 1000,
		});
		expect(result.timedOut).toBe(true);
		// Until well after the moment the child would have written the marker.
		const wait = 17_000 - (Date.now() - started);
		await new Promise((done) => setTimeout(done, Math.max(0, wait)));
		expect(existsSync(marker)).toBe(false);
	}, 30_000);
});

describe("interpreter folder", () => {
	// Pentest of 2026-12-21, finding 2: ~/bin/python3 used to open the whole home folder.
	it("opens an install, never the home folder or a folder right inside it", () => {
		const home = "/home/me";
		expect(
			interpreterRoot("/home/me/.nvm/versions/node/v24/bin/node", home),
		).toBe("/home/me/.nvm/versions/node/v24");
		expect(interpreterRoot("/opt/python/3.12/bin/python3", home)).toBe(
			"/opt/python/3.12",
		);
		expect(interpreterRoot("/home/me/bin/python3", home)).toBeUndefined();
		expect(
			interpreterRoot("/home/me/.local/bin/python3", home),
		).toBeUndefined();
		expect(interpreterRoot("/home/bin/python3", home)).toBeUndefined();
		expect(interpreterRoot("/bin/bash", home)).toBeUndefined();
	});

	it.skipIf(process.platform === "win32")(
		"is not given to bubblewrap or macOS when it would open the home folder",
		() => {
			const fromHome = { ...input, command: `${homedir()}/bin/python3` };
			const bwrap = isolate(fromHome, {
				platform: "linux",
				bwrap: "/usr/bin/bwrap",
			});
			expect(bwrap.args.join(" ")).not.toContain(`--ro-bind-try ${homedir()} `);
			const mac = isolate(fromHome, {
				platform: "darwin",
				sandboxExec: "/usr/bin/sandbox-exec",
			});
			const allowRead = mac.args[1]
				?.split("\n")
				.find((l) => l.startsWith("(allow file-read-data"));
			expect(allowRead).not.toContain(`(subpath ${JSON.stringify(homedir())})`);
		},
	);
});

describe("folders kept read-only and macOS launchd", () => {
	// Pentest findings 4, 8 and 10.
	const withReadOnly = { ...input, readOnly: ["/home/me/project/.git"] };
	it("keeps git, agent settings and team rules read-only", () => {
		expect(bwrapArgs(withReadOnly).join(" ")).toContain(
			"--bind /home/me/project /home/me/project --ro-bind-try /home/me/project/.git /home/me/project/.git",
		);
		expect(seatbeltProfile(withReadOnly, "/home/me")).toContain(
			'(deny file-write* (subpath "/home/me/project/.git"))',
		);
	});

	it("forbids nested user namespaces when bubblewrap can", () => {
		expect(bwrapArgs({ ...input, disableUserns: true })).toContain(
			"--disable-userns",
		);
		expect(bwrapArgs(input)).not.toContain("--disable-userns");
	});

	it("does not let macOS open apps, send Apple Events or read the clipboard", () => {
		const profile = seatbeltProfile(input, "/home/me");
		expect(profile).toContain('(deny process-exec (literal "/usr/bin/open")');
		expect(profile).toContain("com.apple.coreservices.appleevents");
		expect(profile).toContain("com.apple.pasteboard.1");
	});
});
