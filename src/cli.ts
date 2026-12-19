#!/usr/bin/env node
import { text } from "node:stream/consumers";
import { parseArgs } from "node:util";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { getAdapter } from "./adapters/index.js";
import { handleEvent } from "./core/hooks.js";
import { Stats } from "./core/stats.js";
import { createServer } from "./server.js";

const USAGE = `Usage :
  free-context [serve]                 lance le serveur MCP sur stdin/stdout
  free-context hook --agent <id>       traite un hook d'agent (JSON sur stdin)`;

const { positionals, values } = parseArgs({
	allowPositionals: true,
	options: { agent: { type: "string" } },
});
const command = positionals[0] ?? "serve";

switch (command) {
	case "serve": {
		const deps = { stats: new Stats() };
		serveStdio(() => createServer(deps));
		break;
	}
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
		const output = adapter.renderDecision(event, handleEvent(event));
		if (output !== undefined) process.stdout.write(output);
	} catch (error) {
		// Code 1 : erreur non bloquante pour l'agent. On ne bloque jamais son travail à cause d'un bug chez nous.
		console.error(
			`free-context hook : ${error instanceof Error ? error.message : error}`,
		);
		process.exit(1);
	}
}
