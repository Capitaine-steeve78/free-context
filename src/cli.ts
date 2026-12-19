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

const USAGE = `Usage :
  free-context [serve]                 lance le serveur MCP sur stdin/stdout
  free-context hook --agent <id>       traite un hook d'agent (JSON sur stdin)
  free-context doctor                  vérifie l'installation
  free-context install [--agent <id>] [--scope user|project]
                                       branche Free-Context dans un agent (par défaut : claude-code, user)
  free-context uninstall [--agent <id>] [--scope user|project]
                                       défait l'installation
  free-context gateway [--host 127.0.0.1] [--port 8787]
                                       lance le gateway (proxy entre agents et API de modèles)
  free-context dashboard [--host 127.0.0.1] [--port 8788] [--token <secret>]
                                       opens the local Insight dashboard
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
	},
});
const command = positionals[0] ?? "serve";

switch (command) {
	case "serve": {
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
		console.error(`Commande inconnue : ${command}\n${USAGE}`);
		process.exit(2);
}

/** Lit l'événement de l'agent sur stdin, le fait traiter par le core, écrit la réponse sur stdout. */
async function runHook(agentId: string | undefined): Promise<void> {
	if (!agentId) {
		console.error(`Il manque --agent.\n${USAGE}`);
		process.exit(2);
	}
	try {
		const adapter = getAdapter(agentId);
		const event = adapter.parseEvent(JSON.parse(await text(process.stdin)));
		const { dataDir } = loadConfig();
		const options: HookOptions = {
			...DEFAULT_HOOK_OPTIONS,
			memory: new Memory(dataDir, event.cwd),
			// Règles d'équipe : versionnées dans le projet. Règles personnelles : dans le dossier de données.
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
		// Code 1 : erreur non bloquante pour l'agent. On ne bloque jamais son travail à cause d'un bug chez nous.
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
		console.error(`--scope doit valoir user ou project.\n${USAGE}`);
		process.exit(2);
	}
	const adapter = getAdapter(agentId);
	const action = adapter[command];
	if (!action) {
		console.error(
			`${adapter.info.name} ne permet pas encore l'installation automatique.`,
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

	// Exemple : FREE_CONTEXT_OPENAI_UPSTREAM=http://localhost:11434 pour passer par Ollama.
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
		console.log(`Gateway Free-Context à l'écoute sur ${base}`);
		for (const provider of providers)
			console.log(
				`  ${provider.id.padEnd(10)} ${base}${provider.path} → ${upstreams[provider.id]}`,
			);
		console.log(`Pour Claude Code : ANTHROPIC_BASE_URL=${base}`);
		console.log(
			`Journal : ${join(dataDir, "gateway.sqlite")} · Prix : ${pricesFile}`,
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
