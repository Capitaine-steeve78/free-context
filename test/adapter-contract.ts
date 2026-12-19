// Suite de tests commune : chaque adaptateur d'agent doit la passer avec son fichier de fixtures.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	ADAPTER_API_VERSION,
	type AgentAdapter,
} from "../src/adapters/index.js";
import type { Decision, Event } from "../src/core/events.js";

interface Fixtures {
	events: { raw: unknown; event: Event }[];
	invalid: unknown[];
	/** output: JSON attendu sur la sortie du hook, ou null si rien ne doit être écrit. */
	decisions: { event: Event; decision: Decision; output: unknown }[];
}

export function runAdapterContract(adapter: AgentAdapter): void {
	const path = join(import.meta.dirname, "fixtures", `${adapter.info.id}.json`);
	const fixtures: Fixtures = JSON.parse(readFileSync(path, "utf8"));

	describe(`contrat de l'adaptateur ${adapter.info.id}`, () => {
		it("implémente la version actuelle de l'interface", () => {
			expect(adapter.info.apiVersion).toBe(ADAPTER_API_VERSION);
		});

		it.each(fixtures.events)(
			"traduit l'entrée brute $raw.hook_event_name",
			({ raw, event }) => {
				expect(adapter.parseEvent(raw)).toEqual(event);
			},
		);

		it.each(fixtures.invalid)("refuse une entrée invalide (%j)", (raw) => {
			expect(() => adapter.parseEvent(raw)).toThrow();
		});

		it.each(fixtures.decisions)(
			"rend la décision $decision.type pour $event.type",
			({ event, decision, output }) => {
				const rendered = adapter.renderDecision(event, decision);
				expect(rendered === undefined ? null : JSON.parse(rendered)).toEqual(
					output,
				);
			},
		);
	});
}
