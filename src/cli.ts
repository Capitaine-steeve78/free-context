#!/usr/bin/env node
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { getAdapter } from "./adapters/index.js";
import { loadConfig } from "./core/config.js";
import {
	DEFAULT_HOOK_OPTIONS,
	type HookOptions,
	handleEvent,
} from "./core/hooks.js";
import { Memory } from "./core/memory.js";
import { buildProtectConfig, loadProtectFile } from "./core/protect.js";
import { SessionLog } from "./core/session.js";
import { Stats } from "./core/stats.js";
import { Store } from "./core/store.js";
import { createDashboard, isLoopback } from "./dashboard/server.js";
import { formatChecks, runDoctor } from "./doctor.js";
import { embedderFromEnv } from "./embeddings/ollama.js";
import { ActivityLog, loadPrices } from "./gateway/activity.js";
import { createGateway } from "./gateway/server.js";
import {
	loadGatewayConfig,
	TOKEN_HEADER,
	teamMiddlewares,
	UserStore,
} from "./gateway/team.js";
import { providers } from "./providers/index.js";
import { createServer } from "./server.js";
import { createSharedServer, MCP_PATH } from "./shared/http.js";

const USAGE = `Usage :
  free-context [serve]                 runs the MCP server on stdin/stdout
  free-context serve --http [--host 127.0.0.1] [--port 8789]
                                       runs the shared team server (MCP over HTTP, team tokens)
  free-context hook --agent <id>       handles an agent hook (JSON on stdin)
  free-context doctor                  checks the installation
  free-context install [--agent <id>] [--scope user|project]
                                       plugs Free-Context into an agent (default: claude-code, user)
  free-context uninstall [--agent <id>] [--scope user|project]
                                       undoes the installation
  free-context gateway [--host 127.0.0.1] [--port 8787]
                                       runs the gateway (proxy between agents and model APIs)
  free-context dashboard [--host 127.0.0.1] [--port 8788] [--token <secret>]
                                       opens the local dashboard to see and manage Free-Context
  free-context team add <name> [--admin] | team list | team remove <name>
                                       manages the gateway's developer accounts`;

const { positionals, values } = parseArgs({
	allowPositionals: true,
	options: {
		agent: { type: "string" },
		scope: { type: "string", default: "user" },
		host: { type: "string", default: "127.0.0.1" },
		port: { type: "string" },
		token: { type: "string" },
		admin: { type: "boolean", default: false },
		http: { type: "boolean", default: false },
	},
});
const command = positionals[0] ?? "serve";

switch (command) {
	case "serve": {
		if (values.http) {
			runSharedServer(values.host, Number(values.port ?? 8789));
			break;
		}
		const { dataDir } = loadConfig();
		const deps = {
			stats: new Stats(join(dataDir, "stats.sqlite")),
			store: new Store(join(dataDir, "index.sqlite")),
			dataDir,
			// Claude Code starts MCP servers in the project folder.
			memory: new Memory(dataDir, process.cwd()),
			protect: buildProtectConfig(
				loadProtectFile(join(process.cwd(), ".free-context", "protect.json")),
				loadProtectFile(join(dataDir, "protect.json")),
			),
			embedder: embedderFromEnv(process.env, join(dataDir, "embeddings.json")),
		};
		serveStdio(() => createServer(deps));
		break;
	}
	case "doctor": {
		const checks = await runDoctor(loadConfig().dataDir);
		console.log(formatChecks(checks));
		process.exitCode = checks.some((c) => c.status === "fail") ? 1 : 0;
		break;
	}
	case "install":
	case "uninstall":
		await runInstall(command, values.agent ?? "claude-code", values.scope);
		break;
	case "hook":
		await runHook(values.agent);
		break;
	case "gateway":
		runGateway(values.host, Number(values.port ?? 8787));
		break;
	case "team":
		runTeam(positionals[1], positionals[2], values.admin);
		break;
	case "dashboard":
		runDashboard(
			values.host,
			Number(values.port ?? 8788),
			values.token ?? process.env.FREE_CONTEXT_DASHBOARD_TOKEN,
		);
		break;
	default:
		console.error(`Unknown command: ${command}\n${USAGE}`);
		process.exit(2);
}

/** Reads the agent's event from stdin, has the core process it, writes the response to stdout. */
async function runHook(agentId: string | undefined): Promise<void> {
	if (!agentId) {
		console.error(`Missing --agent.\n${USAGE}`);
		process.exit(2);
	}
	try {
		const adapter = getAdapter(agentId);
		const event = adapter.parseEvent(JSON.parse(await text(process.stdin)));
		const { dataDir } = loadConfig();
		const options: HookOptions = {
			...DEFAULT_HOOK_OPTIONS,
			memory: new Memory(dataDir, event.cwd),
			// Team rules: versioned in the project. Personal rules: in the data directory.
			protect: buildProtectConfig(
				loadProtectFile(join(event.cwd, ".free-context", "protect.json")),
				loadProtectFile(join(dataDir, "protect.json")),
			),
			onAudit: (entry) =>
				appendFileSync(
					join(dataDir, "protect-audit.jsonl"),
					`${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`,
				),
		};
		const log = new SessionLog(join(dataDir, "sessions.sqlite"));
		try {
			const output = adapter.renderDecision(
				event,
				handleEvent(event, log, options),
			);
			if (output !== undefined) process.stdout.write(output);
		} finally {
			log.close();
		}
	} catch (error) {
		// Exit code 1: non-blocking error for the agent. We never block its work because of a bug on our side.
		console.error(
			`free-context hook : ${error instanceof Error ? error.message : error}`,
		);
		process.exit(1);
	}
}

