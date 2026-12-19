// Diagnostic de l'installation (ctx_doctor et « free-context doctor »).
// Tout est vérifié en local : aucune requête réseau.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { adapters } from "./adapters/index.js";
import { detectRuntimes, LANGUAGES } from "./core/sandbox.js";

export interface Check {
	status: "ok" | "warn" | "fail";
	label: string;
	detail: string;
}

const MIN_NODE_MAJOR = 24;

export async function runDoctor(dataDir: string): Promise<Check[]> {
	const checks = [
		checkNode(),
		checkSqlite(),
		checkDataDir(dataDir),
		...checkRuntimes(),
	];
	for (const adapter of adapters) {
		const { installed, version } = await adapter.detect();
		checks.push({
			status: installed ? "ok" : "warn",
			label: `Agent ${adapter.info.name}`,
			detail: installed ? `détecté (${version})` : "non détecté",
		});
	}
	return checks;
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
		detail: `${process.versions.node}${major >= MIN_NODE_MAJOR ? "" : ` (il faut ${MIN_NODE_MAJOR} ou plus)`}`,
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
			detail: `disponible (SQLite ${version})`,
		};
	} catch (error) {
		return {
			status: "fail",
			label: "SQLite FTS5",
			detail: `indisponible : ${error}`,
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
			label: "Dossier de données",
			detail: `${dataDir} (accessible en écriture)`,
		};
	} catch (error) {
		return {
			status: "fail",
			label: "Dossier de données",
			detail: `${dataDir} : ${error}`,
		};
	}
}

function checkRuntimes(): Check[] {
	const found = detectRuntimes();
	return LANGUAGES.map((language) => {
		const executable = found[language];
		return {
			status: executable ? "ok" : "warn",
			label: `Langage ${language}`,
			detail:
				executable ??
				"aucun interpréteur trouvé (ctx_execute refusera ce langage)",
		};
	});
}
