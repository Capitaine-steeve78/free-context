import { describe, expect, it } from "vitest";
import { FR } from "../src/dashboard/i18n/fr.js";
import { DASHBOARD_HTML } from "../src/dashboard/page.js";
import { CONFIG_FILES } from "../src/dashboard/server.js";

/** Every English text of the page that is shown translated. */
function englishTexts(): Set<string> {
	const texts = new Set<string>();
	// Fixed texts marked data-i18n.
	for (const [, , inner] of DASHBOARD_HTML.matchAll(
		/<(\w+)[^>]*\bdata-i18n\b[^>]*>([\s\S]*?)<\/\1>/g,
	))
		texts.add((inner as string).trim());
	// Texts passed to t("...") or t('...').
	const literal = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g;
	const read = (m: RegExpMatchArray) =>
		m[1] !== undefined ? (JSON.parse(`"${m[1]}"`) as string) : (m[2] as string);
	for (const m of DASHBOARD_HTML.matchAll(
		/\bt\(\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g,
	))
		texts.add(
			read([...(m[1] as string).matchAll(literal)][0] as RegExpMatchArray),
		);
	// The values of the tables of titles, labels and help (their keys are not shown).
	for (const name of [
		"CONFIGS",
		"LABELS",
		"HELP",
		"SERVER_TEXTS",
		"PRICE_COLUMNS",
	]) {
		const start = DASHBOARD_HTML.indexOf(`const ${name} = {`);
		const block = DASHBOARD_HTML.slice(
			start,
			DASHBOARD_HTML.indexOf("\n};", start),
		);
		for (const m of block.matchAll(literal))
			if (!block.slice((m.index ?? 0) + m[0].length).startsWith(":"))
				texts.add(read(m));
	}
	// The names of the settings sub-tabs: the keys of their table.
	const start = DASHBOARD_HTML.indexOf("const SETTING_GROUPS = {");
	const groups = DASHBOARD_HTML.slice(
		start,
		DASHBOARD_HTML.indexOf("\n};", start),
	);
	for (const m of groups.matchAll(/^\t"([^"]+)":/gm)) texts.add(m[1] as string);
	// What the server says about when a setting applies.
	for (const config of Object.values(CONFIG_FILES))
		texts.add(config.appliesWhen);
	return texts;
}

describe("dashboard translation", () => {
	const texts = englishTexts();

	it("has a French text for every English text of the page", () => {
		expect([...texts].filter((text) => !(text in FR))).toEqual([]);
	});

	it("has no French text left for an English text that is gone", () => {
		expect(Object.keys(FR).filter((text) => !texts.has(text))).toEqual([]);
	});

	it("keeps the {placeholders} of each text", () => {
		const names = (text: string) =>
			[...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
		for (const [english, french] of Object.entries(FR))
			expect(names(french), english).toEqual(names(english));
	});
});
