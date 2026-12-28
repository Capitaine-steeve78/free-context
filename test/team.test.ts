import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { ActivityLog } from "../src/gateway/activity.js";
import {
	GatewayRefusal,
	type GatewayRequest,
} from "../src/gateway/pipeline.js";
import {
	authMiddleware,
	gatewayConfigSchema,
	quotaMiddleware,
	rateLimitMiddleware,
	TOKEN_HEADER,
	UserStore,
} from "../src/gateway/team.js";

const request = (headers: Record<string, string> = {}): GatewayRequest => ({
	provider: "anthropic",
	headers: { "x-api-key": "sk-provider-key", ...headers },
	body: {},
});

const refusalStatus = async (run: () => unknown) => {
	try {
		await run();
		return undefined;
	} catch (error) {
		return error instanceof GatewayRefusal ? error.status : "other error";
	}
};

describe("developer accounts", () => {
	it("identifies the developer and strips the gateway token before forwarding", async () => {
		const users = new UserStore(":memory:");
		const token = users.add("alice", "member");
		const result = await authMiddleware(users)(
			request({ [TOKEN_HEADER]: token }),
		);
		expect(result.user).toBe("alice");
		expect(result.headers[TOKEN_HEADER]).toBeUndefined();
		expect(result.headers["x-api-key"]).toBe("sk-provider-key"); // the provider key still goes through
	});

	it("refuses a missing or unknown token", async () => {
		const users = new UserStore(":memory:");
		users.add("alice", "member");
		expect(await refusalStatus(() => authMiddleware(users)(request()))).toBe(
			401,
		);
		expect(
			await refusalStatus(() =>
				authMiddleware(users)(request({ [TOKEN_HEADER]: "fc_wrong" })),
			),
		).toBe(401);
	});

	it("notes when each token was last used, in databases from before too", () => {
		const path = join(mkdtempSync(join(tmpdir(), "fc-team-")), "g.sqlite");
		const old = new DatabaseSync(path);
		old.exec(
			"CREATE TABLE gateway_users (name TEXT PRIMARY KEY, role TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL); INSERT INTO gateway_users VALUES ('zoe', 'member', 'h', 1)",
		);
		old.close();
		const users = new UserStore(path);
		const token = users.add("alice", "member");
		const before = Date.now();
		expect(users.findByToken("fc_wrong")).toBeUndefined();
		expect(users.findByToken(token)).toMatchObject({ name: "alice" });
		const [alice, zoe] = users.list();
		expect(alice?.lastUsedAt).toBeGreaterThanOrEqual(before);
		expect(zoe).toMatchObject({ name: "zoe", lastUsedAt: null });
		users.close();
	});

	it("refuses a name that is not a plain folder name", () => {
		const users = new UserStore(":memory:");
		for (const name of ["..", ".", "a/b", "a\\b", "nul", "x.", ""])
			expect(() => users.add(name, "member"), name).toThrow(/Invalid account/);
		expect(users.add("jean.dupont", "member")).toMatch(/^fc_/);
	});

	it("a removed developer can no longer get in", async () => {
		const users = new UserStore(":memory:");
		const token = users.add("bob", "admin");
		users.remove("bob");
		expect(
			await refusalStatus(() =>
				authMiddleware(users)(request({ [TOKEN_HEADER]: token })),
			),
		).toBe(401);
	});
});

describe("quotas", () => {
	const logRequests = (activity: ActivityLog, count: number) => {
		for (let i = 0; i < count; i++) {
			activity.record({
				provider: "anthropic",
				model: "m",
				status: 200,
				durationMs: 1,
				agent: null,
				usage: undefined,
			});
		}
	};

	it("soft mode warns but lets the request through", async () => {
		const activity = new ActivityLog(":memory:");
		logRequests(activity, 3);
		const warnings: string[] = [];
		const quota = quotaMiddleware(
			activity,
			{ monthlyRequests: 3, mode: "soft", overage: 0 },
			(m) => warnings.push(m),
		);
		await quota(request());
		expect(warnings).toHaveLength(1);
	});

	it("hard mode refuses beyond the limit plus the overage", async () => {
		const activity = new ActivityLog(":memory:");
		const quota = quotaMiddleware(
			activity,
			{ monthlyRequests: 2, mode: "hard", overage: 1 },
			() => {},
		);
		logRequests(activity, 2);
		expect(await refusalStatus(() => quota(request()))).toBeUndefined(); // within the overage
		logRequests(activity, 1);
		expect(await refusalStatus(() => quota(request()))).toBe(429);
	});
});

describe("rate limit", () => {
	it("allows a burst, refuses beyond it, then refills over time", async () => {
		let clock = 0;
		const limit = rateLimitMiddleware(2, () => clock);
		await limit(request());
		await limit(request());
		expect(await refusalStatus(() => limit(request()))).toBe(429);
		clock += 30_000; // half a minute: one request refilled
		expect(await refusalStatus(() => limit(request()))).toBeUndefined();
	});
});

describe("retention", () => {
	it("purges nothing recent", () => {
		const activity = new ActivityLog(":memory:");
		activity.record({
			provider: "anthropic",
			model: "m",
			status: 200,
			durationMs: 1,
			agent: null,
			usage: undefined,
		});
		expect(activity.purgeOlderThan(30)).toBe(0);
		expect(activity.purgeOlderThan(-1)).toBe(1); // "older than tomorrow": everything
	});
});

describe("configuration", () => {
	it("has safe defaults", () => {
		expect(gatewayConfigSchema.parse({})).toEqual({
			auth: "off",
			retentionDays: 30,
		});
	});
});
