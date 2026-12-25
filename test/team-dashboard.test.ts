// The dashboard of a team: what each account sees and may change, checked by the server at
// every request. A member: their own activity and notes, the team's skills to read. An admin:
// everything. Refused by default: a route nobody listed is an admin's.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { Memory } from "../src/core/memory.js";
import { Skills } from "../src/core/skills.js";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { createDashboard, WRITE_KEY_HEADER } from "../src/dashboard/server.js";
import { CONFIG_FILES } from "../src/dashboard/settings.js";
import { ActivityLog } from "../src/gateway/activity.js";
import { UserStore } from "../src/gateway/team.js";
import { createSharedServer } from "../src/shared/http.js";

const dataDir = mkdtempSync(join(tmpdir(), "free-context-team-dash-"));
const users = new UserStore(join(dataDir, "gateway.sqlite"));
const alice = users.add("alice", "member");
const bobToken = users.add("bob", "member");
const root = users.add("root", "admin");

// Each member's part of the team's data.
const stats = new Stats(join(dataDir, "shared-stats.sqlite"));
stats.forUser("alice").record("ctx_execute", 10_000, 500);
stats.forUser("bob").record("ctx_search", 4_000, 100);
const store = new Store(join(dataDir, "shared-index.sqlite"));
store.index("alice.log", "# Alice\nher build", { owner: "alice" });
store.index("bob.log", "# Bob\nhis build", { owner: "bob" });
const gateway = new ActivityLog(join(dataDir, "gateway.sqlite"), {});
for (const user of ["alice", "bob", "bob"])
	gateway.record({
		provider: "anthropic",
		model: "m1",
		status: 200,
		durationMs: 1,
		agent: null,
		user,
		usage: {
			model: "m1",
			inputTokens: 1,
			outputTokens: 0,
			cacheReadTokens: 0,
			cacheWriteTokens: 0,
		},
	});
const notes = (name: string) =>
	new Memory(join(dataDir, "users", name), join(dataDir, "shared"));
const aliceNote = notes("alice").save("alice's own note", "personal");
const bobNote = notes("bob").save("bob's own note", "personal");
new Skills(dataDir).save(
	"review",
	"---\nname: review\ndescription: How we review code.\n---\nRead the diff.\n",
	true,
);

