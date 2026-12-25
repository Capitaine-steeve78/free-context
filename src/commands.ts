// Every command of the free-context CLI. Loaded on demand by cli.ts, so that the thin
// client (cli.ts → client/) never loads SQLite or the rest of this.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { choosePermissions } from "./adapters/claude-code-install.js";
import { adapters, getAdapter } from "./adapters/index.js";
import { isStandalone, ownCommand } from "./assets.js";
import { CLIENT_FILE, readClientConfig } from "./client/config.js";
import { connectToServer } from "./client/connect.js";
import { forgetOffline } from "./client/offline.js";
import { CodeGraph } from "./code/graph.js";
import { runConfigScreen } from "./config-screen/terminal.js";
import { dataFolders, loadConfig } from "./core/config.js";
import { openRepairable } from "./core/database.js";
import { errorMessage } from "./core/errors.js";
import { Memory } from "./core/memory.js";
import { teamProtectFile } from "./core/project.js";
import {
	buildProtectConfig,
	loadProtectFile,
	loadTeamProtectFile,
} from "./core/protect.js";
import { withoutInvisible } from "./core/secrets.js";
import { Stats } from "./core/stats.js";
import { formatPassages, Store } from "./core/store.js";
import { handedOver, restartOnNewVersion } from "./dashboard/restart.js";
import { createDashboard, type DashboardOptions } from "./dashboard/server.js";
import { formatChecks, runDoctor } from "./doctor.js";
import { askToMakeHere, chooseEmbeddings } from "./embeddings/choice.js";
import { embedderFromEnv, readEmbeddingsFile } from "./embeddings/ollama.js";
import { ActivityLog, loadPrices } from "./gateway/activity.js";
import { compressionMiddleware } from "./gateway/compress.js";
import { createGateway } from "./gateway/server.js";
import {
	loadGatewayConfig,
	TOKEN_HEADER,
	teamMiddlewares,
	UserStore,
} from "./gateway/team.js";
import { indexPending, runHookCommand } from "./hook-runner.js";
import { giveSkills, watchSkills } from "./market/market.js";
import { downloadBar } from "./progress.js";
import { providers } from "./providers/index.js";
import { createServer, type Deps } from "./server.js";
import { createSharedServer, MCP_PATH, type TlsFiles } from "./shared/http.js";
import {
	accountBytes,
	isLoopback,
	REMOTE_FILE,
	remoteAccessEnabled,
	remoteByDefault,
	serverDashboard,
	setRemoteAccess,
	setServerDashboard,
} from "./shared/remote.js";
import {
	askWhatToRemove,
	removeData,
	removePathLine,
	removeProgram,
} from "./uninstall.js";
import { saveUpdateSettings, update, updateFileSchema } from "./update.js";
import { watchUpdates } from "./update-watch.js";
import { VERSION } from "./version.js";

