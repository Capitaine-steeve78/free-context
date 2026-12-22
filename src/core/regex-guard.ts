// A regular expression written by someone else, run with a time limit. A pattern such as
// (a+)+$ can take hours on a short text, and JavaScript cannot interrupt a running match:
// the shared server runs the team rules a member sends in a worker thread, and stops it
// when it takes too long.
import { Worker } from "node:worker_threads";

const WORKER_CODE = `
const { parentPort } = require("node:worker_threads");
parentPort.on("message", ({ source, text, shared }) => {
	const answer = new Int32Array(shared);
	let result = 3; // invalid pattern
	try {
		result = new RegExp(source, "i").test(text) ? 2 : 1;
	} catch {}
	Atomics.store(answer, 0, result);
	Atomics.notify(answer, 0);
});`;

let worker: Worker | undefined;

/**
 * `new RegExp(source, "i").test(text)`, given at most `timeoutMs`. Past it, the pattern counts as
 * matching: the rule applies, as it would have if the pattern had been quick.
 */
export function testWithTimeout(
	source: string,
	text: string,
	timeoutMs = 1_000,
): boolean {
	worker ??= new Worker(WORKER_CODE, { eval: true });
	worker.unref();
	const shared = new SharedArrayBuffer(4);
	const answer = new Int32Array(shared);
	worker.postMessage({ source, text, shared });
	// The caller is synchronous (Protect rules): wait here for the worker's answer.
	if (Atomics.wait(answer, 0, 0, timeoutMs) === "timed-out") {
		void worker.terminate();
		worker = undefined;
		return true;
	}
	if (Atomics.load(answer, 0) === 3)
		throw new Error(`Invalid regular expression: ${source}`);
	return Atomics.load(answer, 0) === 2;
}
