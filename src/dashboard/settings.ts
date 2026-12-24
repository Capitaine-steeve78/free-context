// The settings files a person may edit, from the dashboard or `free-context config`: what each one
// may hold, how it is read, and the check it passes before it is saved.
import { existsSync, readFileSync, renameSync } from "node:fs";
import { arch, type as osType, version as osVersion, release } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { builtFrom, isStandalone, programPath } from "../assets.js";
import { writeJson } from "../core/config.js";
import { DEV_FILE, devFileSchema } from "../core/debug.js";
import { SANDBOX_FILE, sandboxFileSchema } from "../core/isolation.js";
import { DEFAULT_RULES, protectFileSchema } from "../core/protect.js";
import {
	modelCores,
	RESOURCES_FILE,
	resourcesFileSchema,
} from "../core/resources.js";
import { SESSION_FILE, sessionFileSchema } from "../core/session-settings.js";
import { embeddingsFileSchema } from "../embeddings/ollama.js";
import {
	changedPrices,
	loadPrices,
	type PriceTable,
	shippedPrices,
} from "../gateway/activity.js";
import { gatewayConfigSchema } from "../gateway/team.js";
import { REMOTE_FILE, remoteFileSchema } from "../shared/remote.js";
import {
	readUpdateSettings,
	UPDATE_FILE,
	updateFileSchema,
} from "../update.js";
import { VERSION } from "../version.js";
import { WEB_FILE, webFileSchema } from "../web/browser.js";

const price = z.number().nonnegative();
/** A model's prices, for every request and again for its long prompts. */
const priceFields = {
	input: price,
	output: price,
	cacheRead: price.optional(),
	cacheWrite: price.optional(),
	cacheWrite1h: price.optional(),
};

/** The settings files, each with the check it must pass before being saved. */
export const CONFIG_FILES = {
	protect: {
		file: "protect.json",
		schema: protectFileSchema,
		appliesWhen:
			"Hooks: at the next agent action. MCP server: at its next start.",
	},
	gateway: {
		file: "gateway.json",
		schema: gatewayConfigSchema,
		appliesWhen: "At the next gateway start.",
	},
	prices: {
		file: "prices.json",
		schema: z.record(
			z.string(),
			z.object({
				...priceFields,
				longPrompt: z
					.object({ over: z.number().int().positive(), ...priceFields })
					.optional(),
			}),
		),
		appliesWhen: "At the next gateway start.",
	},
	session: {
		file: SESSION_FILE,
		schema: sessionFileSchema,
		appliesWhen: "At your next message to the agent.",
	},
	sandbox: {
		file: SANDBOX_FILE,
		schema: sandboxFileSchema,
		appliesWhen: "At the next ctx_execute.",
	},
	remote: {
		file: REMOTE_FILE,
		schema: remoteFileSchema,
		appliesWhen: "At once, on the shared server.",
	},
	update: {
		file: UPDATE_FILE,
		schema: updateFileSchema,
		appliesWhen: "At the next look for updates (every five minutes).",
	},
	dev: {
		file: DEV_FILE,
		schema: devFileSchema,
		appliesWhen: "At once.",
	},
	web: {
		file: WEB_FILE,
		schema: webFileSchema,
		appliesWhen:
			"At once, on the shared team server (not on this machine's MCP server).",
	},
	embeddings: {
		file: "embeddings.json",
		schema: embeddingsFileSchema,
		appliesWhen:
			"At the next MCP server start. FREE_CONTEXT_* variables, if set, win.",
	},
	resources: {
		file: RESOURCES_FILE,
		schema: resourcesFileSchema,
		appliesWhen: "At the next MCP server start.",
	},
} as const;

/** The prices in use, as text; the person's file as it is when it cannot be read. */
function pricesText(file: string): string {
	try {
		return `${JSON.stringify(loadPrices(file), null, "\t")}\n`;
	} catch {
		return readFileSync(file, "utf8");
	}
}

export type ConfigName = keyof typeof CONFIG_FILES;

export const isConfigName = (name: string): name is ConfigName =>
	Object.hasOwn(CONFIG_FILES, name);

/** A settings file, with what a form needs to show it. */
export function readConfigFile(dataDir: string, name: ConfigName) {
	const { file, schema, appliesWhen } = CONFIG_FILES[name];
	const fullPath = join(dataDir, file);
	return {
		file: fullPath,
		// The raw text, so a broken file can still be seen and fixed. Prices: the shipped ones
		// with the person's on top.
		content:
			name === "prices"
				? pricesText(fullPath)
				: existsSync(fullPath)
					? readFileSync(fullPath, "utf8")
					: null,
		appliesWhen: appliesWhen as string,
		// What the form is built from: field types, choices, limits and defaults.
		schema: z.toJSONSchema(schema, { io: "input" }),
		...(name === "protect" ? { defaultRules: DEFAULT_RULES } : {}),
		// Prices: the shipped ones, to mark the person's changes and go back to them.
		...(name === "prices" ? { shipped: shippedPrices() } : {}),
		// Resources: what this machine gets now, with the automatic choice when the file has none.
		...(name === "resources" ? { modelCores: modelCores(dataDir) } : {}),
	};
}

/** Saves a settings file, or throws a readable error if it is invalid: nothing is then written. */
export function saveConfigFile(
	dataDir: string,
	name: ConfigName,
	content: unknown,
) {
	const { file, schema, appliesWhen } = CONFIG_FILES[name];
	const fullPath = join(dataDir, file);
	schema.parse(content);
	// Prices: only those that differ from the shipped ones, so a new version brings its own.
	const saved =
		name === "prices" ? changedPrices(content as PriceTable) : content;
	// Written to a temporary file then renamed, so a reader never sees half a file.
	writeJson(`${fullPath}.tmp`, saved);
	renameSync(`${fullPath}.tmp`, fullPath);
	return { saved: fullPath, appliesWhen: appliesWhen as string };
}

/** What runs on this machine, for the About panel. */
export const installedInfo = (dataDir: string) => ({
	version: VERSION,
	builtFrom: builtFrom(),
	standalone: isStandalone(),
	program: programPath(),
	dataDir,
	// Windows gives its name as the version ("Windows 11 Pro"), the others a build line.
	system: `${process.platform === "win32" ? osVersion() : osType()} ${release()} (${arch()})`,
	node: process.versions.node,
	...readUpdateSettings(dataDir),
});
