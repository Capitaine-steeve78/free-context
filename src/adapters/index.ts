// Couche « adapters » : un module par agent. Pour ajouter un agent, écrire son module
// (voir claude-code.ts), l'ajouter à cette liste et lui donner un fichier de fixtures de contrat.
import { claudeCode } from "./claude-code.js";
import type { AgentAdapter } from "./types.js";

export type { AgentAdapter, Capabilities, InstallOptions } from "./types.js";
export { ADAPTER_API_VERSION } from "./types.js";

export const adapters: readonly AgentAdapter[] = [claudeCode];

export function getAdapter(id: string): AgentAdapter {
	const adapter = adapters.find((a) => a.info.id === id);
	if (!adapter) {
		const known = adapters.map((a) => a.info.id).join(", ");
		throw new Error(`Agent inconnu : ${id}. Agents disponibles : ${known}`);
	}
	return adapter;
}
