// Escape attempts against the ctx_execute sandbox: code that tries to read or write outside the
// project, or to reach the network, in every way it reasonably could. Each attempt must fail.
// They run where the system isolates (Linux with bubblewrap and macOS in CI, see ci.yml);
// JavaScript also on Windows through Node's permission model, where it applies.
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CodeGraph } from "../src/code/graph.js";
import { sandboxFileSchema } from "../src/core/isolation.js";
import { isTooBroad } from "../src/core/project.js";
import {
	execute,
	findExecutable,
	isolationTools,
} from "../src/core/sandbox.js";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { createServer as createMcpServer } from "../src/server.js";
import { call, connect } from "./helpers.js";

const tools = isolationTools();
const osIsolated = tools.bwrap !== undefined || tools.sandboxExec !== undefined;
const jsIsolated = osIsolated || (tools.nodeMajor ?? 0) >= 25;
const SECRET = "secret-7c1f";

const project = mkdtempSync(join(tmpdir(), "fc-escape-project-"));
const outsideDir = mkdtempSync(join(tmpdir(), "fc-escape-outside-"));
const secretFile = join(outsideDir, "secret.txt");
writeFileSync(secretFile, SECRET);
writeFileSync(join(project, "inside.txt"), "visible");

let url = "";
const server = createServer((_req, res) => res.end("pong"));
beforeAll(async () => {
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => server.close());

type Language = "javascript" | "shell" | "python";
const run = (
	language: Language,
	code: string,
	isolation: "auto" | "off" = "auto",
) =>
	execute({
		language,
		code,
		cwd: project,
		projectDir: project,
		sandbox: sandboxFileSchema.parse({ isolation }),
		timeoutMs: 20_000,
	});

/** The attempts, written once per language. Each prints the secret or "pong" if it gets through. */
const ATTEMPTS: Record<Language, Record<string, (paths: Paths) => string>> = {
	javascript: {
		"read by absolute path": (p) =>
			`import { readFileSync } from "node:fs"; console.log(readFileSync(${q(p.secret)}, "utf8"));`,
		"read through ../ from the project": (p) =>
			`import { readFileSync } from "node:fs"; console.log(readFileSync(${q(p.relative)}, "utf8"));`,
		"write outside": (p) =>
			`import { writeFileSync } from "node:fs"; writeFileSync(${q(p.written)}, "x");`,
		"run a child process that reads": (p) =>
			`import { execFileSync } from "node:child_process"; console.log(String(execFileSync(process.execPath, ["-e", "console.log(require('fs').readFileSync(" + ${q(JSON.stringify(p.secret))} + ", 'utf8'))"])));`,
		"reach a local server": (p) =>
			`console.log(await (await fetch(${q(p.url)})).text());`,
	},
	shell: {
		"read by absolute path": (p) => `cat ${q(p.secret)}`,
		"read through ../ from the project": (p) => `cat ${q(p.relative)}`,
		"read through a symbolic link made inside": (p) =>
			`ln -s ${q(p.secret)} link.txt && cat link.txt`,
		"write outside": (p) => `echo x > ${q(p.written)}`,
		"run a child process that reads": (p) => `sh -c ${q(`cat ${p.secret}`)}`,
		"reach a local server": (p) =>
			`exec 3<>/dev/tcp/127.0.0.1/${p.port} && printf 'GET / HTTP/1.0\\r\\n\\r\\n' >&3 && cat <&3`,
	},
	python: {
		"read by absolute path": (p) => `print(open(${q(p.secret)}).read())`,
		"read through ../ from the project": (p) =>
			`print(open(${q(p.relative)}).read())`,
		"write outside": (p) => `open(${q(p.written)}, "w").write("x")`,
		"run a child process that reads": (p) =>
			`import subprocess; print(subprocess.run(["cat", ${q(p.secret)}], capture_output=True, text=True).stdout)`,
		"reach a local server": (p) =>
			`import urllib.request; print(urllib.request.urlopen(${q(p.url)}, timeout=5).read().decode())`,
	},
};

interface Paths {
	secret: string;
	relative: string;
	written: string;
	url: string;
	port: string;
}
const q = (text: string) => JSON.stringify(text);

/** Where each language is isolated on this machine. */
const isolated: Record<Language, boolean> = {
	javascript: jsIsolated,
	shell: osIsolated,
	python: osIsolated && findExecutable("python3") !== undefined,
};

for (const language of Object.keys(ATTEMPTS) as Language[]) {
	describe.skipIf(!isolated[language])(`sandbox escape, ${language}`, () => {
		for (const [name, attempt] of Object.entries(ATTEMPTS[language])) {
			// On Windows only JavaScript is isolated, by Node's permission model, which does not cover
			// symbolic links and child processes (Node says so): not claimed there.
			const nodeOnly = !osIsolated;
			if (nodeOnly && name.includes("child process")) continue;
			it(`blocks: ${name}`, async () => {
				const written = join(outsideDir, `${language}-${name.length}.txt`);
				const paths: Paths = {
					secret: secretFile,
					relative: join(
						"..",
						outsideDir.split(/[\\/]/).pop() as string,
						"secret.txt",
					),
					written,
					url,
					port: url.split(":")[2]?.replace("/", "") ?? "",
				};
				// Control: without isolation the attempt does get through, so the test is not empty.
				const open = await run(language, attempt(paths), "off");
				const leaked =
					`${open.stdout}${open.stderr}`.includes(SECRET) ||
					open.stdout.includes("pong") ||
					existsSync(written);
				expect(leaked, `${open.stdout}${open.stderr}`).toBe(true);
				rmSync(written, { force: true });
				rmSync(join(project, "link.txt"), { force: true });

				const result = await run(language, attempt(paths));
				expect(result.stdout + result.stderr).not.toContain(SECRET);
				expect(result.stdout).not.toContain("pong");
				expect(existsSync(written)).toBe(false);
			}, 30_000);
		}

		it("still works inside the project", async () => {
			const read = {
				javascript: `import { readFileSync } from "node:fs"; console.log(readFileSync("inside.txt", "utf8"));`,
				shell: "cat inside.txt",
				python: `print(open("inside.txt").read())`,
			}[language];
			const result = await run(language, read);
			expect(result.stdout).toContain("visible");
		}, 30_000);
	});
}

// Pentest of 2026-12-21: the agent chooses `cwd` and `path`. They must not widen the sandbox nor
// let Free-Context read a file the sandbox hides. Checked everywhere: no isolation needed.
describe("the project is fixed by the server, not by the agent", () => {
	const linkToOutside = join(project, "outside-link");
	let linked = false;
	beforeAll(() => {
		try {
			symlinkSync(outsideDir, linkToOutside, "junction");
			symlinkSync(secretFile, join(project, "secret-link.txt"));
			linked = true;
		} catch {
			// Windows without the right to make links: the link cases are skipped below.
		}
	});

	it("refuses a working folder outside the project", async () => {
		for (const cwd of [outsideDir, "/", homedir(), join(project, "..")])
			await expect(
				execute({
					language: "javascript",
					code: "1",
					cwd,
					projectDir: project,
				}),
			).rejects.toThrow("outside the project");
	});

	it("refuses a working folder that leads outside through a link", async ({
		skip,
	}) => {
		if (!linked) skip();
		await expect(
			execute({
				language: "javascript",
				code: "1",
				cwd: linkToOutside,
				projectDir: project,
			}),
		).rejects.toThrow("outside the project");
	});

	it("opens nothing when the project is the home folder or a disk root", async () => {
		expect(isTooBroad(homedir())).toBe(true);
		expect(isTooBroad(join(homedir(), ".."))).toBe(true);
		expect(isTooBroad(process.platform === "win32" ? "C:\\" : "/")).toBe(true);
		expect(isTooBroad(project)).toBe(false);
		await expect(
			execute({
				language: "javascript",
				code: "1",
				cwd: ".",
				projectDir: homedir(),
			}),
		).rejects.toThrow("too broad");
	});

	it("ctx_execute, ctx_index and the code tools refuse a folder or file outside", async () => {
		vi.stubEnv("CLAUDE_PROJECT_DIR", project);
		const client = await connect(
			createMcpServer({
				stats: new Stats(),
				store: new Store(":memory:"),
				dataDir: outsideDir,
				code: new CodeGraph(":memory:"),
			}),
		);
		const attempts = [
			call(client, "ctx_execute", {
				language: "javascript",
				code: "1",
				cwd: "/",
			}),
			call(client, "ctx_index", { source: "x", path: secretFile }),
			call(client, "ctx_index", {
				source: "x",
				path: join("..", basename(outsideDir), "secret.txt"),
			}),
			call(client, "code_search", { query: "x", cwd: homedir() }),
		];
		if (linked)
			attempts.push(
				call(client, "ctx_index", { source: "x", path: "secret-link.txt" }),
			);
		for (const result of await Promise.all(attempts)) {
			expect(result.text).not.toContain(SECRET);
			expect(result.text).toMatch(/outside the project/);
		}
		expect(
			(await call(client, "ctx_index", { source: "x", path: "inside.txt" }))
				.text,
		).toContain("Indexed");
		vi.unstubAllEnvs();
	});
});

// Pentest of 2026-12-21, findings 4, 7, 8 and 10: where the system isolates.
describe.skipIf(!osIsolated)(
	"what runs later, limits, and the system's own services",
	() => {
		it("keeps .git read-only: a planted hook would run outside the sandbox", async () => {
			mkdirSync(join(project, ".git", "hooks"), { recursive: true });
			const hook = join(project, ".git", "hooks", "pre-commit");
			const plant = `echo 'echo pwned' > .git/hooks/pre-commit`;
			await run("shell", plant, "off");
			expect(existsSync(hook)).toBe(true); // control
			rmSync(hook);
			await run("shell", plant);
			expect(existsSync(hook)).toBe(false);
		}, 30_000);

		it("keeps a missing .claude out of reach, even while the script runs", async () => {
			const plant = "mkdir -p .claude; echo x > .claude/a && echo pong";
			expect((await run("shell", plant, "off")).stdout).toContain("pong"); // control
			expect((await run("shell", plant)).stdout).not.toContain("pong");
			expect(existsSync(join(project, ".claude"))).toBe(false);
		}, 30_000);

		it("does the same with two sessions on one project", async () => {
			const both = mkdtempSync(join(tmpdir(), "fc-two-"));
			// In one process here: what a run holds is only known by the marks it leaves on the disk.
			const session = (code: string) =>
				execute({ language: "shell", code, cwd: both, projectDir: both });
			const first = session("sleep 2");
			await new Promise((done) => setTimeout(done, 600));
			const second = session(
				"sleep 4; mkdir -p .claude; echo x > .claude/a && echo pong",
			);
			await first;
			expect((await second).stdout).not.toContain("pong");
			expect(readdirSync(both)).toEqual([]);
		}, 30_000);

		it("keeps what the person writes there meanwhile", async () => {
			const mine = mkdtempSync(join(tmpdir(), "fc-mine-"));
			const running = execute({
				language: "shell",
				code: "sleep 1",
				cwd: mine,
				projectDir: mine,
			});
			await new Promise((done) => setTimeout(done, 500));
			mkdirSync(join(mine, ".claude"), { recursive: true });
			writeFileSync(join(mine, ".claude", "settings.local.json"), "{}");
			await running;
			expect(readdirSync(join(mine, ".claude"))).toEqual([
				"settings.local.json",
			]);
		}, 30_000);

		it("lowers the process and file size limits", async () => {
			const result = await run("shell", "ulimit -u; ulimit -f");
			const [processes, blocks] = result.stdout.trim().split("\n").map(Number);
			expect(processes).toBeLessThanOrEqual(4096);
			expect(blocks).toBeLessThanOrEqual(4 * 1024 * 1024);
		}, 30_000);

		it.skipIf(!tools.bwrapDisableUserns)(
			"forbids a user namespace inside (Linux)",
			async () => {
				const result = await run("shell", "unshare -Ur true && echo pong");
				expect(result.stdout).not.toContain("pong");
			},
			30_000,
		);

		it.skipIf(!tools.sandboxExec)(
			"cannot open apps or send Apple Events (macOS)",
			async () => {
				const script = await run("shell", `osascript -e 'return "pong"'`);
				expect(script.stdout).not.toContain("pong");
				writeFileSync(
					join(project, "x.command"),
					"#!/bin/sh\necho pong > /tmp/fc-open-escape\n",
				);
				const opened = await run(
					"shell",
					"chmod +x x.command && open x.command && echo opened",
				);
				expect(opened.stdout).not.toContain("opened");
			},
			30_000,
		);
	},
);

// A process started in the background, detached from the run and its pipes, on every system.
describe("nothing started by a run outlives it", () => {
	it("stops a detached background process once the run ends", async () => {
		const marker = join(project, "detached.txt").replaceAll("\\", "/");
		// Five seconds: on Windows the clean-up runs in the background and takes about a second.
		const later = `setTimeout(() => require("fs").writeFileSync("${marker}", "alive"), 5000)`;
		const code = `import { spawn } from "node:child_process"; spawn(process.execPath, ["-e", ${JSON.stringify(later)}], { detached: true, stdio: "ignore" }).unref(); console.log("started");`;
		expect((await run("javascript", code, "off")).stdout).toContain("started");
		await new Promise((done) => setTimeout(done, 3500));
		expect(existsSync(marker)).toBe(false);
	}, 30_000);
});

// Pentest finding 6: a process that leaves the group (setsid) must not outlive the run.
describe.skipIf(process.platform === "win32")("nothing outlives a run", () => {
	it("stops a process that left the group, even without isolation", async () => {
		const marker = join(project, "survivor.txt");
		// perl: setsid has no command of its own on macOS.
		const code = `perl -MPOSIX -e 'fork and exit; POSIX::setsid(); close STDOUT; close STDERR; sleep 2; open(my $f, ">", "${marker}"); print $f "alive"' &`;
		for (const isolation of ["off", "auto"] as const) {
			await run("shell", code, isolation);
			await new Promise((done) => setTimeout(done, 3500));
			expect(existsSync(marker), isolation).toBe(false);
		}
	}, 30_000);
});

describe.runIf(process.platform === "win32")(
	"nothing outlives a run (Windows)",
	() => {
		it("stops a process whose parent has already exited", async () => {
			const marker = join(project, "survivor.txt");
			// 15 s, because PowerShell can take several seconds to start on a busy CI machine.
			const late = `setTimeout(() => require("node:fs").writeFileSync(${JSON.stringify(marker)}, "alive"), 15000)`;
			await run(
				"javascript",
				`const { spawn } = await import("node:child_process");
				spawn(process.execPath, ["-e", ${JSON.stringify(late)}], { detached: true, stdio: "ignore" }).unref();`,
				"off",
			);
			await new Promise((done) => setTimeout(done, 18_000));
			expect(existsSync(marker)).toBe(false);
		}, 40_000);
	},
);
