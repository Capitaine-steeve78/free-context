// Updates replace the program, not the agent's settings. The first MCP server a new version starts
// brings the hooks of `install` up to date: with old ones, some tools would escape them.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ownCommand } from "../assets.js";
import { errorMessage } from "../core/errors.js";
import { VERSION } from "../version.js";
import { adapters } from "./index.js";

export function refreshAgents(dataDir: string): void {
	// Once per version: a hook the person then takes out stays out.
	const file = join(dataDir, "hooks-version");
	try {
		if (existsSync(file) && readFileSync(file, "utf8") === VERSION) return;
		for (const { info, refresh } of adapters)
			if (refresh?.(ownCommand()))
				console.error(
					`Free-Context: the hooks of ${info.name} now follow version ${VERSION}. Restart it to use them.`,
				);
		writeFileSync(file, VERSION);
	} catch (error) {
		// Settings being written by another program, or not valid: tried again at the next start.
		console.error(`Free-Context: hooks not checked: ${errorMessage(error)}`);
	}
}
