// Runs one agent hook from its raw JSON input to the text the agent expects on stdout.
// Used by `free-context hook` on the developer's machine, and by the shared server for thin clients.
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { getAdapter } from "./adapters/index.js";
import { DEFAULT_HOOK_OPTIONS, handleEvent } from "./core/hooks.js";
import { Memory } from "./core/memory.js";
import {
	buildProtectConfig,
	loadProtectFile,
	type ProtectFile,
} from "./core/protect.js";
import { SessionLog } from "./core/session.js";

export interface HookSources {
	/** Data folder: personal Protect rules, audit log and session journal. */
	dataDir: string;
	/** Default: personal and team notes of the project the agent works in. */
	memory?: (projectDir: string) => Memory;
	/** Team rules. Default: read from the project's .free-context/protect.json. */
	teamProtect?: ProtectFile | undefined;
	fileSize?: (path: string, cwd: string) => number | undefined;
}

export function processHook(
	agentId: string,
	input: unknown,
	sources: HookSources,
): string | undefined {
	const { dataDir } = sources;
	const adapter = getAdapter(agentId);
	const event = adapter.parseEvent(input);
	const teamProtect =
		"teamProtect" in sources
			? sources.teamProtect
			: loadProtectFile(join(event.cwd, ".free-context", "protect.json"));
	const log = new SessionLog(join(dataDir, "sessions.sqlite"));
	try {
		const decision = handleEvent(event, log, {
			...DEFAULT_HOOK_OPTIONS,
			memory: (sources.memory ?? ((dir) => new Memory(dataDir, dir)))(
				event.cwd,
			),
			// Team rules: versioned in the project. Personal rules: in the data directory.
			protect: buildProtectConfig(
				teamProtect,
				loadProtectFile(join(dataDir, "protect.json")),
			),
			...(sources.fileSize ? { fileSize: sources.fileSize } : {}),
			onAudit: (entry) =>
				appendFileSync(
					join(dataDir, "protect-audit.jsonl"),
					`${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`,
				),
		});
		return adapter.renderDecision(event, decision);
	} finally {
		log.close();
	}
}
