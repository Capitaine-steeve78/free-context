import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CodeGraph } from "../src/code/graph.js";
import { Memory } from "../src/core/memory.js";
import { loadProtectFile } from "../src/core/protect.js";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { readOverview } from "../src/dashboard/data.js";
import { createDashboard, WRITE_KEY_HEADER } from "../src/dashboard/server.js";
import { ActivityLog } from "../src/gateway/activity.js";
import { UserStore } from "../src/gateway/team.js";
import { VERSION } from "../src/version.js";

const dataDir = mkdtempSync(join(tmpdir(), "free-context-dashboard-"));
const stats = new Stats(join(dataDir, "stats.sqlite"));
stats.record("ctx_execute", 10_000, 500);
stats.record("ctx_crawl", 5_000_000, 700); // Claude Code shortens it itself: nothing saved
new Store(join(dataDir, "index.sqlite")).index(
	"build.log",
	"# Build\\nall good",
);

const servers: Server[] = [];
async function start(token?: string): Promise<string> {
	const server = createDashboard({ dataDir, ...(token ? { token } : {}) });
	servers.push(server);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
afterAll(() => {
	for (const server of servers) server.close();
});

describe("Insight dashboard", () => {
	it("serves the page", async () => {
		const response = await fetch(await start());
		const page = await response.text();
		expect(page).toContain("Free-Context Insight");
		// The script is written inside a template string: an escape slip breaks the whole page.
		const from = page.indexOf("<script>") + "<script>".length;
		const script = page.slice(from, page.lastIndexOf("</script>"));
		expect(() => new Function(script)).not.toThrow();
	});

	it("says what is installed, for the About panel", async () => {
		const about = await (await fetch(`${await start()}/api/version`)).json();
		expect(about).toMatchObject({
			version: VERSION,
			standalone: false,
			channel: "stable",
			auto: true,
			dataDir,
			node: process.versions.node,
		});
		expect(existsSync(join(about.program, "package.json"))).toBe(true);
		expect(about.system).toContain(process.arch);
	});

	it("returns the overview from the local databases", async () => {
		const overview = await (
			await fetch(`${await start()}/api/overview`)
		).json();
		expect(overview.savingsByTool[1]).toMatchObject({
			tool: "ctx_crawl",
			rawBytes: 700,
			returnedBytes: 700,
		});
		expect(overview.savingsByTool[0]).toMatchObject({
			tool: "ctx_execute",
			rawBytes: 10_000,
			returnedBytes: 500,
		});
		expect(overview.indexedSources[0]).toMatchObject({
			label: "build.log",
			chunks: 1,
		});
		expect(overview.gatewayByDay).toEqual([]); // gateway never used: empty, not an error
	});

	it("lists indexed projects and finds their symbols", async () => {
		const project = mkdtempSync(join(tmpdir(), "fc-dashboard-code-"));
		writeFileSync(join(project, "a.py"), "def protect_refusal():\n    pass\n");
		await new CodeGraph(join(dataDir, "index.sqlite")).index(project);
		const base = await start();
		const projects = await (await fetch(`${base}/api/code`)).json();
		expect(projects[0]).toMatchObject({ root: project, files: 1, symbols: 1 });
		const found = await (
			await fetch(
				`${base}/api/code/search?root=${encodeURIComponent(project)}&q=protect%20refusal`,
			)
		).json();
		expect(found[0]).toMatchObject({
			name: "protect_refusal",
			path: "a.py",
			start_line: 1,
		});
	});

	it("imports a thread's journal, and refuses another file", async () => {
		const base = await start();
		const page = await (await fetch(base)).text();
		const key = /name="write-key" content="([^"]+)"/.exec(page)?.[1] ?? "";
		const send = (text: string) =>
			fetch(`${base}/api/journal`, {
				method: "POST",
				headers: {
					"content-type": "application/json",
					[WRITE_KEY_HEADER]: key,
				},
				body: JSON.stringify({ thread: "Fix it", text }),
			});
		expect((await send("hello")).status).toBe(400);
		const line =
			'{"at":"2026-01-01T10:00:00.000Z","rule":"x","level":"default","decision":"ask","audit":true,"action":{"kind":"shell"}}';
		expect((await send(line)).status).toBe(200);
		const { entries } = await (await fetch(`${base}/api/journal`)).json();
		expect(entries).toMatchObject([{ rule: "x", thread: "Fix it" }]);
		// Without the page's write key, another website cannot add anything.
		const foreign = await fetch(`${base}/api/journal`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{}",
		});
		expect(foreign.status).toBe(403);
	});

	it("creates, switches off and deletes team skills", async () => {
		const base = await start();
		const page = await (await fetch(base)).text();
		const key = /name="write-key" content="([^"]+)"/.exec(page)?.[1] ?? "";
		const write = (path: string, method: string, body?: unknown) =>
			fetch(`${base}${path}`, {
				method,
				headers: {
					[WRITE_KEY_HEADER]: key,
					"content-type": "application/json",
				},
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
			});
		const content =
			"---\nname: review\ndescription: How we review code.\n---\nRead the diff.\n";
		expect((await write("/api/skills/review", "PUT", { content })).status).toBe(
			200,
		);
		const bad = await write("/api/skills/review", "PUT", {
			content: "no front matter",
		});
		expect(bad.status).toBe(400);
		expect((await bad.json()).error).toContain('name is "review"');

		expect(
			(await write("/api/skills/review", "PUT", { enabled: false })).status,
		).toBe(200);
		expect(await (await fetch(`${base}/api/skills`)).json()).toEqual([
			{ name: "review", description: "How we review code.", enabled: false },
		]);
		expect(
			(await (await fetch(`${base}/api/skills/review`)).json()).content,
		).toBe(content);

		// Files beside SKILL.md.
		const file = "/api/skills/review/files/references%2Fstyle.md";
		expect((await write(file, "PUT", { content: "# Style" })).status).toBe(200);
		expect(
			(await (await fetch(`${base}/api/skills/review`)).json()).files,
		).toEqual([{ path: "references/style.md", bytes: 7 }]);
		expect((await (await fetch(`${base}${file}`)).json()).content).toBe(
			"# Style",
		);
		const outside = await write("/api/skills/review/files/..%2Fx.md", "PUT", {
			content: "x",
		});
		expect(outside.status).toBe(400);
		expect((await write(file, "DELETE")).status).toBe(200);
		expect((await fetch(`${base}${file}`)).status).toBe(404);
		// The whole skill at once: only replaces another one when asked to.
		const whole = { content, files: [{ path: "a.md", content: "a" }] };
		expect((await write("/api/skills/review", "PUT", whole)).status).toBe(409);
		const replaced = { ...whole, replace: true };
		expect((await write("/api/skills/review", "PUT", replaced)).status).toBe(
			200,
		);
		expect(
			(await (await fetch(`${base}/api/skills/review`)).json()).files,
		).toEqual([{ path: "a.md", bytes: 1 }]);
		expect((await write("/api/skills/review", "DELETE")).status).toBe(200);
		expect((await fetch(`${base}/api/skills/review`)).status).toBe(404);
	});

	it("requires the token when one is set, never in the address", async () => {
		const base = await start("s3cret");
		expect((await fetch(`${base}/api/overview`)).status).toBe(401);
		expect((await fetch(`${base}/api/overview?token=s3cret`)).status).toBe(401);
		expect(
			(
				await fetch(`${base}/api/overview`, {
					headers: { authorization: "Bearer s3cret" },
				})
			).status,
		).toBe(200);
	});
});