const servers: Server[] = [];
async function listen(server: Server): Promise<string> {
	servers.push(server);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const teamServer = await listen(
	createSharedServer(
		{ stats: new Stats(), store: new Store(":memory:"), dataDir },
		users,
		false,
	) as Server,
);
afterAll(() => {
	for (const server of servers) server.close();
});

/** The team server's API, as a light client's dashboard calls it. */
const asAccount = (
	token: string,
	method: string,
	path: string,
	body?: unknown,
) =>
	fetch(`${teamServer}${path}`, {
		method,
		headers: {
			authorization: `Bearer ${token}`,
			...(body === undefined ? {} : { "content-type": "application/json" }),
		},
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
	});

describe("team server API", () => {
	it("refuses a request without a known team token", async () => {
		expect((await asAccount("fc_wrong", "GET", "/api/overview")).status).toBe(
			401,
		);
	});

	it("shows a member their own data only", async () => {
		const me = await (await asAccount(alice, "GET", "/api/whoami")).json();
		expect(me).toMatchObject({
			place: "server",
			name: "alice",
			role: "member",
		});
		const overview = await (
			await asAccount(alice, "GET", "/api/overview")
		).json();
		expect(overview.savingsByTool).toEqual([
			{ tool: "ctx_execute", calls: 1, rawBytes: 10_000, returnedBytes: 500 },
		]);
		expect(
			overview.indexedSources.map((s: { label: string }) => s.label),
		).toEqual(["alice.log"]);
		expect(overview.costByMember).toEqual([
			{ user: "alice", requests: 1, costUsd: null },
		]);
		expect(overview.recentSessions).toEqual([]);
		expect(overview.dataDir).toBe("");
		const memory = await (await asAccount(alice, "GET", "/api/memory")).json();
		expect(memory.map((n: { text: string }) => n.text)).toEqual([
			"alice's own note",
		]);
		// Another member's note cannot be deleted through one's own account.
		expect(
			(await asAccount(alice, "DELETE", `/api/memory/${bobNote.id}`)).status,
		).toBe(404);
		expect(
			(await asAccount(alice, "DELETE", `/api/memory/${aliceNote.id}`)).status,
		).toBe(200);
		// The team's skills, to read.
		expect((await asAccount(alice, "GET", "/api/skills")).status).toBe(200);
		expect((await asAccount(alice, "GET", "/api/skills/review")).status).toBe(
			200,
		);
	});

	it("refuses a member every admin route, one by one, and changes nothing", async () => {
		const refused: [string, string, unknown?][] = [
			["GET", "/api/team"],
			["POST", "/api/team", { name: "mallory", admin: true }],
			["DELETE", "/api/team/bob"],
			["GET", "/api/versions"],
			["POST", "/api/versions", { version: "0.0.1" }],
			...Object.keys(CONFIG_FILES).flatMap(
				(name): [string, string, unknown?][] => [
					["GET", `/api/config/${name}`],
					["PUT", `/api/config/${name}`, {}],
				],
			),
			["GET", "/api/version"],
			["GET", "/api/update"],
			["POST", "/api/update", { checkOnly: false }],
			["GET", "/api/server/version"],
			["POST", "/api/server/update", { checkOnly: true }],
			["GET", "/api/code"],
			["GET", "/api/code/search?root=x&q=y"],
			["PUT", "/api/skills/review", { enabled: false }],
			["PUT", "/api/skills/evil", { content: "x" }],
			["DELETE", "/api/skills/review"],
			["PUT", "/api/skills/review/files/a.md", { content: "x" }],
			["DELETE", "/api/skills/review/files/a.md"],
			["GET", "/api/market"],
			["POST", "/api/market/look", {}],
			["POST", "/api/market/repos", { repo: "evil/skills" }],
			["PUT", "/api/market/repos", { repo: "evil/skills", auto: true }],
			["POST", "/api/market/repos/remove", { repo: "evil/skills" }],
			["GET", "/api/market/skills/evil/skills/x"],
			["POST", "/api/market/skills/evil/skills/x", { hash: "x" }],
			["POST", "/api/market/skip", { name: "review", hash: "x" }],
			["GET", "/api/market/versions/review"],
			["POST", "/api/market/versions/review", { hash: "x" }],
			["DELETE", "/api/sources?label=bob.log"],
			// Not listed anywhere: refused too.
			["GET", "/api/anything-new"],
			["POST", "/api/memory", { text: "x" }],
		];
		for (const [method, path, body] of refused) {
			const response = await asAccount(alice, method, path, body);
			expect({ method, path, status: response.status }).toEqual({
				method,
				path,
				status: 403,
			});
		}
		expect(users.list().map((u) => u.name)).toEqual(["alice", "bob", "root"]);
		expect(new Skills(dataDir).list()).toEqual([
			{ name: "review", description: "How we review code.", enabled: true },
		]);
		const overview = await (
			await asAccount(root, "GET", "/api/overview")
		).json();
		expect(overview.indexedSources).toHaveLength(2);
	});

	it("shows an admin the whole team, and lets them manage it", async () => {
		const overview = await (
			await asAccount(root, "GET", "/api/overview")
		).json();
		expect(overview.costByMember).toEqual([
			{ user: "bob", requests: 2, costUsd: null },
			{ user: "alice", requests: 1, costUsd: null },
		]);
		expect((await asAccount(root, "GET", "/api/team")).status).toBe(200);
		expect((await asAccount(root, "GET", "/api/config/gateway")).status).toBe(
			200,
		);
		// An admin's notes are their own too.
		expect(await (await asAccount(root, "GET", "/api/memory")).json()).toEqual(
			[],
		);
	});

	it("lets an admin follow repositories of skills, and verify one by typing its name", async () => {
		writeFileSync(join(dataDir, "skill-repos.txt"), "github:me/tools 7\n");
		const change = async (body: unknown) =>
			(await asAccount(root, "PUT", "/api/market/repos", body)).status;
		const verified = async () => {
			const repos = await (await asAccount(root, "GET", "/api/market")).json();
			return repos.find((r: { repo: string }) => r.repo === "me/tools")
				.verified;
		};
		const repo = "me/tools";
		expect(await change({ repo, verified: true })).toBe(400);
		expect(await change({ repo, verified: true, confirm: "x" })).toBe(400);
		expect(await verified()).toBe(null);
		expect(await change({ repo, verified: true, confirm: repo })).toBe(200);
		expect(await verified()).toBe("user");
		expect(
			(await asAccount(root, "GET", "/api/market/skills/%/x/y")).status,
		).toBeLessThan(500);
	});

	it("lets an admin see the kept versions, with a warning before one with a known flaw", async () => {
		mkdirSync(join(dataDir, "versions"));
		writeFileSync(
			join(dataDir, "versions", "versions.json"),
			JSON.stringify({
				kept: [
					{ version: "0.0.3", sha256: "", replacedAt: 2 },
					{ version: "0.0.1", sha256: "", replacedAt: 1 },
				],
			}),
		);
		const last = { version: "0.0.3", publishedAt: "2020-01-01T00:00:00Z" };
		writeFileSync(
			join(dataDir, "update-state.json"),
			JSON.stringify({
				announced: { stable: last, prerelease: last, security: "0.0.2" },
			}),
		);
		expect(
			await (await asAccount(root, "GET", "/api/versions")).json(),
		).toEqual([
			{ version: "0.0.3", replacedAt: 2, flaw: false },
			{ version: "0.0.1", replacedAt: 1, flaw: true },
		]);
		const goBack = (body: object) =>
			asAccount(root, "POST", "/api/versions", body);
		expect((await goBack({ version: "0.0.1" })).status).toBe(409);
		// Accepted, but this test does not run the standalone binary: nothing to replace.
		const accepted = await goBack({ version: "0.0.1", acceptFlaw: true });
		expect(accepted.status).toBe(400);
		expect((await accepted.json()).error).toContain("Built from source");
	});

	it("reads the role again at each request", async () => {
		const carol = users.add("carol", "admin");
		expect((await asAccount(carol, "GET", "/api/team")).status).toBe(200);
		users.remove("carol");
		users.add("carol", "member");
		expect((await asAccount(carol, "GET", "/api/team")).status).toBe(401);
	});
});

/** A browser: keeps the cookie, sends the page's write key with changes (the page has it once signed in). */
async function browser(base: string) {
	let cookie = "";
	const page = await (await fetch(base)).text();
	let key = /name="write-key" content="([^"]*)"/.exec(page)?.[1] ?? "";
	const call = async (method: string, path: string, body?: unknown) => {
		const response = await fetch(`${base}${path}`, {
			method,
			redirect: "manual",
			headers: {
				[WRITE_KEY_HEADER]: key,
				cookie,
				...(body === undefined ? {} : { "content-type": "application/json" }),
			},
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
		const set = response.headers.get("set-cookie");
		if (set) {
			cookie = set.split(";")[0] ?? "";
			const signedIn = await (
				await fetch(base, { headers: { cookie } })
			).text();
			key = /name="write-key" content="([^"]*)"/.exec(signedIn)?.[1] ?? "";
		}
		return response;
	};
	return { call, page };
}