const USAGE = `Usage :
  free-context [serve]                 runs the MCP server on stdin/stdout
  free-context serve --http [--host 127.0.0.1] [--port 8789] [--tls-cert <file> --tls-key <file>]
                                       runs the shared team server (MCP over HTTP, team tokens;
                                       HTTPS with a certificate)
  free-context hook --agent <id>       handles an agent hook (JSON on stdin)
  free-context search <words> [--source <name>] [--limit 5]
                                       finds passages in the index, by their words (what the
                                       ctx_search tool does, for an agent that does not have it)
  free-context config                  shows and changes the settings in the terminal, like the
                                       dashboard's Settings tab
  free-context doctor                  checks the installation
  free-context version | --version     shows the installed version
  free-context install [--agent <id>] [--scope user|project] [--connect <url> --token <fc_...>]
                      [--embeddings multilingual|all-languages|light|off]
                                       plugs Free-Context into an agent (default: claude-code, user);
                                       FREE_CONTEXT_TOKEN can give the token instead of --token
  free-context permissions [ask|read|run]
                                       Claude Code: which tools it may use without asking you
                                       (read: those that only read; run: also ctx_execute)
  free-context embeddings [multilingual|all-languages|light|off]
                                       chooses the semantic search model (asks without a choice)
  free-context update [--check] | update channel stable|prerelease|main | update auto on|off
                                       installs the newest version of the channel (done by itself
                                       while Free-Context runs, unless auto is off)
  free-context uninstall [--agent <id>] [--scope user|project]
                                       removes Free-Context, and asks whether to keep your data
                                       (with --agent, --scope project or no terminal: only
                                       unplugs it from the agent, nothing is deleted)
  free-context server [--host 127.0.0.1] [--tls-cert <file> --tls-key <file>]
                                       runs the shared server and gateway together, and the
                                       dashboard if turned on (remote dashboard on)
  free-context gateway [--host 127.0.0.1] [--port 8787] [--tls-cert <file> --tls-key <file>]
                                       runs the gateway (proxy between agents and model APIs)
  free-context dashboard [--host 127.0.0.1] [--port 8788] [--token <secret>] [--tls-cert <file> --tls-key <file>]
                                       opens the local dashboard to see and manage Free-Context
  free-context team add <name> [--admin] | team list | team remove <name>
                                       manages the gateway's developer accounts
  free-context remote [on|off]         shows or sets remote access (Claude.ai and mobile connectors)
  free-context remote dashboard on|off turns the team server's dashboard on or off (each person
                                       signs in with their team token)`;

const parseCommandLine = (args: string[]) =>
	parseArgs({
		args,
		allowPositionals: true,
		options: {
			agent: { type: "string" },
			scope: { type: "string", default: "user" },
			host: { type: "string", default: "127.0.0.1" },
			port: { type: "string" },
			token: { type: "string" },
			admin: { type: "boolean", default: false },
			http: { type: "boolean", default: false },
			connect: { type: "string" },
			embeddings: { type: "string" },
			check: { type: "boolean", default: false },
			source: { type: "string" },
			limit: { type: "string", default: "5" },
			"tls-cert": { type: "string" },
			"tls-key": { type: "string" },
		},
	});

