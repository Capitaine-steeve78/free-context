// Extracts the symbols, references and imports of one TypeScript or JavaScript file, with the
// tree-sitter grammars in assets/grammars (MIT, run as WebAssembly: nothing to compile).
import { posix } from "node:path";
import { Language, type Node, Parser } from "web-tree-sitter";
import { isStandalone, readAsset } from "../assets.js";

export type SymbolKind =
	| "function"
	| "class"
	| "method"
	| "interface"
	| "type"
	| "enum"
	| "struct"
	| "trait"
	| "macro";

export interface ExtractedSymbol {
	name: string;
	kind: SymbolKind;
	/** Class (struct, trait…) that holds a method. */
	container: string | null;
	startLine: number;
	endLine: number;
	exported: boolean;
}

export type ReferenceKind = "call" | "new" | "extends" | "implements";

export interface CalledName {
	/** Name being called or extended, e.g. `index` for `store.index()`. */
	name: string;
	/** What it is called on (`store`, `this`), or null for a bare name. */
	receiver: string | null;
}

export interface ExtractedReference extends CalledName {
	kind: ReferenceKind;
	/**
	 * For a call, the type it is made on when the language writes it: `Store`, or `store.Store` for
	 * one of another package. Several, separated by spaces: the first that has the method.
	 * "": a variable of unknown type, never linked. Undefined: see `receiver`.
	 */
	type?: string | undefined;
	/** Index in `symbols` of the enclosing symbol, or null at the top of the file. */
	from: number | null;
	line: number;
}

export interface ExtractedImport {
	/** Name used in this file. */
	local: string;
	/**
	 * Name exported by the other module: a name, `default`, or `*` for a namespace. `*` without a
	 * `local` name brings in all of its names.
	 */
	imported: string;
	source: string;
	line: number;
}

export interface FileExtract {
	symbols: ExtractedSymbol[];
	references: ExtractedReference[];
	imports: ExtractedImport[];
}

/** One supported language. */
export interface LanguageProvider {
	extensions: readonly string[];
	extract(path: string, text: string): Promise<FileExtract>;
	/**
	 * Prepares the search for the repository file an import of `from` points to, or null (a
	 * library, or unknown).
	 */
	resolver(
		root: string,
		paths: Set<string>,
	): (from: string, source: string) => string | null;
	/** Files with the same unit see each other's names without an import. Default: each alone. */
	unit?(path: string): string;
	/** True when an import may name something that is not exported. */
	importsPrivate?: boolean;
}

/** Loads a grammar of assets/grammars once, on first use. */
const parsers = new Map<string, Promise<Parser>>();
export function parserFor(file: string): Promise<Parser> {
	let parser = parsers.get(file);
	if (!parser) {
		parser = (async () => {
			// Outside the binary, web-tree-sitter finds its own .wasm next to its code.
			await Parser.init(
				isStandalone()
					? { wasmBinary: readAsset("web-tree-sitter.wasm") }
					: undefined,
			);
			const p = new Parser();
			p.setLanguage(await Language.load(readAsset(`grammars/${file}`)));
			return p;
		})();
		parsers.set(file, parser);
	}
	return parser;
}

/** Parses `text` and extracts from its tree, freeing the tree afterwards. */
export async function extractWith(
	file: string,
	text: string,
	extract: (root: Node) => FileExtract,
): Promise<FileExtract> {
	const tree = (await parserFor(file)).parse(text);
	if (!tree) return { symbols: [], references: [], imports: [] };
	try {
		return extract(tree.rootNode);
	} finally {
		tree.delete();
	}
}

/** In the order an import without its extension is looked for. */
const MODULE_EXTENSIONS = [
	".ts",
	".tsx",
	".mts",
	".cts",
	".js",
	".jsx",
	".mjs",
	".cjs",
];

export const typescriptProvider: LanguageProvider = {
	extensions: MODULE_EXTENSIONS,
	extract(path, text) {
		// The TSX grammar also reads JavaScript and JSX; plain .ts needs its own for `<T>x` casts.
		const grammar = /\.[mc]?ts$/.test(path)
			? "tree-sitter-typescript.wasm"
			: "tree-sitter-tsx.wasm";
		return extractWith(grammar, text, extractFrom);
	},
	resolver: (_root, paths) => (from, source) =>
		resolveModule(from, source, paths),
};

/** The repository file a relative import points to (`./a.js` may be `a.ts`), or null. */
export function resolveModule(
	from: string,
	source: string,
	paths: Set<string>,
): string | null {
	if (!source.startsWith(".")) return null; // a package: outside the repository
	const base = posix.normalize(posix.join(posix.dirname(from), source));
	const stem = base.replace(/\.[mc]?[jt]sx?$/, "");
	const candidates = [
		base,
		...MODULE_EXTENSIONS.map((e) => stem + e),
		...MODULE_EXTENSIONS.map((e) => `${base}/index${e}`),
	];
	return candidates.find((c) => paths.has(c)) ?? null;
}