async function runInstall(
	command: "install" | "uninstall",
	agentId: string,
	scope: string,
): Promise<void> {
	if (scope !== "user" && scope !== "project") {
		console.error(`--scope must be user or project.\n${USAGE}`);
		process.exit(2);
	}
	const adapter = getAdapter(agentId);
	const action = adapter[command];
	if (!action) {
		console.error(
			`${adapter.info.name} does not support automatic installation yet.`,
		);
		process.exit(1);
	}
	const done = await action({
		scope,
		projectDir: process.cwd(),
		cliPath: fileURLToPath(import.meta.url),
	});
	for (const line of done) console.log(`✓ ${line}`);
}

function runGateway(host: string, port: number): void {
	const { dataDir } = loadConfig();
	const pricesFile = join(dataDir, "prices.json");
	const activity = new ActivityLog(
		join(dataDir, "gateway.sqlite"),
		loadPrices(pricesFile),
	);

	// Example: FREE_CONTEXT_OPENAI_UPSTREAM=http://localhost:11434 to go through Ollama.
	const upstreams: Record<string, string> = {};
	for (const provider of providers) {
		const custom =
			process.env[`FREE_CONTEXT_${provider.id.toUpperCase()}_UPSTREAM`];
		upstreams[provider.id] = custom ?? provider.defaultUpstream;
	}

	const config = loadGatewayConfig(join(dataDir, "gateway.json"));
	if (!isLoopback(host) && config.auth === "off") {
		console.error(
			'Refusing to open the gateway beyond this machine without auth: set "auth": "required" in gateway.json.',
		);
		process.exit(2);
	}
	const users = new UserStore(join(dataDir, "gateway.sqlite"));
	const middlewares = teamMiddlewares(config, users, activity);

	const purge = () => activity.purgeOlderThan(config.retentionDays);
	purge();
	setInterval(purge, 24 * 3_600_000).unref();

	createGateway({ activity, upstreams, middlewares }).listen(port, host, () => {
		const base = `http://${host}:${port}`;
		console.log(`Free-Context gateway listening on ${base}`);
		for (const provider of providers)
			console.log(
				`  ${provider.id.padEnd(10)} ${base}${provider.path} → ${upstreams[provider.id]}`,
			);
		console.log(`For Claude Code: ANTHROPIC_BASE_URL=${base}`);
		console.log(
			`Log: ${join(dataDir, "gateway.sqlite")} · Prices: ${pricesFile}`,
		);
	});
}

function runDashboard(
	host: string,
	port: number,
	token: string | undefined,
): void {
	if (!isLoopback(host) && !token) {
		console.error(
			"Refusing to expose the dashboard beyond this machine without a token: add --token <secret>.",
		);
		process.exit(2);
	}
	const { dataDir } = loadConfig();
	createDashboard({ dataDir, ...(token ? { token } : {}) }).listen(
		port,
		host,
		() => {
			const query = token ? "?token=<your token>" : "";
			console.log(`Free-Context Insight: http://${host}:${port}/${query}`);
		},
	);
}

function runTeam(
	action: string | undefined,
	name: string | undefined,
	admin: boolean,
): void {
	const users = new UserStore(join(loadConfig().dataDir, "gateway.sqlite"));
	try {
		if (action === "add" && name) {
			const token = users.add(name, admin ? "admin" : "member");
			console.log(
				`Developer "${name}" created (${admin ? "admin" : "member"}). Token, shown only once:\n\n  ${token}\n`,
			);
			console.log(
				`With Claude Code: ANTHROPIC_CUSTOM_HEADERS="${TOKEN_HEADER}: ${token}"`,
			);
		} else if (action === "remove" && name) {
			console.log(
				users.remove(name)
					? `Developer "${name}" removed.`
					: `No developer named "${name}".`,
			);
		} else if (action === "list") {
			const all = users.list();
			if (all.length === 0) console.log("No developer yet.");
			for (const user of all)
				console.log(
					`${user.name.padEnd(20)} ${user.role.padEnd(7)} since ${new Date(user.createdAt).toLocaleDateString()}`,
				);
		} else {
			console.error(
				`Usage: free-context team add <name> [--admin] | team list | team remove <name>`,
			);
			process.exitCode = 2;
		}
	} finally {
		users.close();
	}
}

/** Shared team server: index, search, web pages and team memory over HTTP, for team tokens only. */
function runSharedServer(host: string, port: number): void {
	const { dataDir } = loadConfig();
	const users = new UserStore(join(dataDir, "gateway.sqlite"));
	const server = createSharedServer(
		{
			stats: new Stats(join(dataDir, "shared-stats.sqlite")),
			// Separate from index.sqlite: a developer's local outputs never mix with the team's index.
			store: new Store(join(dataDir, "shared-index.sqlite")),
			dataDir,
			memory: new Memory(dataDir, join(dataDir, "shared")),
			embedder: embedderFromEnv(process.env, join(dataDir, "embeddings.json")),
			shared: true,
		},
		users,
	);
	server.listen(port, host, () => {
		console.error(
			`Free-Context shared server on http://${host}:${port}${MCP_PATH}`,
		);
		if (users.list().length === 0)
			console.error(
				"No team account yet: create one with `free-context team add <name>`.",
			);
	});
}
