import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { FR } from "../src/dashboard/i18n/fr.js";
import { DASHBOARD_HTML } from "../src/dashboard/page.js";
import { CONFIG_FILES } from "../src/dashboard/settings.js";

const screenDir = join(import.meta.dirname, "..", "src", "config-screen");
/** The code of `free-context config`, which shows the same texts and a few of its own. */
const SCREEN_CODE = readdirSync(screenDir)
	.map((file) => readFileSync(join(screenDir, file), "utf8"))
	.join("\n");

/** Every English text of the page and of the terminal screen that is shown translated. */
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
	for (const m of (DASHBOARD_HTML + SCREEN_CODE).matchAll(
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
		"PARTS",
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

describe("dashboard settings", () => {
	it("shows every settings file under one of the sub-tabs", () => {
		const start = DASHBOARD_HTML.indexOf("const SETTING_GROUPS = {");
		const groups = DASHBOARD_HTML.slice(
			start,
			DASHBOARD_HTML.indexOf("\n};", start),
		);
		for (const name of Object.keys(CONFIG_FILES))
			expect(groups).toContain(`"${name}"`);
	});
});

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

	it("says vous, never tu", () => {
		const tu =
			/(?<!\p{L})(tu|te|toi|ton|ta|tes|tiens?|tiennes?|t['’]\p{L}+)(?!\p{L})/iu;
		expect(Object.values(FR).filter((french) => tu.test(french))).toEqual([]);
	});
});

/** Runs the page's own code from `start` to `end`, and returns what `result` gives. */
function runPageCode(start: string, end: string, result: string): unknown {
	const from = DASHBOARD_HTML.indexOf(start);
	const code = DASHBOARD_HTML.slice(from, DASHBOARD_HTML.indexOf(end, from));
	const t = DASHBOARD_HTML.match(/^const t = [\s\S]*?;$/m)?.[0];
	return runInNewContext(`${t}\n${code}\n${result}`, {
		STRINGS: { fr: FR },
		language: "fr",
	});
}

describe("dashboard page code", () => {
	it("translates the server's update messages, with their values", () => {
		const serverText = runPageCode(
			"const SERVER_TEXTS",
			"\nconst kb",
			"serverText",
		) as (message: string) => string;
		// The messages of src/update.ts.
		for (const message of [
			"Free-Context 0.6.0 is up to date (stable channel).",
			"Free-Context v0.6.1 is available (you have 0.6.0): run free-context update.",
			"Free-Context updated from 0.6.0 to v0.6.1: restart your agent (and the dashboard) to use it.",
			"No binary is published for this system.",
			"v0.6.1 has no checksum for this system yet: try again later.",
		]) {
			const french = serverText(message);
			expect(french).not.toBe(message);
			expect(french).not.toMatch(/[{}]/);
			for (const [version] of message.matchAll(/v?\d+\.\d+\.\d+/g))
				expect(french).toContain(version);
		}
		expect(serverText("Something else.")).toBe("Something else.");
	});

	it("groups the models by provider", () => {
		const providerOf = runPageCode(
			"const providerOf",
			"\nconst sameJson",
			"providerOf",
		) as (model: string) => string;
		expect(
			["claude-x", "gpt-5", "o1", "o3-mini", "chatgpt-4o", "olmo", "mine"].map(
				providerOf,
			),
		).toEqual([
			"Anthropic",
			"OpenAI",
			"OpenAI",
			"OpenAI",
			"OpenAI",
			"Autres",
			"Autres",
		]);
	});
});
