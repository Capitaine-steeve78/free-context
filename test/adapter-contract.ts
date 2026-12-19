// Shared test suite: each agent adapter must pass it with its fixtures file.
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
	/** output: expected JSON on the hook output, or null if nothing must be written. */
	decisions: { event: Event; decision: Decision; output: unknown }[];
}

export function runAdapterContract(adapter: AgentAdapter): void {
	const path = join(import.meta.dirname, "fixtures", `${adapter.info.id}.json`);
	const fixtures: Fixtures = JSON.parse(readFileSync(path, "utf8"));

	describe(`adapter contract for ${adapter.info.id}`, () => {
		it("implements the current version of the interface", () => {
			expect(adapter.info.apiVersion).toBe(ADAPTER_API_VERSION);
		});

		it.each(fixtures.events)(
			"parses the raw input $raw.hook_event_name",
			({ raw, event }) => {
				expect(adapter.parseEvent(raw)).toEqual(event);
			},
		);

		it.each(fixtures.invalid)("rejects an invalid input (%j)", (raw) => {
			expect(() => adapter.parseEvent(raw)).toThrow();
		});

		it.each(fixtures.decisions)(
			"renders the decision $decision.type for $event.type",
			({ event, decision, output }) => {
				const rendered = adapter.renderDecision(event, decision);
				expect(rendered === undefined ? null : JSON.parse(rendered)).toEqual(
					output,
				);
			},
		);
	});
}
