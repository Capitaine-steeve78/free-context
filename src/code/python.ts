// Extracts the symbols, references and imports of one Python file (tree-sitter grammar in
// assets/grammars, MIT). Same shape as the TypeScript extractor, so the graph treats both alike.
import { posix } from "node:path";
import type { Node } from "web-tree-sitter";
import {
	type ExtractedImport,
	extractWith,
	type FileExtract,
	type LanguageProvider,
} from "./typescript.js";

export const pythonProvider: LanguageProvider = {
	extensions: [".py", ".pyi"],
	extract: (_path, text) =>
		extractWith("tree-sitter-python.wasm", text, extractFrom),
	resolve: resolvePythonModule,
};

function extractFrom(root: Node): FileExtract {
	const result: FileExtract = { symbols: [], references: [], imports: [] };
	const line = (node: Node) => node.startPosition.row + 1;

	/** `from` is the innermost symbol, `owner` the class whose body we are in. */
	const visit = (node: Node, from: number | null, owner: string | null) => {
		let inner = from;
		let innerOwner = owner;
		const nameNode = node.childForFieldName("name");
		if (
			(node.type === "function_definition" ||
				node.type === "class_definition") &&
			nameNode
		) {
			const isClass = node.type === "class_definition";
			// A def directly in a class body is a method; nested defs stay functions.
			const isMethod = !isClass && owner !== null && classBodyOf(node);
			inner =
				result.symbols.push({
					name: nameNode.text,
					kind: isClass ? "class" : isMethod ? "method" : "function",
					container: isMethod ? owner : null,
					startLine: line(node),
					endLine: node.endPosition.row + 1,
					// Python has no export: a public name at module or class level counts as exported.
					exported:
						!nameNode.text.startsWith("_") && (from === null || isMethod),
				}) - 1;
			innerOwner = isClass ? nameNode.text : null;
			if (isClass)
				for (const base of node.childForFieldName("superclasses")
					?.namedChildren ?? []) {
					const named = calledName(base);
					if (named)
						result.references.push({
							kind: "extends",
							...named,
							from: inner,
							line: line(base),
						});
				}
		} else if (node.type === "call") {
			const target = node.childForFieldName("function");
			const named = target && calledName(target);
			if (named)
				result.references.push({
					kind: "call",
					...named,
					from: inner,
					line: line(node),
				});
		} else if (
			node.type === "import_statement" ||
			node.type === "import_from_statement"
		) {
			result.imports.push(...importsOf(node));
			return;
		}
		// Methods keep their class as owner for `self.x()`; a class body hands its name down.
		const ownerForChildren =
			node.type === "function_definition" ? owner : innerOwner;
		for (const child of node.namedChildren)
			visit(child, inner, ownerForChildren);
	};
	visit(root, null, null);
	return result;
}

/** True when this def sits directly in a class body (decorators allowed). */
function classBodyOf(node: Node): boolean {
	let parent = node.parent;
	if (parent?.type === "decorated_definition") parent = parent.parent;
	return parent?.type === "block" && parent.parent?.type === "class_definition";
}

/** `f` → f; `a.b.f` → f on `a.b`. Other shapes (calls on calls, subscripts) are skipped. */
function calledName(
	node: Node,
): { name: string; receiver: string | null } | null {
	if (node.type === "identifier") return { name: node.text, receiver: null };
	if (node.type !== "attribute") return null;
	const attribute = node.childForFieldName("attribute");
	const object = node.childForFieldName("object");
	if (!attribute || !object) return null;
	const receiver = object.text.replace(/\s+/g, " ");
	return {
		name: attribute.text,
		receiver: receiver.length > 40 ? `${receiver.slice(0, 39)}…` : receiver,
	};
}

function importsOf(node: Node): ExtractedImport[] {
	const line = node.startPosition.row + 1;
	const found: ExtractedImport[] = [];
	const nameAndAlias = (n: Node) =>
		n.type === "aliased_import"
			? {
					name: n.childForFieldName("name")?.text ?? "",
					alias: n.childForFieldName("alias")?.text,
				}
			: { name: n.text, alias: undefined };

	if (node.type === "import_statement") {
		// `import a.b` binds `a`; `import a.b as c` binds `c` to the module a.b.
		for (const n of node.childrenForFieldName("name")) {
			if (!n) continue;
			const { name, alias } = nameAndAlias(n);
			found.push(
				alias
					? { local: alias, imported: "*", source: name, line }
					: {
							local: name.split(".")[0] ?? name,
							imported: "",
							source: name,
							line,
						},
			);
		}
		return found;
	}
	const source = node.childForFieldName("module_name")?.text ?? "";
	for (const n of node.childrenForFieldName("name")) {
		if (!n) continue;
		const { name, alias } = nameAndAlias(n);
		found.push({ local: alias ?? name, imported: name, source, line });
	}
	// `from a import *`: a dependency, without names.
	if (found.length === 0) found.push({ local: "", imported: "", source, line });
	return found;
}

/**
 * The repository file of a Python import: `.a` and `..pkg.a` from the importing file's folder,
 * `pkg.a` from the repository root or the file's folder; `a.py` or `a/__init__.py`.
 */
export function resolvePythonModule(
	from: string,
	source: string,
	paths: Set<string>,
): string | null {
	const dots = /^\.*/.exec(source)?.[0].length ?? 0;
	const parts = source.slice(dots).split(".").filter(Boolean);
	const bases =
		dots > 0
			? [
					posix.join(
						posix.dirname(from),
						...Array.from({ length: dots - 1 }, () => ".."),
					),
				]
			: [".", posix.dirname(from)];
	for (const base of bases) {
		const stem = posix.normalize(posix.join(base, ...parts));
		for (const candidate of [
			`${stem}.py`,
			`${stem}.pyi`,
			`${stem}/__init__.py`,
		])
			if (paths.has(candidate)) return candidate;
	}
	return null;
}
