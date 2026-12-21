import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	isolate,
	readSandboxSettings,
	sandboxFileSchema,
} from "../src/core/isolation.js";
import { execute, isolationTools } from "../src/core/sandbox.js";

const closed = sandboxFileSchema.parse({});
const open = sandboxFileSchema.parse({ network: true });
const input = {
	command: "/usr/bin/python3",
	args: ["script.py"],
	isNode: false,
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
		expect(result.args.slice(-3)).toEqual([
			"--",
			"/usr/bin/python3",
			"script.py",
		]);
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
		});
		writeFileSync(join(dir, "sandbox.json"), "{ broken");
		expect(readSandboxSettings(dir).network).toBe(false);
		writeFileSync(join(dir, "sandbox.json"), '{"network": true}');
		expect(readSandboxSettings(dir).network).toBe(true);
	});
});

// On a real machine: what the code can and cannot reach.
const tools = isolationTools();
const jsIsolated = tools.bwrap !== undefined || (tools.nodeMajor ?? 0) >= 25;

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
	});

	it.skipIf(tools.bwrap === undefined)(
		"isolates shell scripts too with bubblewrap",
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
