// The dashboard starts its new version by itself: real processes, with a script instead of the
// standalone binary. The "installed version" is the content of a file next to it.
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { afterEach, beforeAll, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "fc-restart-"));
const script = join(dir, "dashboard.mjs");
const installed = join(dir, "installed.txt");

beforeAll(async () => {
	const src = (name: string) =>
		JSON.stringify(join(import.meta.dirname, "..", "src", name));
	await build({
		stdin: {
			resolveDir: dir,
			contents: `
				import { readFileSync } from "node:fs";
				import { handedOver, restartOnNewVersion } from ${src("dashboard/restart.ts")};
				import { createDashboard } from ${src("dashboard/server.ts")};
				const [port, file] = process.argv.slice(2);
				const version = readFileSync(file, "utf8");
				const handed = await handedOver();
				if (version === "broken") process.exit(3);
				const sessions = handed ?? new Map();
				const server = createDashboard({ dataDir: ${JSON.stringify(dir)}, token: "a-long-enough-token", sessions });
				const listen = () => server.listen(Number(port), "127.0.0.1");
				server.once("listening", () => restartOnNewVersion({
					server, sessions, restarted: handed !== undefined, resume: listen, watchMs: 50,
					program: { file: process.execPath, args: process.argv.slice(1), watched: file,
						changed: () => readFileSync(file, "utf8") !== version },
				}));
				listen();
			`,
		},
		outfile: script,
		bundle: true,
		format: "esm",
		platform: "node",
		define: {
			"import.meta.url": JSON.stringify(
				pathToFileURL(join(import.meta.dirname, "..", "src", "assets.ts")).href,
			),
		},
		banner: {
			js: 'import { createRequire } from "node:module"; const require = createRequire(process.argv[1]);',
		},
		external: ["playwright-core"],
		logLevel: "error",
	});
});

const running: ChildProcess[] = [];
afterEach(() => {
	for (const child of running.splice(0)) child.kill();
});

const freePort = () =>
	new Promise<number>((resolve) => {
		const server = createServer().listen(0, "127.0.0.1", () => {
			const { port } = server.address() as { port: number };
			server.close(() => resolve(port));
		});
	});

/** Asks until `wanted` says yes; the dashboard may be restarting. */
async function until<T>(
	ask: () => Promise<T>,
	wanted: (answer: T) => boolean,
): Promise<T> {
	for (let i = 0; i < 200; i++) {
		const answer = await ask().catch(() => undefined);
		if (answer !== undefined && wanted(answer)) return answer;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	throw new Error("Waited too long.");
}

async function startSignedIn() {
	writeFileSync(installed, "1");
	const port = await freePort();
	const base = `http://127.0.0.1:${port}`;
	const child = spawn(process.execPath, [script, String(port), installed], {
		stdio: "ignore",
	});
	running.push(child);
	const signIn = await until(
		() =>
			fetch(`${base}/api/sign-in`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ token: "a-long-enough-token" }),
			}),
		(response) => response.ok,
	);
	const cookie = signIn.headers.get("set-cookie")?.split(";")[0] ?? "";
	expect(cookie).toContain("fc_session");
	const get = async (path: string) => {
		const response = await fetch(base + path, { headers: { cookie } });
		return { status: response.status, ...(await response.json()) };
	};
	return { child, base, get };
}

it("goes on with each new version, still signed in, until the first process stops", async () => {
	const { child, base, get } = await startSignedIn();
	let { run } = await get("/api/whoami");
	for (const version of ["2", "3"]) {
		writeFileSync(installed, version);
		const now = await until(
			() => get("/api/whoami"),
			(answer) => answer.run !== run,
		);
		expect(now.status).toBe(200);
		run = now.run;
	}
	child.kill();
	await until(
		() =>
			fetch(base).then(
				() => false,
				() => true,
			),
		(stopped) => stopped,
	);
});

it("goes on with the old version when the new one does not start, and tries the next", async () => {
	const { get } = await startSignedIn();
	const { run } = await get("/api/whoami");
	writeFileSync(installed, "broken");
	await until(
		() => get("/api/update"),
		(answer) => answer.restart === "failed",
	);
	expect(await get("/api/whoami")).toMatchObject({ status: 200, run });
	writeFileSync(installed, "2");
	await until(
		() => get("/api/whoami"),
		(answer) => answer.status === 200 && answer.run !== run,
	);
});