/** Runs one CLI command. `argv`: the arguments after "free-context". */
export async function main(argv = process.argv.slice(2)): Promise<void> {
	if (argv[0] === "--version" || argv[0] === "-v" || argv[0] === "version") {
		console.log(`Free-Context ${VERSION}`);
		return;
	}
	let parsed: ReturnType<typeof parseCommandLine>;
	try {
		parsed = parseCommandLine(argv);
	} catch (error) {
		// A wrong option: its short message and the usage, not a Node.js stack.
		console.error(`${(error as Error).message.split(". ")[0]}.\n${USAGE}`);
		process.exit(2);
	}
	const { positionals, values } = parsed;
	const command = positionals[0] ?? "serve";
	const tls = tlsFiles(
		values["tls-cert"] ?? process.env.FREE_CONTEXT_TLS_CERT,
		values["tls-key"] ?? process.env.FREE_CONTEXT_TLS_KEY,
	);

	const dashboardToken =
		values.token ?? process.env.FREE_CONTEXT_DASHBOARD_TOKEN;
	// It gives every right on the dashboard: it must not be guessable.
	if (dashboardToken !== undefined && dashboardToken.length < 16) {
		console.error(
			"The dashboard token must have at least 16 characters (letters and digits, chosen at random).",
		);
		process.exit(2);
	}

	switch (command) {
		case "serve": {
			giveSkills(loadConfig().dataDir);
			if (values.http) {
				runSharedServer(values.host, Number(values.port ?? 8789), tls);
				watchUpdates(loadConfig().dataDir);
				watchSkills(loadConfig().dataDir);
				break;
			}
			const deps = localDeps();
			serveStdio(() => createServer(deps));
			watchUpdates(deps.dataDir, true);
			watchSkills(deps.dataDir);
			break;
		}
		case "config":
			if (!process.stdin.isTTY || !process.stdout.isTTY) {
				console.error(
					"free-context config needs a terminal. Without one, edit the settings in the dashboard: free-context dashboard",
				);
				process.exit(2);
			}
			await runConfigScreen(loadConfig().dataDir, readClientConfig());
			break;
		case "doctor": {
			const checks = await runDoctor(loadConfig().dataDir);
			console.log(`Free-Context ${VERSION}\n${formatChecks(checks)}`);
			process.exitCode = checks.some((c) => c.status === "fail") ? 1 : 0;
			break;
		}
		case "uninstall":
			await runUninstall(values.agent, values.scope);
			break;
		case "install":
			if (values.connect !== undefined)
				await connectToServer(
					values.connect,
					values.token ?? process.env.FREE_CONTEXT_TOKEN,
				);
			forgetOffline(loadConfig().dataDir);
			// A light client reads the skills of its server.
			if (!readClientConfig()) giveSkills(loadConfig().dataDir);
			await runInstall(command, values.agent, values.scope);
			// Asked once: a reinstall keeps the choice unless --embeddings says otherwise.
			await chooseEmbeddings(loadConfig().dataDir, values.embeddings, true);
			await prepareEmbeddingModel(loadConfig().dataDir);
			break;
		case "permissions":
			await choosePermissions(positionals[1]);
			break;
		case "embeddings":
			await chooseEmbeddings(loadConfig().dataDir, positionals[1]);
			await prepareEmbeddingModel(loadConfig().dataDir);
			break;
		case "update":
			await runUpdate(positionals[1], positionals[2], values.check);
			break;
		case "hook":
			await runHookCommand(values.agent);
			break;
		case "search":
			runSearch(
				positionals.slice(1).join(" "),
				values.source,
				Number(values.limit),
			);
			break;
		case "index-pending": // started by a hook for a very long output, not by a person
			if (positionals[1]) indexPending(loadConfig().dataDir, positionals[1]);
			break;
		case "gateway":
			try {
				runGateway(values.host, Number(values.port ?? 8787), tls);
				watchUpdates(loadConfig().dataDir);
			} catch (error) {
				console.error(errorMessage(error));
				process.exit(2);
			}
			break;
		case "server":
			runAll(values.host, dashboardToken, tls);
			break;
		case "team":
			runTeam(positionals[1], positionals[2], values.admin);
			break;
		case "remote":
			runRemote(positionals[1], positionals[2]);
			break;
		case "dashboard":
			await runDashboard(
				values.host,
				Number(values.port ?? 8788),
				dashboardToken,
				tls,
			);
			break;
		default:
			console.error(`Unknown command: ${command}\n${USAGE}`);
			process.exit(2);
	}
}

function runSearch(query: string, source: string | undefined, limit: number) {
	if (!query || !Number.isInteger(limit) || limit < 1 || limit > 20) {
		console.error(
			"Usage: free-context search <words> [--source <name>] [--limit 1 to 20]",
		);
		process.exit(2);
	}
	if (readClientConfig()) {
		console.error("The index is on the team server: use the ctx_search tool.");
		process.exit(1);
	}
	const { dataDir } = loadConfig();
	const store = new Store(join(dataDir, "index.sqlite"));
	const stats = new Stats(join(dataDir, "stats.sqlite"));
	try {
		const passages = formatPassages(
			store.search(query, limit, undefined, source),
		);
		// A web page or a log may hold sequences that a terminal obeys.
		const answer = withoutInvisible(passages) || `No results for '${query}'.`;
		// As for ctx_search: taken off what the other tools kept out.
		stats.record("ctx_search", 0, Buffer.byteLength(answer));
		console.log(answer);
	} finally {
		store.close();
		stats.close();
	}
}