describe("dashboard management", () => {
	/** Reads the write key from the served page, as the browser does. */
	async function session(token?: string) {
		const base = await start(token);
		const suffix = token ? `?token=${token}` : "";
		const page = await (await fetch(`${base}/${suffix}`)).text();
		const writeKey = /name="write-key" content="([^"]+)"/.exec(page)?.[1] ?? "";
		const send = (
			method: string,
			path: string,
			body?: unknown,
			key = writeKey,
		) =>
			fetch(
				`${base}${path}${path.includes("?") ? suffix.replace("?", "&") : suffix}`,
				{
					method,
					headers: {
						[WRITE_KEY_HEADER]: key,
						...(body === undefined
							? {}
							: { "content-type": "application/json" }),
					},
					...(body === undefined ? {} : { body: JSON.stringify(body) }),
				},
			);
		return { base, send };
	}

	it("refuses any change without the page's write key", async () => {
		const { send } = await session();
		const response = await send(
			"PUT",
			"/api/config/gateway",
			{ auth: "off" },
			"wrong",
		);
		expect(response.status).toBe(403);
		expect(existsSync(join(dataDir, "gateway.json"))).toBe(false);
	});

	it("refuses a Host that is not this machine (DNS rebinding)", async () => {
		const { base } = await session();
		const response = await new Promise<number>((resolve) => {
			const req = request(`${base}/api/overview`, {
				headers: { host: "evil.example:8788" },
			});
			req.on("response", (r) => resolve(r.statusCode ?? 0)).end();
		});
		expect(response).toBe(403);
	});

	it("shows the shipped prices and saves only the ones changed", async () => {
		const { send } = await session();
		const shipped = JSON.parse(readFileSync("assets/prices.json", "utf8"));
		const shown = async () =>
			JSON.parse(
				(await (await send("GET", "/api/config/prices")).json()).content,
			);
		expect(await shown()).toEqual(shipped);
		// One price changed, one model added, the rest sent back as shown.
		const [first] = Object.keys(shipped) as [string];
		const edited = {
			...shipped,
			[first]: { ...shipped[first], input: 99 },
			"my-model": { input: 1, output: 2 },
		};
		expect((await send("PUT", "/api/config/prices", edited)).status).toBe(200);
		const saved = JSON.parse(
			readFileSync(join(dataDir, "prices.json"), "utf8"),
		);
		expect(Object.keys(saved).sort()).toEqual([first, "my-model"].sort());
		expect(await shown()).toEqual({ ...edited });
		// An empty table removes the changes, not the shipped prices.
		expect((await send("PUT", "/api/config/prices", {})).status).toBe(200);
		expect(await shown()).toEqual(shipped);
	});

	it("validates a settings file before saving it", async () => {
		const { send } = await session();
		const bad = await send("PUT", "/api/config/protect", {
			rules: [{ id: "x", action: "explode", message: "?" }],
		});
		expect(bad.status).toBe(400);
		expect(existsSync(join(dataDir, "protect.json"))).toBe(false);

		const rules = {
			mode: "audit",
			rules: [
				{
					id: "x",
					kind: "shell",
					command: "echo forbidden",
					action: "deny",
					message: "no",
				},
			],
		};
		expect((await send("PUT", "/api/config/protect", rules)).status).toBe(200);
		expect(loadProtectFile(join(dataDir, "protect.json"))).toEqual(rules);
		const read = await (await send("GET", "/api/config/protect")).json();
		expect(JSON.parse(read.content)).toEqual(rules);
		expect(read.defaultRules.length).toBeGreaterThan(0);
		// The page builds its form from this: the choices come from the same rules as the check.
		expect(read.schema.properties.mode.enum).toEqual(["enforce", "audit"]);
	});

	it("adds and removes gateway accounts, showing the token once", async () => {
		const { send } = await session();
		const created = await send("POST", "/api/team", { name: "alice" });
		expect(created.status).toBe(201);
		const { token } = await created.json();
		const users = new UserStore(join(dataDir, "gateway.sqlite"));
		expect(users.findByToken(token)?.name).toBe("alice");
		expect((await send("POST", "/api/team", { name: "alice" })).status).toBe(
			409,
		);
		expect((await send("POST", "/api/team", { name: "<b>" })).status).toBe(400);
		expect((await send("DELETE", "/api/team/alice")).status).toBe(200);
		expect(users.list()).toEqual([]);
		users.close();
	});

	it("deletes a personal note and an indexed source", async () => {
		const note = new Memory(dataDir, join(dataDir, "some-project")).save(
			"Build with npm run build",
			"personal",
		);
		const { send } = await session();
		const notes = await (await send("GET", "/api/memory")).json();
		expect(notes[0]).toMatchObject({
			id: note.id,
			project: join(dataDir, "some-project"),
		});
		expect((await send("DELETE", `/api/memory/${note.id}`)).status).toBe(200);
		expect(await (await send("GET", "/api/memory")).json()).toEqual([]);

		expect((await send("DELETE", "/api/sources?label=build.log")).status).toBe(
			200,
		);
		expect((await send("DELETE", "/api/sources?label=build.log")).status).toBe(
			404,
		);
	});

	it("still refuses changes without the write key when a token is set", async () => {
		const { base } = await session("s3cret");
		expect((await fetch(`${base}/api/team`, { method: "POST" })).status).toBe(
			403,
		);
	});
});

