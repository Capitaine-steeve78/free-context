// `free-context config`: opens the settings screen on the terminal, and puts it back as it was.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { emitKeypressEvents, type Key } from "node:readline";
import { z } from "zod";
import type { RemoteConfig } from "../client/config.js";
import { readSettings, writeJson } from "../core/config.js";
import { FR } from "../dashboard/i18n/fr.js";
import { paint } from "./paint.js";
import { ConfigScreen, LANGUAGES, type Language } from "./screen.js";
import { openSettings } from "./source.js";

/** The language of this screen. The dashboard keeps its own in the browser. */
const SCREEN_FILE = "config-screen.json";
const screenFileSchema = z.object({
	language: z.enum(Object.keys(LANGUAGES) as [Language]).optional(),
});

/** The settings of the service that install.sh creates for a team server. */
const SERVICE_FILE = "/etc/free-context/server.env";
const SERVICE_HOME = "/var/lib/free-context";

// Another screen (the shell's stays as it was), pasted text marked as such, the cursor hidden.
const ENTER = "\x1b[?1049h\x1b[?2004h\x1b[?25l";
const LEAVE = "\x1b[0m\x1b[?25h\x1b[?2004l\x1b[?1049l";

/** The language chosen, else the system's. */
export function screenLanguage(
	dataDir: string,
	env: NodeJS.ProcessEnv = process.env,
): Language {
	const chosen = readSettings(dataDir, SCREEN_FILE, screenFileSchema).language;
	if (chosen) return chosen;
	// "C" and "POSIX" name no language; Windows sets none of these.
	const system =
		env.LC_ALL ||
		env.LC_MESSAGES ||
		env.LANG ||
		Intl.DateTimeFormat().resolvedOptions().locale;
	return /^fr\b|^fr_/i.test(system) ? "fr" : "en";
}

export async function runConfigScreen(
	dataDir: string,
	remote: RemoteConfig | undefined,
): Promise<void> {
	const { stdin, stdout } = process;
	const source = await openSettings(dataDir, remote);

	const draw = () => {
		const depth = stdout.getColorDepth();
		const { lines, cursor } = screen.render(
			stdout.columns || 80,
			stdout.rows || 24,
		);
		stdout.write(
			// Shown at once where the terminal can (2026), so that it does not flicker.
			`\x1b[?2026h\x1b[?25l${lines
				.map((line, y) => `\x1b[${y + 1};1H${paint(line, depth)}`)
				.join("")}${
				cursor ? `\x1b[${cursor.y + 1};${cursor.x + 1}H\x1b[?25h` : ""
			}\x1b[?2026l`,
		);
	};
	const screen: ConfigScreen = new ConfigScreen({
		source,
		language: screenLanguage(dataDir),
		strings: { fr: FR },
		saveLanguage: (language) =>
			writeJson(join(dataDir, SCREEN_FILE), { language }),
		// On a server, one's own settings are easily taken for those of the service.
		notice: (t) =>
			!remote && existsSync(SERVICE_FILE) && !dataDir.startsWith(SERVICE_HOME)
				? t(
						"These are your own settings. Those of the Free-Context service of this machine: {command}",
						{
							command: `sudo -u free-context -H ${SERVICE_HOME}/bin/free-context config`,
						},
					)
				: undefined,
		quit: () => process.exit(0),
		redraw: draw,
	});

	// Whatever ends the program, a crash included, the terminal is given back.
	process.on("exit", () => {
		stdout.write(LEAVE);
		stdin.setRawMode(false);
	});
	for (const signal of ["SIGTERM", "SIGHUP"] as const)
		process.on(signal, () => process.exit(1));
	stdout.write(ENTER);
	emitKeypressEvents(stdin);
	stdin.setRawMode(true);
	stdin.on("keypress", (text: string | undefined, key: Key) => {
		screen.key(text, key);
		draw();
	});
	stdin.on("end", () => process.exit(0));
	stdin.resume();
	stdout.on("resize", draw);
	draw();
}