async function runUninstall(agent: string | undefined, scope: string) {
	// The systemd service of install.sh: its own user cannot remove it.
	if (process.execPath === "/var/lib/free-context/bin/free-context") {
		console.error(
			"This is the team server's service. To remove it: curl -fsSL https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.sh | sh -s -- --uninstall-service",
		);
		process.exit(1);
	}
	const { dataDir } = loadConfig();
	// Only one agent or one project: Free-Context stays for the others.
	const whole = !agent && scope === "user";
	const terminal = process.stdin.isTTY && process.stdout.isTTY;
	const folders = dataFolders();
	const remove = whole && terminal ? await askWhatToRemove(folders) : undefined;
	if (whole && terminal && !remove) {
		console.log("Nothing changed.");
		return;
	}
	rmSync(join(dataDir, CLIENT_FILE), { force: true });
	forgetOffline(dataDir);
	await runInstall("uninstall", agent, scope);
	if (!remove) {
		if (whole)
			console.log(
				`The program and your data (${folders.join(", ")}) are still there: run this in a terminal to choose what to delete.`,
			);
		return;
	}
	const dataDone = remove === "program" || removeData(folders);
	if (remove === "program") console.log(`Your data stays in ${dataDir}`);
	const programDone = removeProgram();
	if (programDone && isStandalone()) removePathLine();
	if (!programDone || !dataDone) process.exitCode = 1;
}

async function runInstall(
	command: "install" | "uninstall",
	agentId: string | undefined,
	scope: string,
): Promise<void> {
	if (scope !== "user" && scope !== "project") {
		console.error(`--scope must be user or project.\n${USAGE}`);
		process.exit(2);
	}
	const program = ownCommand();
	// The agent will call this file at every hook: it must not live in npx's temporary cache.
	if (command === "install" && /[\\/]_npx[\\/]/.test(program.join(" "))) {
		console.error(
			"Install Free-Context for good first, then run the install from it:\n" +
				"  see https://github.com/Capitaine-steeve78/free-context#install",
		);
		process.exit(2);
	}

	// Without --agent: every agent found on this machine that supports automatic installation.
	let targets = agentId ? [getAdapter(agentId)] : [];
	if (!agentId) {
		// Uninstall: even from an agent not found, whose settings would keep hooks that no longer run.
		for (const adapter of adapters)
			if (
				adapter[command] &&
				(command === "uninstall" || (await adapter.detect()).installed)
			)
				targets.push(adapter);
		if (targets.length === 0) {
			console.error(
				`No supported agent found (${adapters.map((a) => a.info.id).join(", ")}). Use --agent <id>.`,
			);
			process.exit(1);
		}
	}
	targets = targets.filter((adapter) => {
		if (adapter[command]) return true;
		console.error(
			`${adapter.info.name} does not support automatic installation yet: see its README in integrations/.`,
		);
		process.exitCode = 1;
		return false;
	});
	for (const adapter of targets) {
		const done = await adapter[command]?.({
			scope,
			projectDir: process.cwd(),
			command: program,
		});
		for (const line of done ?? [])
			console.log(`✓ ${adapter.info.name}: ${line}`);
	}
	if (command === "install" && targets.length > 0)
		console.log("Restart your agent, then check with: free-context doctor");
}

/** A port open beyond this machine without HTTPS: tokens and API keys would cross the network in clear. */
function warnIfClear(host: string, tls: TlsFiles | undefined, what: string) {
	if (!tls && !isLoopback(host))
		console.error(
			`Warning: the ${what} is open on ${host} without HTTPS. Tokens and API keys cross the network in clear: add --tls-cert and --tls-key.`,
		);
}

