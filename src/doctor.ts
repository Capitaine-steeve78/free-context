// Installation diagnostics (ctx_doctor and "free-context doctor").
// Everything is checked locally: no network requests.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { adapters } from "./adapters/index.js";
import { isolate, readSandboxSettings } from "./core/isolation.js";
import { detectRuntimes, isolationTools, LANGUAGES } from "./core/sandbox.js";
import { loadPrices, shippedPrices } from "./gateway/activity.js";

export interface Check {
	status: "ok" | "warn" | "fail";
	label: string;
	detail: string;
}

const MIN_NODE_MAJOR = 24;

/** The gateway's prices: the shipped ones, and the person's prices.json on top. */
function checkPrices(dataDir: string): Check {
	try {
		const shipped = Object.keys(shippedPrices()).length;
		const all = Object.keys(loadPrices(join(dataDir, "prices.json"))).length;
		return {
			status: shipped > 0 ? "ok" : "warn",
			label: "Prices",
			detail: `${all} models (${shipped} shipped with this version)`,
		};
	} catch (error) {
		return {
			status: "warn",
			label: "Prices",
			detail: `prices.json cannot be read: ${error instanceof Error ? error.message : error}`,
		};
	}
}

export async function runDoctor(dataDir: string): Promise<Check[]> {
	const checks = [
		checkNode(),
		checkSqlite(),
		checkDataDir(dataDir),
		...checkRuntimes(),
		checkIsolation(dataDir),
		checkPrices(dataDir),
	];
	for (const adapter of adapters) {
		const { installed, version } = await adapter.detect();
		checks.push({
			status: installed ? "ok" : "warn",
			label: `Agent ${adapter.info.name}`,
			detail: installed ? `detected (${version})` : "not detected",
		});
	}
	return checks;
}

/** How ctx_execute's code is isolated on this machine, for scripts and for JavaScript. */
function checkIsolation(dataDir: string): Check {
	const settings = readSandboxSettings(dataDir);
	const tools = isolationTools();
	const probe = (isNode: boolean) =>
		isolate(
			{
				command: "/x/bin/run",
				args: [],
				isNode,
				language: isNode ? "javascript" : "shell",
				cwd: "/",
				timeoutMs: 1000,
				dirs: [],
				settings,
			},
			tools,
		);
	let scripts: ReturnType<typeof probe>;
	let js: ReturnType<typeof probe>;
	try {
		scripts = probe(false);
		js = probe(true);
	} catch (error) {
		// "docker" set without docker: every run would fail.
		return {
			status: "fail",
			label: "Sandbox",
			detail: error instanceof Error ? error.message : String(error),
		};
	}
	const network = settings.network ? "allowed (sandbox.json)" : "blocked";
	if (scripts.level !== "none")
		return {
			status: "ok",
			label: "Sandbox",
			detail: `${scripts.level}, project folder only, network ${network}`,
		};
	const advice =
		tools.platform === "linux"
			? "install bubblewrap (bwrap) to isolate every language"
			: "Python, shell and PowerShell run with your rights";
	return {
		status: "warn",
		label: "Sandbox",
		detail:
			js.level === "none"
				? `no isolation (${settings.isolation === "off" ? "isolation off in sandbox.json" : advice})`
				: `JavaScript/TypeScript: ${js.level}, network ${js.networkBlocked || settings.network ? network : "open (Node 25+ needed)"}; ${advice}`,
	};
}

export function formatChecks(checks: Check[]): string {
	const icon = { ok: "✓", warn: "!", fail: "✗" };
	return checks
		.map((c) => `${icon[c.status]} ${c.label} : ${c.detail}`)
		.join("\n");
}

function checkNode(): Check {
	const major = Number(process.versions.node.split(".")[0]);
	return {
		status: major >= MIN_NODE_MAJOR ? "ok" : "fail",
		label: "Node.js",
		detail: `${process.versions.node}${major >= MIN_NODE_MAJOR ? "" : ` (requires ${MIN_NODE_MAJOR} or later)`}`,
	};
}

function checkSqlite(): Check {
	const db = new DatabaseSync(":memory:");
	try {
		const { version } = db
			.prepare("SELECT sqlite_version() AS version")
			.get() as { version: string };
		db.exec("CREATE VIRTUAL TABLE test USING fts5(body, tokenize = 'trigram')");
		return {
			status: "ok",
			label: "SQLite FTS5",
			detail: `available (SQLite ${version})`,
		};
	} catch (error) {
		return {
			status: "fail",
			label: "SQLite FTS5",
			detail: `unavailable: ${error}`,
		};
	} finally {
		db.close();
	}
}

function checkDataDir(dataDir: string): Check {
	try {
		mkdirSync(dataDir, { recursive: true });
		const probe = join(dataDir, ".doctor-probe");
		writeFileSync(probe, "ok");
		rmSync(probe);
		return {
			status: "ok",
			label: "Data directory",
			detail: `${dataDir} (writable)`,
		};
	} catch (error) {
		return {
			status: "fail",
			label: "Data directory",
			detail: `${dataDir}: ${error}`,
		};
	}
}

function checkRuntimes(): Check[] {
	const found = detectRuntimes();
	return LANGUAGES.map((language) => {
		const executable = found[language];
		return {
			status: executable ? "ok" : "warn",
			label: `Language ${language}`,
			detail:
				executable ??
				"no interpreter found (ctx_execute will refuse this language)",
		};
	});
}
