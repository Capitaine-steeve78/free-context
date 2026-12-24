// Where `free-context config` reads and saves the settings: this machine's files, or on a light
// client those of its team server, as the dashboard does.
import type { RemoteConfig } from "../client/config.js";
import {
	RefusedByServer,
	readServerSettings,
	saveServerSettings,
} from "../client/settings.js";
import {
	CONFIG_FILES,
	type ConfigName,
	installedInfo,
	readConfigFile,
	saveConfigFile,
} from "../dashboard/settings.js";

export type SettingsFile = Omit<ReturnType<typeof readConfigFile>, "schema"> & {
	schema: object;
};

export interface SettingsSource {
	/** The team server's address, on a light client. */
	server?: string;
	/** What runs on this machine. */
	info: ReturnType<typeof installedInfo>;
	/** The files this person may change: none for a member of a team. */
	files: Map<string, SettingsFile>;
	/** Saves a file and gives it as it now is, or throws a readable error. */
	save(name: string, value: unknown): Promise<SettingsFile>;
}

export async function openSettings(
	dataDir: string,
	remote: RemoteConfig | undefined,
): Promise<SettingsSource> {
	const names = Object.keys(CONFIG_FILES) as ConfigName[];
	const info = installedInfo(dataDir);
	if (!remote)
		return {
			info,
			files: new Map(
				names.map((name) => [name, readConfigFile(dataDir, name)]),
			),
			async save(name, value) {
				saveConfigFile(dataDir, name as ConfigName, value);
				return readConfigFile(dataDir, name as ConfigName);
			},
		};

	const files = new Map<string, SettingsFile>();
	for (const name of names) {
		try {
			files.set(name, (await readServerSettings(remote, name)) as SettingsFile);
		} catch (error) {
			if (!(error instanceof RefusedByServer)) throw error;
			if (error.status === 403) break; // a member changes nothing on the server
			// An older server does not have every setting.
			if (error.status !== 404) throw error;
		}
	}
	return {
		server: remote.server,
		info,
		files,
		async save(name, value) {
			await saveServerSettings(remote, name, value);
			return (await readServerSettings(remote, name)) as SettingsFile;
		},
	};
}