function runGateway(host: string, port: number, tls?: TlsFiles): void {
	const { dataDir } = loadConfig();
	const pricesFile = join(dataDir, "prices.json");
	const activity = new ActivityLog(
		join(dataDir, "gateway.sqlite"),
		loadPrices(pricesFile),
	);

	// Example: FREE_CONTEXT_OPENAI_UPSTREAM=http://localhost:11434 to go through Ollama.
	const upstreams: Record<string, string> = {};
	for (const provider of providers) {
		const custom =
			process.env[`FREE_CONTEXT_${provider.id.toUpperCase()}_UPSTREAM`];
		upstreams[provider.id] = custom ?? provider.defaultUpstream;
	}

	const config = loadGatewayConfig(join(dataDir, "gateway.json"));
	if (!isLoopback(host) && config.auth === "off")
		throw new Error(
			'Refusing to open the gateway beyond this machine without auth: set "auth": "required" in gateway.json.',
		);
	const users = new UserStore(join(dataDir, "gateway.sqlite"));
	const middlewares = teamMiddlewares(config, users, activity);
	// Last: requests refused above are not indexed. Same index as the local MCP server.
	if (config.compressToolResultsOver)
		middlewares.push(
			compressionMiddleware(
				config.compressToolResultsOver,
				new Store(join(dataDir, "index.sqlite")),
			),
		);

	const purge = () => activity.purgeOlderThan(config.retentionDays);
	purge();
	setInterval(purge, 24 * 3_600_000).unref();

	warnIfClear(host, tls, "gateway");
	createGateway({
		activity,
		upstreams,
		middlewares,
		tls,
		localOnly: isLoopback(host),
		...(config.auth === "required"
			? {
					knownToken: (token: string) => users.findByToken(token) !== undefined,
				}
			: {}),
	}).listen(port, host, () => {
		const base = `${tls ? "https" : "http"}://${host}:${port}`;
		console.log(`Free-Context gateway listening on ${base}`);
		for (const provider of providers)
			console.log(
				`  ${provider.id.padEnd(10)} ${base}${provider.path} → ${upstreams[provider.id]}`,
			);
		console.log(`For Claude Code: ANTHROPIC_BASE_URL=${base}`);
		console.log(
			`Log: ${join(dataDir, "gateway.sqlite")} · Prices: ${pricesFile}`,
		);
	});
}

async function runUpdate(
	action: string | undefined,
	value: string | undefined,
	checkOnly: boolean,
): Promise<void> {
	const { dataDir } = loadConfig();
	mkdirSync(dataDir, { recursive: true });
	if (action === "channel" || action === "auto") {
		// Only the one named: partial() would put the other settings back to their defaults.
		const parsed = updateFileSchema
			.pick(action === "channel" ? { channel: true } : { auto: true })
			.safeParse({
				channel: value ?? "",
				auto: value === "on" ? true : value === "off" ? false : "",
			});
		if (!parsed.success) {
			console.error(
				`Usage: free-context update channel stable|prerelease|main, or update auto on|off.`,
			);
			process.exit(2);
		}
		const settings = saveUpdateSettings(dataDir, parsed.data);
		console.log(
			`Updates: ${settings.channel} channel, automatic updates ${settings.auto ? "on" : "off"}.`,
		);
		return;
	}
	if (action !== undefined) {
		console.error(`Unknown: update ${action}.\n${USAGE}`);
		process.exit(2);
	}
	try {
		console.log((await update(dataDir, { checkOnly })).message);
	} catch (error) {
		console.error(`Update failed: ${errorMessage(error)}`);
		process.exitCode = 1;
	}
}

async function runDashboard(
	host: string,
	port: number,
	token: string | undefined,
	tls?: TlsFiles,
): Promise<void> {
	if (!isLoopback(host) && !token) {
		console.error(
			"Refusing to expose the dashboard beyond this machine without a token: add --token <secret>.",
		);
		process.exit(2);
	}
	const { dataDir } = loadConfig();
	// A light client shows its team server's data, read with its own token.
	const remote = readClientConfig();
	// It acts with the team token: only whoever opens this link, once, may use it.
	// Restarted for a new version: the page is already open, and its sessions go on.
	const handed = await handedOver();
	const sessions = handed ?? new Map();
	const once =
		remote && !handed ? randomBytes(24).toString("base64url") : undefined;
	if (!remote) giveSkills(dataDir);
	const watch = () => {
		const stops = [watchUpdates(dataDir)];
		// A light client's skills are its server's, which looks for their updates.
		if (!remote) stops.push(watchSkills(dataDir));
		return () => {
			for (const stop of stops) stop();
		};
	};
	let stopWatching = watch();
	const server = startDashboard(
		host,
		port,
		{
			dataDir,
			...(token ? { token } : {}),
			...(remote ? { remote } : {}),
			...(once ? { once } : {}),
			sessions,
			tls,
		},
		() => {
			if (once)
				openSignInLink(
					`${tls ? "https" : "http"}://${isLoopback(host) ? host : "127.0.0.1"}:${port}/?token=${once}`,
				);
			restartOnNewVersion({
				server,
				sessions,
				restarted: handed !== undefined,
				resume: () => {
					stopWatching = watch();
					server.listen(port, host);
				},
			});
			// The new version looks for updates itself.
			server.on("close", () => stopWatching());
		},
	);
}

