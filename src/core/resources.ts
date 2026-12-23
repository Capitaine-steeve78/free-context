// How much of the machine Free-Context may use: for now, the processes of the built-in model
// of search by meaning. Each one uses one processor core and about 500 MB while it computes.
import { availableParallelism, freemem } from "node:os";
import { z } from "zod";
import { readSettings } from "./config.js";

export const RESOURCES_FILE = "resources.json";

export const resourcesFileSchema = z.object({
	modelCores: z
		.number()
		.int()
		.min(1)
		.max(availableParallelism())
		.optional()
		.describe(
			"Processor cores for the model of search by meaning, each with about 500 MB. Empty: 1, or 2 on a machine with at least 4 cores and 2 GB free.",
		),
});

/** The automatic choice: a second core only where it leaves the machine room to work. */
export function autoModelCores(
	cores = availableParallelism(),
	freeBytes = freemem(),
): number {
	return cores >= 4 && freeBytes >= 2_000_000_000 ? 2 : 1;
}

/** The cores the model uses: the person's choice, or the automatic one. */
export function modelCores(dataDir: string): number {
	return (
		readSettings(dataDir, RESOURCES_FILE, resourcesFileSchema).modelCores ??
		autoModelCores()
	);
}
