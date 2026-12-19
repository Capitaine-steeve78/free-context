#!/usr/bin/env node
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { getAdapter } from "./adapters/index.js";
import { loadConfig } from "./core/config.js";
import { handleEvent } from "./core/hooks.js";
import { SessionLog } from "./core/session.js";
import { Stats } from "./core/stats.js";
import { Store } from "./core/store.js";
import { formatChecks, runDoctor } from "./doctor.js";
import { createServer } from "./server.js";

const USAGE = `Usage :
  free-context [serve]                 lance le serveur MCP sur stdin/stdout
  free-context hook --agent <id>       traite un hook d'agent (JSON sur stdin)
  free-context doctor                  vérifie l'installation
  free-context install [--agent <id>] [--scope user|project]
                                       branche Free-Context dans un agent (par défaut : claude-code, user)
  free-context uninstall [--agent <id>] [--scope user|project]
                                       défait l'installation`;

const { positionals, values } = parseArgs({
	allowPositionals: true,
	options: {
		agent: { type: "string" },
		scope: { type: "string", default: "user" },
	},
});
const command = positionals[0] ?? "serve";

switch (command) {
	case "serve": {
		const { dataDir } = loadConfig();
		const deps = {
			stats: new Stats(),
			store: new Store(join(dataDir, "index.sqlite")),
			dataDir,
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
		const log = new SessionLog(join(loadConfig().dataDir, "sessions.sqlite"));
		try {
			const output = adapter.renderDecision(event, handleEvent(event, log));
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
