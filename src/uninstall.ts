// What `free-context uninstall` removes besides the agents' settings: the program, and the data when
// the person says so, in a terminal.
import {
	existsSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { isStandalone } from "./assets.js";
import { errorMessage } from "./core/errors.js";

type Ask = (question: string) => Promise<string>;

/** Asks in the terminal. Undefined: the person changed their mind, nothing is to be removed. */
export async function askWhatToRemove(
	folders: string[],
	ask: Ask = askInTerminal,
): Promise<"program" | "everything" | undefined> {
	const list = folders.map((folder) => `     ${folder}\n`).join("");
	const choice = await ask(`What should be removed?
  1. Free-Context only: your data stays, for a later install (default)
  2. everything: your data too (index, memory notes, skills, statistics, settings, team accounts), in
${list}Your choice [1]: `);
	if (choice === "" || choice === "1") return "program";
	if (choice !== "2") return undefined;
	const sure = await ask(
		`These folders are deleted whole, for good. Close your agents and the dashboard first.
Type "yes" to delete everything: `,
	);
	return sure.toLowerCase() === "yes" ? "everything" : undefined;
}

async function askInTerminal(question: string): Promise<string> {
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	try {
		return (await rl.question(question)).trim();
	} catch {
		return "cancelled"; // Ctrl+C or Ctrl+D: not the default choice
	} finally {
		rl.close();
	}
}

/** Deletes the data. Returns whether all of it is gone, and says what is not. */
export function removeData(folders: string[]): boolean {
	let gone = true;
	for (const folder of folders)
		try {
			rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
			console.log(`✓ Data deleted: ${folder}`);
		} catch (error) {
			gone = false;
			console.error(
				`Not everything could be deleted in ${folder} (${errorMessage(error)}). Close your agents and the dashboard, then delete this folder.`,
			);
		}
	return gone;
}

/** Deletes the standalone binary. Returns whether it is gone, and says what to do when it is not. */
export function removeProgram(
	program = isStandalone() ? process.execPath : undefined,
	platform = process.platform,
): boolean {
	if (!program) {
		console.log(
			"Last step, to remove the program: npm uninstall -g free-context",
		);
		return true;
	}
	try {
		if (platform === "win32") removeRunningExe(program);
		else rmSync(program);
		console.log(`✓ Program removed: ${program}`);
		return true;
	} catch (error) {
		console.error(
			`The program could not be removed (${errorMessage(error)}): delete ${program}`,
		);
		return false;
	}
}

/** At the end of the line install.sh adds for the PATH. */
const PATH_MARK = "# added by the Free-Context installer";

/** Takes the line of install.sh out of the shells' files. Never throws: the line does no harm. */
export function removePathLine(
	env: NodeJS.ProcessEnv = process.env,
	home = homedir(),
): void {
	const fish = join(
		env.XDG_CONFIG_HOME || join(home, ".config"),
		"fish/conf.d/free-context.fish",
	);
	for (const file of [
		join(home, ".bashrc"),
		join(env.ZDOTDIR || home, ".zshrc"),
		fish,
	])
		try {
			if (!existsSync(file)) continue;
			// latin1: every byte of the person's file is written back as it was.
			const lines = readFileSync(file, "latin1").split("\n");
			const kept = lines.filter((l) => !l.trimEnd().endsWith(PATH_MARK));
			if (kept.length === lines.length) continue;
			if (file === fish) rmSync(file);
			// In place: a symbolic link (dotfiles) stays one.
			else writeFileSync(file, kept.join("\n"), "latin1");
			console.log(`✓ PATH line removed from ${file}`);
		} catch (error) {
			console.error(
				`The PATH line could not be removed from ${file}: ${errorMessage(error)}`,
			);
		}
}

/** Windows does not delete a running program but lets it be moved: to the temporary files. */
function removeRunningExe(program: string): void {
	const folder = dirname(program);
	const moved = `free-context-removed-${Date.now()}`;
	renameSync(program, join(tmpdir(), `${moved}.exe`));
	// The copies left by earlier updates (versions.ts), then the folder if nothing else is in it.
	for (const name of readdirSync(folder))
		if (name.startsWith(`${basename(program)}.old`))
			try {
				renameSync(join(folder, name), join(tmpdir(), `${moved}-${name}`));
			} catch {}
	try {
		rmdirSync(folder);
	} catch {}
}
