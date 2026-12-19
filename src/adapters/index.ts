// The "adapters" layer: one module per agent. To add an agent, write its module
// (see claude-code.ts), add it to this list and give it a contract fixtures file.
import { claudeCode } from "./claude-code.js";
import { openclaw } from "./openclaw.js";
import type { AgentAdapter } from "./types.js";

export type { AgentAdapter, Capabilities, InstallOptions } from "./types.js";
export { ADAPTER_API_VERSION } from "./types.js";

export const adapters: readonly AgentAdapter[] = [claudeCode, openclaw];

export function getAdapter(id: string): AgentAdapter {
	const adapter = adapters.find((a) => a.info.id === id);
	if (!adapter) {
		const known = adapters.map((a) => a.info.id).join(", ");
		throw new Error(`Unknown agent: ${id}. Available agents: ${known}`);
	}
	return adapter;
}
