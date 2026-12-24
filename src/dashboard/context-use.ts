// What fills the context of the person's own Claude Code sessions, from the transcripts on this
// machine. Only sizes come out of here, never a text, and nothing goes to a team server.
//
// Claude Code records how many tokens each call to the model read, not what they were. What was
// added since the previous call is known, so the growth is shared between those texts by length.
import { createReadStream, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import {
	parseLine,
	promptTokens,
	type TranscriptLine,
} from "../adapters/claude-code-transcript.js";
import { countedRaw } from "../core/stats.js";

/** Where the tokens come from. `start`: what a session begins with, or begins again with once compacted. */
export type Part =
	| "start"
	| "replies"
	| "messages"
	| "shell"
	| "files"
	| "freeContext"
	| "otherTools";

type Sizes = Record<string, number>;

export interface SessionUse {
	/** Name of the project folder. */
	project: string;
	lastAt: number;
	calls: number;
	compactions: number;
	/** Tokens held at the last call, and at the fullest. */
	now: number;
	peak: number;
	/** Tokens read by the model over all calls, by part: a text counts again at each call. */
	read: Sizes;
	/**
	 * Estimate of the tokens more that would have been read over all calls without Free-Context:
	 * the outputs it shortened, less its searches and the definitions of its tools. May be negative.
	 */
	avoided: number;
	/** What the last start was made of, by plugin or MCP server ("" for Claude Code itself). */
	start: Sizes;
}

const SESSIONS = 10;
/** Closed sessions do not change: read once. */
const seen = new Map<string, { version: string; use: SessionUse }>();

/** The latest sessions, most recent first. */
export async function readContextUse(
	claudeDir = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"),
): Promise<SessionUse[]> {
	const uses: SessionUse[] = [];
	for (const { path, at, size } of latestTranscripts(
		join(claudeDir, "projects"),
	)) {
		const version = `${at}:${size}`;
		let entry = seen.get(path);
		if (entry?.version !== version) {
			entry = { version, use: await readSession(path, at) };
			seen.set(path, entry);
		}
		if (entry.use.calls > 0) uses.push(entry.use);
	}
	return uses;
}

/** Subagents have files of their own, in subfolders: left out, as their context is another one. */
function latestTranscripts(projects: string) {
	const list = (dir: string) => {
		try {
			return readdirSync(dir, { withFileTypes: true });
		} catch {
			return []; // no Claude Code here
		}
	};
	return list(projects)
		.filter((entry) => entry.isDirectory())
		.flatMap((entry) => {
			const dir = join(projects, entry.name);
			return list(dir)
				.filter((file) => file.isFile() && file.name.endsWith(".jsonl"))
				.map((file) => {
					const path = join(dir, file.name);
					const { mtimeMs, size } = statSync(path);
					return { path, at: mtimeMs, size };
				});
		})
		.sort((a, b) => b.at - a.at)
		.slice(0, SESSIONS);
}

const sum = (sizes: Sizes) =>
	Object.values(sizes).reduce((total, n) => total + n, 0);
const add = (sizes: Sizes, key: string, n: number) => {
	sizes[key] = (sizes[key] ?? 0) + n;
};
const scale = (sizes: Sizes, factor: number) => {
	for (const key of Object.keys(sizes)) sizes[key] = (sizes[key] ?? 0) * factor;
};
/** shortcut: 4 characters for a token; only used to share out a total that is exact. */
const estimate = (value: unknown) =>
	(typeof value === "string" ? value : (JSON.stringify(value) ?? "")).length /
	4;

async function readSession(path: string, at: number): Promise<SessionUse> {
	const use: SessionUse = {
		project: "",
		lastAt: at,
		calls: 0,
		compactions: 0,
		now: 0,
		peak: 0,
		read: {},
		avoided: 0,
		start: {},
	};
	/** Which tool each call was for, to file its result. */
	const tools = new Map<string, string>();
	/** What the context holds, and what was added since the last call. */
	let held: Sizes = {};
	let added: Sizes = {};
	/** What Free-Context kept out since the last start: it would be read again at each call too. */
	let keptOut = 0;
	let call: { id: string | undefined; output: number } | undefined;

	/** The model was called: `total` tokens, shared out. */
	const count = (total: number) => {
		if (sum(held) === 0) {
			// A start: all that is not the first messages.
			add(added, "start", Math.max(0, total - sum(added)));
			held = added;
		} else {
			const growth = total - sum(held);
			if (growth > 0) {
				if (sum(added) === 0) add(added, "replies", growth);
				scale(added, growth / sum(added));
				for (const [part, n] of Object.entries(added)) add(held, part, n);
			}
		}
		added = {};
		// The first messages were only estimated, and Claude Code also drops old texts by itself.
		scale(held, total / sum(held));
		for (const [part, n] of Object.entries(held)) add(use.read, part, n);
		use.avoided += keptOut - (use.start[OWN_NAME] ?? 0);
		use.calls++;
		use.now = total;
		use.peak = Math.max(use.peak, total);
	};

	for await (const text of createInterface({
		input: createReadStream(path, "utf8"),
	})) {
		const line = parseLine(text) as
			| (TranscriptLine & { cwd?: string })
			| undefined;
		if (!line || line.isSidechain) continue;
		if (typeof line.cwd === "string" && !use.project)
			use.project = basename(line.cwd.replaceAll("\\", "/"));
		if (line.subtype === "compact_boundary") {
			use.compactions++;
			held = {};
			added = {};
			keptOut = 0;
			call = undefined;
			use.start = {};
		} else if (line.type === "attachment" && line.attachment) {
			// The snapshot of the tools is written a little after the start it describes.
			if (sum(held) === 0 || line.attachment.type === "prompt_snapshot")
				addStart(use.start, line.attachment);
			else add(added, "messages", estimate(shownText(line.attachment)));
		} else if (line.type === "assistant") {
			const total = promptTokens(line);
			if (total === 0) continue; // written by Claude Code itself, not by the model
			// One answer takes several lines, which repeat its id and its counts.
			if (!call || call.id !== line.message?.id) {
				if (call) add(added, "replies", call.output);
				count(total);
				call = { id: line.message?.id, output: 0 };
			}
			call.output = line.message?.usage?.output_tokens ?? 0;
			for (const block of blocks(line.message?.content))
				if (block.type === "tool_use")
					tools.set(String(block.id), String(block.name));
		} else if (line.type === "user") {
			for (const block of blocks(line.message?.content))
				if (block.type === "tool_result") {
					const tool = tools.get(String(block.tool_use_id)) ?? "";
					add(added, partOf(tool), estimateContent(block.content));
					keptOut += keptOutBy(tool, block.content);
				}
				// Before the first call, after a compaction: the summary is part of the start.
				else if (use.compactions === 0 || sum(held) > 0)
					add(added, "messages", estimateContent([block]));
		}
	}
	const known = sum(use.start);
	const start = held.start ?? 0;
	// Estimated by length: never more than the start they are in.
	if (known > start && known > 0) scale(use.start, start / known);
	else add(use.start, "", start - known);
	return use;
}

type Block = Record<string, unknown>;
const blocks = (content: unknown): Block[] =>
	typeof content === "string"
		? [{ type: "text", text: content }]
		: Array.isArray(content)
			? (content as Block[])
			: [];

/** An image counts by its size on screen, not by its encoded length: about 1,500 tokens. */
const estimateContent = (content: unknown): number =>
	blocks(content).reduce(
		(total, block) =>
			total + (block.type === "image" ? 1500 : estimate(block.text ?? block)),
		0,
	);

/** Free-Context's key in `start`, as an MCP server or as a plugin. */
const OWN_NAME = "free-context";

/** Where the answers of Free-Context say how long the output they replace was. */
const REPLACED =
	/Free-Context: this output is (\d+) bytes|^Output of (\d+) bytes indexed|^- .*, (\d+) bytes, \d+ chunks/gm;

/** Estimate of the tokens a result kept out of the context; negative for a search, which adds some. */
function keptOutBy(tool: string, content: unknown): number {
	const part = partOf(tool);
	if (part !== "shell" && part !== "freeContext") return 0;
	const text = blocks(content)
		.map((block) => String(block.text ?? ""))
		.join("\n");
	const returned = Buffer.byteLength(text);
	if (tool.endsWith("ctx_search")) return -returned / 4;
	// Other tools may quote such a sentence (a log, a source file).
	if (part === "freeContext" && !/ctx_(batch_)?execute$/.test(tool)) return 0;
	let raw = 0;
	for (const [, hook, execute, batch] of text.matchAll(REPLACED)) {
		if (!batch)
			return countedRaw(Number(hook ?? execute), returned) / 4 - returned / 4;
		raw += countedRaw(Number(batch), 0);
	}
	return raw > 0 ? (raw - returned) / 4 : 0;
}

function partOf(tool: string): Part {
	if (/^mcp__.*free-context/.test(tool)) return "freeContext";
	if (tool === "Bash" || tool === "PowerShell") return "shell";
	return tool === "Read" ? "files" : "otherTools";
}

const isHookText = (attachment: Block) =>
	attachment.type === "hook_additional_context" ||
	attachment.type === "hook_success";

/** The part of an attachment that the model sees. */
const shownText = (attachment: Block) =>
	isHookText(attachment) ? attachment.content : (attachment.prompt ?? "");

/** "plugin:skill": the plugin, or "" for Claude Code's own and the person's. */
const pluginOf = (name: string) =>
	name.includes(":") ? name.slice(0, name.indexOf(":")) : "";

/** "plugin:name:server", or "plugin_name_server" in a tool's name: the plugin. Else the server. */
const serverOf = (name: string) =>
	/^plugin[:_]([^:_]+)/.exec(name)?.[1] ?? name;
const toolOwner = (tool: string) =>
	serverOf(/^mcp__(.+?)__/.exec(tool)?.[1] ?? "");

/** Files what a session starts with under the plugin or MCP server that brings it. */
function addStart(start: Sizes, attachment: Block): void {
	const list = (value: unknown) => (Array.isArray(value) ? value : []);
	if (isHookText(attachment)) {
		add(start, "hooks", estimate(attachment.content));
	} else if (attachment.type === "skill_listing") {
		// "- name: description" for each skill; a description may take several lines.
		const names = new Set(list(attachment.names));
		let plugin = "";
		for (const line of String(attachment.content).split("\n")) {
			const name = /^- (\S+?):? /.exec(`${line} `)?.[1];
			if (name && names.has(name)) plugin = pluginOf(name);
			add(start, plugin, estimate(line));
		}
	} else if (attachment.type === "agent_listing_delta") {
		const types = list(attachment.addedTypes);
		for (const [i, line] of list(attachment.addedLines).entries())
			add(start, pluginOf(String(types[i])), estimate(line));
	} else if (attachment.type === "deferred_tools_delta") {
		for (const line of list(attachment.addedLines))
			add(start, toolOwner(String(line)), estimate(line));
	} else if (attachment.type === "prompt_snapshot") {
		// Definitions of the tools loaded from the start; Claude Code's own stay in "".
		for (const tool of list(attachment.tools))
			if (toolOwner(String(tool?.name)))
				add(start, toolOwner(String(tool.name)), estimate(tool));
	} else if (attachment.type === "mcp_instructions_delta") {
		const names = list(attachment.addedNames);
		for (const [i, block] of list(attachment.addedBlocks).entries())
			add(start, serverOf(String(names[i])), estimate(block));
	}
}
