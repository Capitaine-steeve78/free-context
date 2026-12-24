// Files shipped next to the code (assets/): the parser grammars and the dashboard font.
// In the standalone binary they are embedded and read with node:sea instead of the disk.
import { readFileSync } from "node:fs";
import sea from "node:sea";
import { fileURLToPath } from "node:url";

/** An asset of the assets/ folder, e.g. "grammars/tree-sitter-python.wasm". */
export function readAsset(name: string): Buffer {
	if (sea.isSea()) return Buffer.from(sea.getAsset(name));
	// Same relative path from src/ (tests) and dist/ (installed with npm).
	return readFileSync(new URL(`../assets/${name}`, import.meta.url));
}

/** True inside the standalone binary. */
export const isStandalone = () => sea.isSea();

/** Where the program is: the standalone binary, or the folder it was built in. */
export const programPath = () =>
	sea.isSea()
		? process.execPath
		: fileURLToPath(new URL("..", import.meta.url));

/** How to start this program: the binary starts itself, otherwise node runs the CLI entry point. */
export const ownCommand = () =>
	sea.isSea()
		? [process.execPath]
		: ["node", fileURLToPath(new URL("cli.js", import.meta.url))];

/**
 * What the install scripts built the program from: a tag ("v0.7.0") or a commit of main
 * ("main, abc1234"). Undefined for the published binaries.
 */
export function builtFrom(): string | undefined {
	if (sea.isSea()) return undefined;
	const text = readFileSync(
		new URL("../package.json", import.meta.url),
		"utf8",
	);
	return (JSON.parse(text) as { builtFrom?: string }).builtFrom;
}