describe("dashboard data", () => {
	it("sums the gateway costs per model and per team member, for the charts", () => {
		const dir = mkdtempSync(join(tmpdir(), "fc-dash-costs-"));
		const log = new ActivityLog(join(dir, "gateway.sqlite"), {
			m1: { input: 1_000_000, output: 0 },
		});
		const request = (model: string, user: string | null) =>
			log.record({
				provider: "anthropic",
				model,
				status: 200,
				durationMs: 1,
				agent: null,
				user,
				usage: {
					model,
					inputTokens: 1,
					outputTokens: 0,
					cacheReadTokens: 0,
					cacheWriteTokens: 0,
				},
			});
		request("m1", "alice");
		request("m1", "alice");
		request("m2", null);
		const overview = readOverview(dir);
		expect(overview.costByModel).toEqual([
			{ model: "m1", requests: 2, costUsd: 2 },
			{ model: "m2", requests: 1, costUsd: null },
		]);
		expect(overview.costByMember).toEqual([
			{ user: "alice", requests: 2, costUsd: 2 },
			{ user: null, requests: 1, costUsd: null },
		]);
	});

	it("says which database it could not read instead of showing nothing", () => {
		const dir = mkdtempSync(join(tmpdir(), "fc-dash-broken-"));
		writeFileSync(join(dir, "stats.sqlite"), "this is not a database");
		const overview = readOverview(dir);
		expect(overview.savingsByTool).toEqual([]);
		expect(overview.errors).toHaveLength(2); // the two queries on stats.sqlite
		expect(overview.errors[0]).toMatch(/^stats\.sqlite: /);
		// An empty folder is just "no data yet".
		expect(
			readOverview(mkdtempSync(join(tmpdir(), "fc-dash-empty-"))).errors,
		).toEqual([]);
	});

	it("prices the tokens saved with the first model of prices.json", () => {
		const dir = mkdtempSync(join(tmpdir(), "fc-dash-prices-"));
		// No prices.json of the person's: the shipped prices, first model first.
		expect(readOverview(dir).priceReference?.model).toBe(
			Object.keys(JSON.parse(readFileSync("assets/prices.json", "utf8")))[0],
		);
		writeFileSync(
			join(dir, "prices.json"),
			JSON.stringify({
				"model-a": { input: 3, output: 15 },
				"model-b": { input: 1, output: 5 },
			}),
		);
		expect(readOverview(dir).priceReference).toEqual({
			model: "model-a",
			inputPerMillion: 3,
		});
	});
});
