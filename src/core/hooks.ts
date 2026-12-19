import type { Decision, Event } from "./events.js";

/**
 * Point d'entrée du core pour les hooks d'agents.
 * Pour l'instant il laisse tout passer : les règles d'interception arrivent avec l'idée 8,
 * et le Session Guide avec l'idée 7.
 */
export function handleEvent(_event: Event): Decision {
	return { type: "allow" };
}