/**
 * Opens the one-use link in the browser, so the link is not written where an agent running this
 * command would read it. Written only if no browser opens.
 */
function openSignInLink(link: string): void {
	const [program, args] =
		process.platform === "win32"
			? ["rundll32", ["url.dll,FileProtocolHandler", link]]
			: [process.platform === "darwin" ? "open" : "xdg-open", [link]];
	const shown = () =>
		console.log(`Open this link to sign in (it works once): ${link}`);
	const child = spawn(program, args, { stdio: "ignore", detached: true });
	child.on("error", shown);
	child.on("exit", (code) => {
		if (code === 0)
			console.log(
				"Opened in your browser, already signed in. Another browser: sign in with your team token.",
			);
		else shown();
	});
	child.unref();
}

function startDashboard(
	host: string,
	port: number,
	options: DashboardOptions,
	ready?: () => void,
): ReturnType<typeof createDashboard> {
	const { dataDir, tls } = options;
	warnIfClear(host, tls, "dashboard");
	return createDashboard(options)
		.on("error", (error: NodeJS.ErrnoException) => {
			console.error(
				error.code === "EADDRINUSE"
					? `Port ${port} is already in use: another dashboard is probably running. Stop it, or use --port.`
					: `Dashboard not started: ${error.message}`,
			);
			process.exit(1);
		})
		.listen(port, host, () => {
			console.log(
				`Free-Context Insight: ${tls ? "https" : "http"}://${host}:${port}/`,
			);
			console.log(
				options.remote
					? `Data: the team server ${options.remote.server}`
					: `Data folder: ${dataDir}`,
			);
			ready?.();
		});
}

function runTeam(
	action: string | undefined,
	name: string | undefined,
	admin: boolean,
): void {
	const users = new UserStore(join(loadConfig().dataDir, "gateway.sqlite"));
	try {
		if (action === "add" && name) {
			const token = users.add(name, admin ? "admin" : "member");
			console.log(
				`Developer "${name}" created (${admin ? "admin" : "member"}). Token, shown only once:\n\n  ${token}\n`,
			);
			console.log(
				`With Claude Code: ANTHROPIC_CUSTOM_HEADERS="${TOKEN_HEADER}: ${token}"`,
			);
		} else if (action === "remove" && name) {
			console.log(
				users.remove(name)
					? `Developer "${name}" removed.`
					: `No developer named "${name}".`,
			);
		} else if (action === "list") {
			const all = users.list();
			if (all.length === 0) console.log("No developer yet.");
			for (const user of all)
				console.log(
					`${user.name.padEnd(20)} ${user.role.padEnd(7)} since ${new Date(user.createdAt).toLocaleDateString()}, last used ${user.lastUsedAt ? new Date(user.lastUsedAt).toLocaleString() : "never"}`,
				);
		} else {
			console.error(
				`Usage: free-context team add <name> [--admin] | team list | team remove <name>`,
			);
			process.exitCode = 2;
		}
	} finally {
		users.close();
	}
}

