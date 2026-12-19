#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { Stats } from "./core/stats.js";
import { createServer } from "./server.js";

const [command = "serve"] = process.argv.slice(2);

switch (command) {
	case "serve": {
		const deps = { stats: new Stats() };
		serveStdio(() => createServer(deps));
		break;
	}
	default:
		console.error(
			`Commande inconnue : ${command}\nUsage : free-context [serve]`,
		);
		process.exit(2);
}
