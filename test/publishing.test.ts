// The files that list Free-Context elsewhere must stay in step with the code.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { addHooks, hookCommand } from "../src/adapters/claude-code-install.js";
import { VERSION } from "../src/version.js";

const json = (file: string) =>
	JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
const plugin = json("integrations/claude-code/.claude-plugin/plugin.json");

test("the Claude Code plugin declares the same hooks as `install`", () => {
	expect(plugin.hooks).toEqual(addHooks({}, hookCommand("free-context")).hooks);
});

test("server.json and the plugin follow the project version", () => {
	const server = json("server.json");
	expect([server.version, plugin.version]).toEqual([VERSION, VERSION]);
	expect(server.description.length).toBeLessThanOrEqual(100);
});