/** `free-context remote [on|off]`: shows or sets remote access to the shared server. */
function runRemote(choice: string | undefined, value?: string): void {
	const { dataDir } = loadConfig();
	if (choice === "dashboard") {
		if (value !== "on" && value !== "off") {
			console.error("Usage: free-context remote dashboard on|off");
			process.exitCode = 2;
			return;
		}
		mkdirSync(dataDir, { recursive: true });
		setServerDashboard(dataDir, value === "on");
		console.log(
			`Team server dashboard: ${value} (port 8788). Applies at the next start of free-context server.`,
		);
		return;
	}
	if (choice === "on" || choice === "off") {
		mkdirSync(dataDir, { recursive: true });
		setRemoteAccess(dataDir, choice === "on");
	} else if (choice !== undefined) {
		console.error("Usage: free-context remote [on|off]");
		process.exitCode = 2;
		return;
	}
	const file = join(dataDir, REMOTE_FILE);
	// The same answer whatever the default: it was chosen.
	const chosen =
		remoteAccessEnabled(dataDir, true) === remoteAccessEnabled(dataDir, false);
	console.log(
		chosen
			? `Remote access: ${remoteAccessEnabled(dataDir, false) ? "on" : "off"} (${file}). Applies at once.`
			: "Remote access: default (off when the server listens on 127.0.0.1, on otherwise).",
	);
	console.log(
		`Team server dashboard: ${serverDashboard(dataDir) ? "on" : "off"} (free-context remote dashboard on|off).`,
	);
}

/** Both files or neither: one alone is a mistake worth stopping for. */
function tlsFiles(
	cert: string | undefined,
	key: string | undefined,
): TlsFiles | undefined {
	if (!cert && !key) return undefined;
	if (!cert || !key) {
		console.error("HTTPS needs both --tls-cert and --tls-key.");
		process.exit(2);
	}
	return { cert, key };
}

/** Shared team server: index, search, web pages and team memory over HTTP, for team tokens only. */
function runSharedServer(host: string, port: number, tls?: TlsFiles): void {
	const { dataDir } = loadConfig();
	const users = new UserStore(join(dataDir, "gateway.sqlite"));
	warnIfClear(host, tls, "shared server");
	const server = createSharedServer(
		{
			stats: new Stats(join(dataDir, "shared-stats.sqlite")),
			// Separate from index.sqlite: a developer's local outputs never mix with the team's index.
			store: new Store(join(dataDir, "shared-index.sqlite"), () =>
				accountBytes(dataDir),
			),
			dataDir,
			embedder: embedderFromEnv(process.env, dataDir),
		},
		users,
		remoteByDefault(host),
		tls,
	);
	server.listen(port, host, () => {
		console.error(
			`Free-Context shared server on ${tls ? "https" : "http"}://${host}:${port}${MCP_PATH}`,
		);
		if (users.list().length === 0)
			console.error(
				"No team account yet: create one with `free-context team add <name>`.",
			);
		console.error(
			`Remote access (Claude.ai, mobile): ${remoteAccessEnabled(dataDir, remoteByDefault(host)) ? "on" : "off"}. Change it with \`free-context remote on|off\`.`,
		);
	});
}

/**
 * Everything a team server runs, in one process: shared MCP (8789), gateway (8787), dashboard (8788).
 * Creates the first account and a dashboard token when missing, so it works on the first try.
 */
