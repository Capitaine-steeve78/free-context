import { exec } from "node:child_process";
import { promisify } from "node:util";

/** Is this agent's command on this machine, and which version? */
export async function detectCommand(
	name: string,
): Promise<{ installed: boolean; version?: string }> {
	try {
		// Through the shell: on Windows, an agent's command is often a .cmd script.
		const { stdout } = await promisify(exec)(`${name} --version`, {
			timeout: 5000,
		});
		return { installed: true, version: stdout.trim() };
	} catch {
		return { installed: false };
	}
}