describe("team server dashboard", () => {
	it("serves the page, then everything else only after signing in", async () => {
		const base = await listen(createDashboard({ dataDir, users }) as Server);
		const { call, page } = await browser(base);
		expect(page).toContain("sign-in-form");
		expect((await call("GET", "/api/overview")).status).toBe(401);
		expect((await call("POST", "/api/sign-in", { token: alice })).status).toBe(
			200,
		);
		expect(await (await call("GET", "/api/whoami")).json()).toMatchObject({
			place: "server",
			name: "alice",
			role: "member",
			signedIn: true,
		});
		expect((await call("GET", "/api/overview")).status).toBe(200);
		expect((await call("GET", "/api/team")).status).toBe(403);
		await call("POST", "/api/sign-out");
		expect((await call("GET", "/api/overview")).status).toBe(401);
	});

	it("takes an old ?token= link once, then the token leaves the address", async () => {
		const base = await listen(createDashboard({ dataDir, users }) as Server);
		const response = await fetch(`${base}/?token=${root}`, {
			redirect: "manual",
		});
		expect(response.status).toBe(303);
		expect(response.headers.get("location")).toBe("/");
		const cookie = response.headers.get("set-cookie") ?? "";
		expect(cookie).toContain("HttpOnly");
		expect(cookie).toContain("SameSite=Strict");
		const team = await fetch(`${base}/api/team`, {
			headers: { cookie: cookie.split(";")[0] ?? "" },
		});
		expect(team.status).toBe(200);
	});

	it("has no journal, even for an admin: its rules file is the server's", async () => {
		const base = await listen(createDashboard({ dataDir, users }) as Server);
		for (const [token, status] of [
			[root, 404],
			[users.add("erin", "member"), 403],
		] as const) {
			const { call } = await browser(base);
			await call("POST", "/api/sign-in", { token });
			for (const path of ["/api/journal", "/api/server/journal"])
				for (const method of ["GET", "POST", "DELETE"])
					expect((await call(method, path)).status).toBe(status);
		}
		users.remove("erin");
	});

	it("ends a removed account's session at once", async () => {
		const base = await listen(createDashboard({ dataDir, users }) as Server);
		const { call } = await browser(base);
		const dave = users.add("dave", "member");
		await call("POST", "/api/sign-in", { token: dave });
		expect((await call("GET", "/api/overview")).status).toBe(200);
		users.remove("dave");
		expect((await call("GET", "/api/overview")).status).toBe(401);
	});

	it("limits wrong tokens: after 5, even the right hand-chosen one waits, but team tokens still open", async () => {
		const secret = "a-hand-chosen-secret-0123";
		const base = await listen(
			createDashboard({ dataDir, users, token: secret }) as Server,
		);
		const { call } = await browser(base);
		for (let i = 0; i < 5; i++)
			expect(
				(await call("POST", "/api/sign-in", { token: `fc_guess${i}` })).status,
			).toBe(401);
		const blocked = await call("POST", "/api/sign-in", { token: secret });
		expect(blocked.status).toBe(429);
		expect((await blocked.json()).error).toContain("15 minutes");
		// A team behind one proxy is not locked out: its long random tokens cannot be guessed.
		expect(
			(await call("POST", "/api/sign-in", { token: bobToken })).status,
		).toBe(200);
	});

	it("counts wrong Bearer tokens too", async () => {
		const secret = "another-hand-chosen-secret";
		const base = await listen(
			createDashboard({ dataDir, users, token: secret }) as Server,
		);
		const bearer = (token: string) =>
			fetch(`${base}/api/overview`, {
				headers: { authorization: `Bearer ${token}` },
			});
		for (let i = 0; i < 5; i++)
			expect((await bearer(`guess-${i}`)).status).toBe(401);
		expect((await bearer(`guess-6`)).status).toBe(429);
		expect((await bearer(secret)).status).toBe(429);
	});

	it("ends a session when its token is renewed (account removed, then made again)", async () => {
		const base = await listen(createDashboard({ dataDir, users }) as Server);
		const { call } = await browser(base);
		const ann = users.add("ann", "member");
		await call("POST", "/api/sign-in", { token: ann });
		expect((await call("GET", "/api/overview")).status).toBe(200);
		users.remove("ann");
		users.add("ann", "admin");
		expect((await call("GET", "/api/team")).status).toBe(401);
	});

	it("refuses a sign-in sent by another website", async () => {
		const base = await listen(createDashboard({ dataDir, users }) as Server);
		const response = await fetch(`${base}/api/sign-in`, {
			method: "POST",
			headers: {
				origin: "https://evil.example",
				"content-type": "application/json",
			},
			body: JSON.stringify({ token: bobToken }),
		});
		expect(response.status).toBe(403);
	});
});

