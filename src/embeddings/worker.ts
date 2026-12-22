// The built-in model in a process of its own. Running it takes about 800 MB and over a second per
// passage on a modest machine: in its own process it never blocks the MCP server, and all that
// memory goes back to the system when the process stops, after a few idle minutes.
// The server and the process talk in JSON lines: {id, texts, kind} in, {id, vectors | error} out.
import { type ChildProcess, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { isStandalone } from "../assets.js";
import { errorMessage } from "../core/errors.js";
import type { Embedder } from "../core/store.js";
import { DEFAULT_LOCAL_MODEL, localEmbedder, modelId } from "./local.js";

/** With nothing to embed for this long, the process stops and its memory is freed. */
const IDLE_MS = 5 * 60_000;

interface Request {
	id: number;
	texts: string[];
	kind: "query" | "passage";
}
type Reply =
	{ id: number; vectors: number[][] } | { id: number; error: string };

/** Embedder that sends the work to a `free-context embed-worker` process, started when needed. */
export function workerEmbedder(
	cacheDir: string,
	name = DEFAULT_LOCAL_MODEL,
	allowMaking = false,
): Embedder {
	const model = modelId(name);
	let child: ChildProcess | undefined;
	let idle: NodeJS.Timeout | undefined;
	let nextId = 0;
	const waiting = new Map<
		number,
		{ resolve: (v: Float32Array[]) => void; reject: (e: Error) => void }
	>();

	// One request at a time goes to the process, so that a search's query can pass ahead of
	// the passages waiting to be embedded in the background.
	const queue: Request[] = [];
	let busy = false;
	const sendNext = () => {
		const request = busy ? undefined : queue.shift();
		if (!request || !child) return;
		busy = true;
		child.stdin?.write(`${JSON.stringify(request)}\n`);
	};
	const failAll = (error: Error) => {
		for (const { reject } of waiting.values()) reject(error);
		waiting.clear();
		queue.length = 0;
		busy = false;
	};
	const start = (): ChildProcess => {
		// The binary runs itself; with Node, Free-Context's command-line script.
		const args = isStandalone()
			? []
			: [fileURLToPath(new URL("../cli.js", import.meta.url))];
		const started = spawn(
			process.execPath,
			[
				...args,
				"embed-worker",
				cacheDir,
				name,
				allowMaking ? "make" : "no-make",
			],
			{ stdio: ["pipe", "pipe", "inherit"], windowsHide: true },
		);
		createInterface({ input: started.stdout as NodeJS.ReadableStream }).on(
			"line",
			(line) => {
				const reply = JSON.parse(line) as Reply;
				const request = waiting.get(reply.id);
				waiting.delete(reply.id);
				busy = false;
				sendNext();
				if ("error" in reply) request?.reject(new Error(reply.error));
				else request?.resolve(reply.vectors.map((v) => Float32Array.from(v)));
			},
		);
		started.on("exit", () => {
			if (child === started) child = undefined;
			failAll(new Error("The embedding process stopped."));
		});
		return started;
	};
	// While a request waits, this process stays alive for the answer; while the embedding
	// process idles, it must not keep this one from exiting.
	const hold = (process: ChildProcess, keep: boolean) => {
		for (const handle of [
			process,
			process.stdin,
			process.stdout,
		] as unknown as {
			ref(): void;
			unref(): void;
		}[])
			keep ? handle.ref() : handle.unref();
	};

	return {
		model,
		embed(texts, kind = "passage") {
			if (texts.length === 0) return Promise.resolve([]);
			clearTimeout(idle);
			child ??= start();
			hold(child, true);
			const id = nextId++;
			const request: Request = { id, texts, kind };
			const answer = new Promise<Float32Array[]>((resolve, reject) =>
				waiting.set(id, { resolve, reject }),
			);
			if (kind === "query") queue.unshift(request);
			else queue.push(request);
			sendNext();
			return answer.finally(() => {
				if (waiting.size > 0 || !child) return;
				hold(child, false);
				idle = setTimeout(() => child?.kill(), IDLE_MS).unref();
			});
		},
	};
}

/**
 * `free-context embed-worker <cacheDir> [model] [make|no-make]`: the process side, one request at
 * a time.
 */
export async function runEmbedWorker(
	cacheDir: string,
	name = DEFAULT_LOCAL_MODEL,
	allowMaking = false,
): Promise<void> {
	const embedder = localEmbedder(cacheDir, name, allowMaking);
	for await (const line of createInterface({ input: process.stdin })) {
		const { id, texts, kind } = JSON.parse(line) as Request;
		let reply: Reply;
		try {
			const vectors = await embedder.embed(texts, kind);
			reply = { id, vectors: vectors.map((v) => Array.from(v)) };
		} catch (error) {
			reply = {
				id,
				error: errorMessage(error),
			};
		}
		process.stdout.write(`${JSON.stringify(reply)}\n`);
	}
}
