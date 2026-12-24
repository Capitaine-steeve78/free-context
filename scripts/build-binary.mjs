// Builds the standalone binary of Free-Context for the system it runs on:
//   build/free-context (Linux, macOS) or build/free-context.exe (Windows).
// 1. esbuild bundles src/cli.ts and its dependencies into one CommonJS file;
// 2. Node's single executable application support (node --build-sea, Node >= 25.5) copies
//    this Node.js into the binary with the bundle and the assets (grammars, font) inside.
// Usage: npm run build:binary [-- --out <file>]
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { build } from "esbuild";

const root = join(import.meta.dirname, "..");
const buildDir = join(root, "build");
const exe = process.platform === "win32" ? ".exe" : "";
const { values } = parseArgs({
	options: {
		out: { type: "string", default: join(buildDir, `free-context${exe}`) },
	},
});
mkdirSync(buildDir, { recursive: true });

const bundle = join(buildDir, "free-context.cjs");
await build({
	entryPoints: [join(root, "src", "cli.ts")],
	outfile: bundle,
	bundle: true,
	// CommonJS, not ES modules: each module of the bundle, and each Node module it uses (http,
	// https...), is then loaded only when the command needs it. A hook, run at every action of the
	// agent, starts about 170 ms faster.
	format: "cjs",
	platform: "node",
	target: "node25",
	// import.meta.url does not exist in CommonJS: the binary's own address stands for it.
	define: { "import.meta.url": "__importMetaUrl" },
	banner: {
		js: 'const __importMetaUrl = require("node:url").pathToFileURL(__filename).href;',
	},
	// Rendering pages with a browser is for the team server installed with npm, not the binary.
	external: ["playwright-core"],
	logLevel: "warning",
});

const require = createRequire(import.meta.url);
const assets = {
	"jetbrains-mono.woff2": "assets/jetbrains-mono.woff2",
	"prices.json": "assets/prices.json",
	"skill-repos.txt": "assets/skill-repos.txt",
	"skill-blocks.txt": "assets/skill-blocks.txt",
	...Object.fromEntries(
		readdirSync(join(root, "assets", "skills")).map((name) => [
			`skills/${name}/SKILL.md`,
			`assets/skills/${name}/SKILL.md`,
		]),
	),
	"grammars/tree-sitter-typescript.wasm":
		"assets/grammars/tree-sitter-typescript.wasm",
	"grammars/tree-sitter-tsx.wasm": "assets/grammars/tree-sitter-tsx.wasm",
	"grammars/tree-sitter-python.wasm": "assets/grammars/tree-sitter-python.wasm",
	"web-tree-sitter.wasm": require.resolve(
		"web-tree-sitter/web-tree-sitter.wasm",
	),
	// ONNX Runtime's engine, for the built-in semantic search.
	"ort-wasm-simd-threaded.wasm": join(
		dirname(require.resolve("onnxruntime-web")),
		"ort-wasm-simd-threaded.wasm",
	),
};
const config = join(buildDir, "sea-config.json");
writeFileSync(
	config,
	JSON.stringify(
		{
			main: bundle,
			output: values.out,
			disableExperimentalSEAWarning: true,
			useCodeCache: true,
			assets: Object.fromEntries(
				Object.entries(assets).map(([key, path]) => [key, resolve(root, path)]),
			),
		},
		null,
		2,
	),
);
execFileSync(process.execPath, ["--build-sea", config], { stdio: "inherit" });
// macOS refuses to run a modified binary without a signature: an ad-hoc one is enough.
if (process.platform === "darwin")
	execFileSync("codesign", ["--sign", "-", values.out], { stdio: "inherit" });
console.log(`Built ${values.out}`);
