// The built-in model in processes of their own. Each takes about 500 MB and a few tenths of a
// second per passage: apart, they never block the MCP server, they run at a lower priority than
// the person's programs, and all that memory goes back to the system when they stop, after a few
// idle minutes. One process per core the person gives the model (see core/resources.ts).
// The server and the process talk in JSON lines: {id, texts, kind} in, {id, vectors | error} out.
import { type ChildProcess, spawn } from "node:child_process";
import { constants, setPriority } from "node:os";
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

/** One `free-context embed-worker` process, started when needed, and whether it is working. */
interface Slot {
	child?: ChildProcess | undefined;
	busy: boolean;
}

/** Embedder that sends the work to `processes` `free-context embed-worker` processes. */
export function workerEmbedder(
	cacheDir: string,
	name = DEFAULT_LOCAL_MODEL,
	allowMaking = false,
	processes = 1,
): Embedder {
	const model = modelId(name);
	const slots: Slot[] = Array.from({ length: processes }, () => ({
		busy: false,
	}));
	let idle: NodeJS.Timeout | undefined;
	let nextId = 0;
	const waiting = new Map<
		number,
		{ resolve: (v: Float32Array[]) => void; reject: (e: Error) => void }
	>();

	// One request at a time goes to each process, so that a search's query can pass ahead of
	// the passages waiting to be embedded in the background.
	const queue: Request[] = [];
	const sendNext = () => {
		for (const slot of slots) {
			if (slot.busy || queue.length === 0) continue;
			const request = queue.shift() as Request;
			slot.child ??= start(slot);
			hold(slot.child, true);
			slot.busy = true;
			slot.child.stdin?.write(`${JSON.stringify(request)}\n`);
		}
	};
	const failAll = (error: Error) => {
		for (const { reject } of waiting.values()) reject(error);
		waiting.clear();
		queue.length = 0;
		for (const slot of slots) slot.busy = false;
	};
	const start = (slot: Slot): ChildProcess => {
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
		try {
			// Below the person's programs: the machine stays responsive while it computes.
			setPriority(started.pid ?? 0, constants.priority.PRIORITY_BELOW_NORMAL);
		} catch {
			// Not allowed here: it runs at the normal priority.
		}
		createInterface({ input: started.stdout as NodeJS.ReadableStream }).on(
			"line",
			(line) => {
				const reply = JSON.parse(line) as Reply;
				const request = waiting.get(reply.id);
				waiting.delete(reply.id);
				slot.busy = false;
				sendNext();
				if ("error" in reply) request?.reject(new Error(reply.error));
				else request?.resolve(reply.vectors.map((v) => Float32Array.from(v)));
			},
		);
		started.on("exit", () => {
			if (slot.child === started) slot.child = undefined;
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
		parallel: processes,
		embed(texts, kind = "passage") {
			if (texts.length === 0) return Promise.resolve([]);
			clearTimeout(idle);
			const id = nextId++;
			const request: Request = { id, texts, kind };
			const answer = new Promise<Float32Array[]>((resolve, reject) =>
				waiting.set(id, { resolve, reject }),
			);
			if (kind === "query") queue.unshift(request);
			else queue.push(request);
			sendNext();
			return answer.finally(() => {
				if (waiting.size > 0) return;
				for (const slot of slots) if (slot.child) hold(slot.child, false);
				idle = setTimeout(() => {
					for (const slot of slots) slot.child?.kill();
				}, IDLE_MS).unref();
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