const DECLARATIONS: Record<string, SymbolKind> = {
	function_declaration: "function",
	generator_function_declaration: "function",
	class_declaration: "class",
	abstract_class_declaration: "class",
	method_definition: "method",
	interface_declaration: "interface",
	type_alias_declaration: "type",
	enum_declaration: "enum",
};

const FUNCTION_VALUES = new Set([
	"arrow_function",
	"function_expression",
	"function",
	"generator_function",
]);

function extractFrom(root: Node): FileExtract {
	const result: FileExtract = { symbols: [], references: [], imports: [] };
	const line = (node: Node) => node.startPosition.row + 1;

	/** Walks the tree; `from` is the innermost symbol, `owner` the innermost class. */
	const visit = (node: Node, from: number | null, owner: string | null) => {
		let inner = from;
		let innerOwner = owner;
		const symbol = declaredSymbol(node, owner);
		if (symbol) {
			inner = result.symbols.push(symbol) - 1;
			if (symbol.kind === "class") innerOwner = symbol.name;
		}

		switch (node.type) {
			case "call_expression":
			case "new_expression": {
				const target = node.childForFieldName(
					node.type === "call_expression" ? "function" : "constructor",
				);
				const named = target && calledName(target);
				if (named)
					result.references.push({
						kind: node.type === "call_expression" ? "call" : "new",
						...named,
						from: inner,
						line: line(node),
					});
				break;
			}
			case "extends_clause":
			case "implements_clause":
				for (const type of node.namedChildren) {
					const named = calledName(type);
					if (named)
						result.references.push({
							kind: node.type === "extends_clause" ? "extends" : "implements",
							...named,
							from: inner,
							line: line(type),
						});
				}
				break;
			case "import_statement":
				result.imports.push(...importsOf(node));
				return;
		}
		for (const child of node.namedChildren) visit(child, inner, innerOwner);
	};
	visit(root, null, null);
	return result;
}

/** The symbol this node declares, if any. */
function declaredSymbol(
	node: Node,
	owner: string | null,
): ExtractedSymbol | null {
	let kind = DECLARATIONS[node.type];
	let nameNode = node.childForFieldName("name");
	// `const f = () => …` and `handler = () => …` in a class are functions too.
	if (
		!kind &&
		(node.type === "variable_declarator" ||
			node.type === "public_field_definition")
	) {
		const value = node.childForFieldName("value");
		if (value && FUNCTION_VALUES.has(value.type))
			kind = node.type === "variable_declarator" ? "function" : "method";
		else nameNode = null;
	}
	if (!kind || !nameNode?.type.endsWith("identifier")) return null;
	return {
		name: nameNode.text,
		kind,
		container: kind === "method" ? owner : null,
		startLine: node.startPosition.row + 1,
		endLine: node.endPosition.row + 1,
		exported: isExported(node),
	};
}

function isExported(node: Node): boolean {
	for (let n = node.parent; n; n = n.parent) {
		if (n.type === "export_statement") return true;
		if (n.type !== "lexical_declaration" && n.type !== "variable_declaration")
			return false;
	}
	return false;
}

/** `foo` → foo; `a.b.foo` → foo on `a.b`; `Foo<T>` → Foo. Other shapes are dynamic: skipped. */
function calledName(node: Node): CalledName | null {
	switch (node.type) {
		case "identifier":
		case "type_identifier":
			return { name: node.text, receiver: null };
		case "member_expression":
			return memberName(node, "property");
		case "generic_type":
			return node.namedChildren[0] ? calledName(node.namedChildren[0]) : null;
		default:
			return null;
	}
}

/** `a.b.foo` → foo on `a.b`; `field` is the grammar's word for the part after the dot. */
export function memberName(node: Node, field: string): CalledName | null {
	const member = node.childForFieldName(field);
	const object = node.childForFieldName("object");
	if (!member || !object) return null;
	return { name: member.text, receiver: shortReceiver(object.text) };
}

/** `this.#db.prepare(\n"…").run` is unreadable in an answer: one line, cut after 40 characters. */
export function shortReceiver(text: string): string {
	const flat = text.replace(/\s+/g, " ");
	return flat.length > 40 ? `${flat.slice(0, 39)}…` : flat;
}

function importsOf(node: Node): ExtractedImport[] {
	const source = node.childForFieldName("source")?.text.slice(1, -1);
	if (!source) return [];
	const line = node.startPosition.row + 1;
	const found: ExtractedImport[] = [];
	const clause = node.namedChildren.find((c) => c.type === "import_clause");
	for (const part of clause?.namedChildren ?? []) {
		if (part.type === "identifier")
			found.push({ local: part.text, imported: "default", source, line });
		else if (part.type === "namespace_import") {
			const name = part.namedChildren[0]?.text;
			if (name) found.push({ local: name, imported: "*", source, line });
		} else if (part.type === "named_imports")
			for (const spec of part.namedChildren) {
				const name = spec.childForFieldName("name")?.text;
				const alias = spec.childForFieldName("alias")?.text;
				if (name)
					found.push({ local: alias ?? name, imported: name, source, line });
			}
	}
	// `import "./side-effect.js"`: no name, but still a dependency of the file.
	if (found.length === 0) found.push({ local: "", imported: "", source, line });
	return found;
}
