import { homedir } from "node:os";
import { join } from "node:path";

export interface Config {
	/** Dossier où sont rangées les bases SQLite. */
	dataDir: string;
}

/** Lit la configuration depuis les variables d'environnement, avec des valeurs par défaut par OS. */
export function loadConfig(
	env: NodeJS.ProcessEnv = process.env,
	platform = process.platform,
): Config {
	return {
		dataDir: env.FREE_CONTEXT_DATA_DIR ?? defaultDataDir(env, platform),
	};
}

function defaultDataDir(
	env: NodeJS.ProcessEnv,
	platform: NodeJS.Platform,
): string {
	if (platform === "win32")
		return join(
			env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"),
			"free-context",
		);
	if (platform === "darwin")
		return join(homedir(), "Library", "Application Support", "free-context");
	return join(
		env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"),
		"free-context",
	);
}
