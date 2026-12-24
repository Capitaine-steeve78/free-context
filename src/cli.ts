#!/usr/bin/env node
// Entry point. Kept tiny on purpose: when this machine is connected to a shared server
// (client.json), `serve` and `hook` go through the thin client, which loads neither SQLite
// nor the rest of Free-Context. `hook` runs for every action of the agent: it only loads what a
// hook needs. Everything else loads the full command set on demand.
import { readClientConfig } from "./client/config.js";
import { loadConfig } from "./core/config.js";
import { startDebug } from "./core/debug.js";

// Windows also looks for a program in the current folder, before PATH: a cloned project could then
// hold its own `git.exe` or `claude.cmd`. This variable turns that off, here and in what we start.
process.env.NoDefaultCurrentDirectoryInExePath = "1";

async function run(argv: string[]): Promise<void> {
	const command = argv[0] ?? "serve";
	startDebug(loadConfig().dataDir, argv);
	const thin =
		(command === "serve" && !argv.includes("--http")) || command === "hook";
	const remote = thin ? readClientConfig() : undefined;

	if (remote && command === "hook")
		await (await import("./client/hook.js")).runHook(argv, remote);
	else if (remote) await (await import("./client/thin.js")).serve(remote);
	else if (command === "embed-worker")
		await (await import("./embeddings/worker.js")).runEmbedWorker(
			argv[1] as string,
			argv[2],
			argv[3] === "make",
		);
	else if (command === "hook")
		await (await import("./hook-runner.js")).runHookCommand(
			argv.includes("--agent") ? argv[argv.indexOf("--agent") + 1] : undefined,
		);
	else await (await import("./commands.js")).main(argv);

	if (thin && command === "serve")
		(await import("./adapters/refresh.js")).refreshAgents(loadConfig().dataDir);
}

// No top-level await: the binary is bundled as CommonJS, which starts faster (build-binary.mjs).
// An error still ends the program with its message and exit code 1.
void run(process.argv.slice(2));
