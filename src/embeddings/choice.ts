// The semantic search model, chosen at install time (`free-context install`) or later
// (`free-context embeddings`). The choice is saved in embeddings.json, also editable in the dashboard.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";

export const EMBEDDING_CHOICES = {
	multilingual: {
		label:
			"multilingual model, about 68 MB, French, English, code and other languages in Latin script, also across them (default)",
		settings: { provider: "local", model: "multilingual-e5-small-latin" },
	},
	"all-languages": {
		label:
			"full multilingual model, about 135 MB, also Russian, Chinese, Arabic and about 100 languages",
		settings: { provider: "local", model: "multilingual-e5-small" },
	},
	light: {
		label: "light model, about 23 MB, English mostly",
		settings: { provider: "local", model: "all-MiniLM-L6-v2" },
	},
	off: {
		label: "no semantic search, words only",
		settings: { provider: "off" },
	},
} as const;
export type EmbeddingChoice = keyof typeof EMBEDDING_CHOICES;

const isChoice = (value: string): value is EmbeddingChoice =>
	value in EMBEDDING_CHOICES;

/**
 * Saves `choice`, or asks for one in a terminal. Without a terminal (scripts, CI) nothing is
 * asked nor saved, so the default applies. `onlyIfUnset`: keep a choice already made.
 */
export async function chooseEmbeddings(
	dataDir: string,
	choice?: string,
	onlyIfUnset = false,
): Promise<void> {
	const file = join(dataDir, "embeddings.json");
	if (choice === undefined && onlyIfUnset && existsSync(file)) return;
	if (choice === undefined) {
		if (!process.stdin.isTTY || !process.stdout.isTTY) return;
		choice = await ask();
	}
	if (!isChoice(choice)) {
		console.error(
			`Unknown choice "${choice}" (use ${Object.keys(EMBEDDING_CHOICES).join(", ")}).`,
		);
		process.exit(2);
	}
	mkdirSync(dataDir, { recursive: true });
	writeFileSync(
		file,
		`${JSON.stringify(EMBEDDING_CHOICES[choice].settings, null, "\t")}\n`,
	);
	console.error(`Semantic search: ${EMBEDDING_CHOICES[choice].label}.`);
}

/**
 * Asks whether the search model may be made on this machine, when the CDN does not have it: a
 * second time after a no, since without it there is no search by meaning. Saves the answer in
 * embeddings.json. Without a terminal to ask in, nothing is asked or saved: undefined.
 */
export async function askToMakeHere(
	dataDir: string,
): Promise<boolean | undefined> {
	if (!process.stdin.isTTY || !process.stdout.isTTY) return undefined;
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	const yes = async (question: string) =>
		/^(y|yes|o|oui)$/i.test((await rl.question(question)).trim());
	let allowed: boolean;
	try {
		console.log(
			"The search model is not on the Free-Context CDN right now. It can be made on this machine: 135 MB downloaded from Hugging Face, about a minute, 500 MB of memory while it is made.",
		);
		allowed =
			(await yes("Make it here? [y/N] ")) ||
			(await yes(
				"Without it, search by meaning is not available: searches use words only. Make it here after all? [y/N] ",
			));
	} finally {
		rl.close();
	}
	const file = join(dataDir, "embeddings.json");
	const saved = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
	mkdirSync(dataDir, { recursive: true });
	writeFileSync(
		file,
		`${JSON.stringify({ ...saved, makeHere: allowed }, null, "\t")}\n`,
	);
	return allowed;
}

async function ask(): Promise<EmbeddingChoice> {
	const names = Object.keys(EMBEDDING_CHOICES) as EmbeddingChoice[];
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	try {
		console.log(
			"Semantic search finds passages by meaning. Its model is downloaded at the first search.",
		);
		for (const [i, name] of names.entries())
			console.log(`  ${i + 1}. ${EMBEDDING_CHOICES[name].label}`);
		const answer = (await rl.question("Your choice [1]: ")).trim();
		return names[Number(answer || "1") - 1] ?? "multilingual";
	} finally {
		rl.close();
	}
}
