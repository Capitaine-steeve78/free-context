// The semantic search model, chosen at install time (`free-context install`) or later
// (`free-context embeddings`). The choice is saved in embeddings.json, also editable in the dashboard.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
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