function runAll(
	host: string,
	token: string | undefined,
	tls: TlsFiles | undefined,
): void {
	const { dataDir } = loadConfig();
	giveSkills(dataDir);
	const users = new UserStore(join(dataDir, "gateway.sqlite"));
	if (users.list().length === 0)
		showFirstToken(dataDir, users.add("admin", "admin"));
	users.close();

	runSharedServer(host, 8789, tls);
	// A new binary is used from the next start: the systemd service of install.sh restarts it.
	watchUpdates(dataDir);
	watchSkills(dataDir);
	try {
		runGateway(host, 8787, tls);
	} catch (error) {
		console.error(`Gateway not started: ${errorMessage(error)}`);
	}
	const dashboard = serverDashboard(dataDir);
	// Since 0.7.0 the server's dashboard is off until turned on, and its single token is gone.
	if (dashboard === undefined || token)
		console.log(
			"Since version 0.7.0, the team server's dashboard is off by default. Each person sees it " +
				"from their own machine (free-context dashboard on a light client), with their own data. " +
				"To open it on the server too: free-context remote dashboard on. There, everyone signs " +
				"in with their own team token, admins see everything, members their own data; " +
				"--token and FREE_CONTEXT_DASHBOARD_TOKEN are no longer used.",
		);
	if (dashboard) {
		const users = new UserStore(join(dataDir, "gateway.sqlite"));
		startDashboard(host, 8788, { dataDir, users, tls });
	}
}

/** On a terminal, the token is shown. Otherwise the output is a log others may read: a private file. */
function showFirstToken(dataDir: string, token: string): void {
	if (process.stdout.isTTY) {
		console.log(
			`First account "admin" created. Its token, shown only once: ${token}`,
		);
		return;
	}
	const file = join(dataDir, "first-admin-token.txt");
	rmSync(file, { force: true });
	writeFileSync(file, `${token}\n`, { mode: 0o600 });
	console.log(
		`First account "admin" created. Its token is in ${file}: read it, then delete the file.`,
	);
}

/** Everything the all-local MCP server needs (also the thin client's fallback). */
export function localDeps(dataDir = loadConfig().dataDir): Deps {
	const problems: string[] = [];
	const repairable = <T>(file: string, open: (path: string) => T) =>
		openRepairable(join(dataDir, file), open, problems);
	const deps: Deps = {
		stats: repairable("stats.sqlite", (path) => new Stats(path)),
		store: repairable("index.sqlite", (path) => new Store(path)),
		code: repairable("index.sqlite", (path) => new CodeGraph(path)),
		dataDir,
		problems,
		// Claude Code starts MCP servers in the project folder.
		memory: new Memory(dataDir, process.cwd()),
		protect: buildProtectConfig(
			loadTeamProtectFile(teamProtectFile()),
			loadProtectFile(join(dataDir, "protect.json")),
		),
		embedder: embedderFromEnv(process.env, dataDir),
	};
	for (const problem of problems) console.error(`free-context: ${problem}`);
	return deps;
}

/**
 * Gets the built-in search model ready now, so that the first search does not wait for it.
 * Nothing is done when it is already there; a failure only delays it to the first search.
 */
async function prepareEmbeddingModel(dataDir: string): Promise<void> {
	// Loaded here only: ONNX Runtime is heavy, and the other commands do not need it.
	const { downloadModel, LOCAL_MODELS, MakingNotAllowed } = await import(
		"./embeddings/local.js"
	);
	const name = embedderFromEnv(process.env, dataDir)?.model.replace(
		/:\d+$/,
		"",
	);
	if (!name || !(name in LOCAL_MODELS)) return;
	const saved = readEmbeddingsFile(dataDir);
	const bar = process.stderr.isTTY
		? downloadBar((text) => process.stderr.write(text))
		: undefined;
	const say = (message: string) => {
		bar?.end();
		console.error(message);
	};
	const get = (allowMaking: boolean) =>
		downloadModel(join(dataDir, "models"), name, {
			allowMaking,
			report: say,
			progress: bar?.show,
		}).finally(() => bar?.end());
	try {
		try {
			await get(saved?.makeHere === true);
		} catch (error) {
			// Asked only when making it here is the one way left, and not refused already.
			if (!(error instanceof MakingNotAllowed) || saved?.makeHere === false)
				throw error;
			if (!(await askToMakeHere(dataDir))) throw error;
			await get(true);
		}
		console.error("Semantic search model ready.");
	} catch (error) {
		console.error(
			error instanceof MakingNotAllowed
				? error.message
				: `The semantic search model is not ready (${(error as Error).message}). Searches use words only until it is: it is tried again at the first search.`,
		);
	}
}
