// Files shipped next to the code (assets/): the parser grammars and the dashboard font.
// In the standalone binary they are embedded and read with node:sea instead of the disk.
import { readFileSync } from "node:fs";
import sea from "node:sea";

/** An asset of the assets/ folder, e.g. "grammars/tree-sitter-python.wasm". */
export function readAsset(name: string): Buffer {
	if (sea.isSea()) return Buffer.from(sea.getAsset(name));
	// Same relative path from src/ (tests) and dist/ (installed with npm).
	return readFileSync(new URL(`../assets/${name}`, import.meta.url));
}

/** True inside the standalone binary. */
export const isStandalone = () => sea.isSea();