describe("light client dashboard", () => {
	it("shows the team server's data, as the client's account may see it", async () => {
		const clientDir = mkdtempSync(join(tmpdir(), "free-context-client-dash-"));
		const once = "a-one-use-code-for-this-test";
		const base = await listen(
			createDashboard({
				dataDir: clientDir,
				remote: { server: teamServer, token: bobToken },
				once,
			}) as Server,
		);
		const { call, page } = await browser(base);
		// Another program of this machine: no write key, nothing relayed with the team token.
		expect(page).toContain('name="write-key" content=""');
		expect((await call("GET", "/api/overview")).status).toBe(401);
		expect((await call("POST", "/api/team", { name: "eve" })).status).toBe(403);
		// The link the command opens signs in, once.
		expect((await call("GET", `/?token=${once}`)).status).toBe(303);
		expect(
			(await fetch(`${base}/?token=${once}`, { redirect: "manual" })).status,
		).toBe(401);
		expect(await (await call("GET", "/api/whoami")).json()).toMatchObject({
			place: "client",
			server: teamServer,
			name: "bob",
			role: "member",
		});
		const overview = await (await call("GET", "/api/overview")).json();
		expect(overview.savingsByTool).toEqual([
			{ tool: "ctx_search", calls: 1, rawBytes: 4_000, returnedBytes: 100 },
		]);
		const refused = await call("POST", "/api/team", { name: "eve" });
		expect(refused.status).toBe(403);
		expect((await refused.json()).error).toContain("Only an admin");
		// This machine's own: its version, not the server's.
		expect((await call("GET", "/api/version")).status).toBe(200);
	});

	it("says so when the team server does not answer", async () => {
		const base = await listen(
			createDashboard({
				dataDir: mkdtempSync(join(tmpdir(), "free-context-client-dash-")),
				remote: { server: "http://127.0.0.1:9", token: bobToken },
			}) as Server,
		);
		const { call } = await browser(base);
		// The client's own team token signs in too (another browser).
		await call("POST", "/api/sign-in", { token: bobToken });
		const response = await call("GET", "/api/overview");
		expect(response.status).toBe(502);
		expect((await response.json()).error).toContain("does not answer");
	});
});
