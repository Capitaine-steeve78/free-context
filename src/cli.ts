#!/usr/bin/env node
// Entry point. Kept tiny on purpose: when this machine is connected to a shared server
// (client.json), `serve` and `hook` go through the thin client, which loads neither SQLite
// nor the rest of Free-Context. Everything else loads the full command set on demand.
import { readClientConfig } from "./client/config.js";

const argv = process.argv.slice(2);
const command = argv[0] ?? "serve";
const thin =
	(command === "serve" && !argv.includes("--http")) || command === "hook";
const remote = thin ? readClientConfig() : undefined;

if (remote && command === "hook")
	await (await import("./client/hook.js")).runHook(argv, remote);
else if (remote) await (await import("./client/thin.js")).serve(remote);
else await (await import("./commands.js")).main(argv);
