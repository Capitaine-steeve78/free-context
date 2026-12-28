// Extracts the symbols, references and imports of one Java file (tree-sitter grammar in
// assets/grammars, MIT).
import { posix } from "node:path";
import type { Node } from "web-tree-sitter";
import { Scopes, UNKNOWN } from "./typed.js";
import {
	type ExtractedImport,
	extractWith,
	type FileExtract,
	type LanguageProvider,
	type ReferenceKind,
	type SymbolKind,
	shortReceiver,
} from "./typescript.js";

export const javaProvider: LanguageProvider = {
	extensions: [".java"],
	extract: (_path, text) =>
		extractWith("tree-sitter-java.wasm", text, extractFrom),
	resolver: (_root, paths) => javaResolver(paths),
	unit: javaPackage,
};

/** The files of a package see each other without an import, tests included (src/main, src/test). */
function javaPackage(path: string): string {
	const dir = posix
		.dirname(path)
		.replace(/(^|\/)src\/\w+\/java(?=\/|$)/, "$1src");
	return `${dir}/*.java`;
}

const TYPES: Record<string, SymbolKind> = {
	class_declaration: "class",
	record_declaration: "class",
	enum_declaration: "enum",
	interface_declaration: "interface",
	annotation_type_declaration: "interface",
};

const BLOCKS = new Set([
	"class_body",
	"method_declaration",
	"constructor_declaration",
	"block",
	"constructor_body",
	"for_statement",
	"enhanced_for_statement",
	"lambda_expression",
	"try_with_resources_statement",
	"catch_clause",
	"switch_block_statement_group",
	"switch_rule",
]);

/** The class whose body is being read; `name` is null for an anonymous one. */
interface Owner {
	name: string | null;
	/** The class it extends, or that an anonymous one is made from. */
	parent: string;
	/** The methods an anonymous class declares: they have no name to be linked by. */
	hidden: Set<string>;
}

function extractFrom(root: Node): FileExtract {
	const result: FileExtract = { symbols: [], references: [], imports: [] };
	const scopes = new Scopes();
	/** Class → field → type, for `this.store.get()`. */
	const fields = new Map<string, Map<string, string>>();
	const owners: Owner[] = [];
	const line = (node: Node) => node.startPosition.row + 1;
	const self = () => owners.at(-1)?.name ?? owners.at(-1)?.parent ?? UNKNOWN;

	const typeOf = (node: Node | null | undefined): string => {
		switch (node?.type) {
			case "this":
				return self();
			case "super":
				return owners.at(-1)?.parent ?? UNKNOWN;
			case "identifier":
				// No variable has this name: it may be a class, as in `Store.open()`.
				return scopes.typeOf(node.text) ?? node.text;
			case "field_access":
				return (
					fields
						.get(typeOf(node.childForFieldName("object")))
						?.get(node.childForFieldName("field")?.text ?? "") ?? UNKNOWN
				);
			case "object_creation_expression":
			case "cast_expression":
				return typeName(node.childForFieldName("type"));
			case "parenthesized_expression":
				return typeOf(node.namedChildren[0]);
			default:
				return UNKNOWN;
		}
	};
	const variableType = (type: Node | null, value: Node | null) =>
		type?.text === "var" ? typeOf(value) : typeName(type);

	const refer = (
		kind: ReferenceKind,
		typeNode: Node | null | undefined,
		from: number | null,
	) => {
		const type = typeName(typeNode);
		if (!type || !typeNode) return;
		const dot = type.lastIndexOf(".");
		result.references.push({
			kind,
			name: type.slice(dot + 1),
			receiver: dot < 0 ? null : type.slice(0, dot),
			from,
			line: line(typeNode),
		});
	};
	const call = (
		name: string | undefined,
		object: Node | null | undefined,
		from: number | null,
		at: Node,
	) => {
		if (!name) return;
		const around = owners.toReversed();
		const seen = object?.type === "this" ? around.slice(0, 1) : around;
		const hidden =
			(!object || object.type === "this") &&
			seen.some((o) => o.hidden.has(name));
		// `get()` alone is a method of this class, else of the ones around it.
		const types = around.map((o) => o.name ?? o.parent).filter(Boolean);
		result.references.push({
			kind: "call",
			name,
			receiver: object ? shortReceiver(object.text) : null,
			type: hidden ? UNKNOWN : object ? typeOf(object) : types.join(" "),
			from,
			line: line(at),
		});
	};

	/** The variables this node adds to its block. */
	const declare = (node: Node) => {
		const name = node.childForFieldName("name")?.text;
		const type = node.childForFieldName("type");
		switch (node.type) {
			case "local_variable_declaration":
			case "field_declaration":
				for (const d of node.childrenForFieldName("declarator"))
					if (d)
						scopes.declare(
							d.childForFieldName("name")?.text,
							d.childForFieldName("dimensions")
								? UNKNOWN
								: variableType(type, d.childForFieldName("value")),
						);
				break;
			case "formal_parameter":
			case "enhanced_for_statement":
			case "type_pattern":
				scopes.declare(name, typeName(type));
				break;
			case "resource":
				scopes.declare(
					name,
					variableType(type, node.childForFieldName("value")),
				);
				break;
			case "spread_parameter":
				for (const d of node.namedChildren)
					scopes.declare(d.childForFieldName("name")?.text, UNKNOWN);
				break;
			case "instanceof_expression":
				scopes.declare(name, typeName(node.childForFieldName("right")));
				break;
			case "catch_formal_parameter": {
				const types = node.namedChildren.find((c) => c.type === "catch_type");
				scopes.declare(
					name,
					types?.namedChildCount === 1
						? typeName(types.namedChildren[0])
						: UNKNOWN,
				);
				break;
			}
			case "lambda_expression": {
				const parameters = node.childForFieldName("parameters");
				for (const p of parameters?.type === "identifier"
					? [parameters]
					: parameters?.type === "inferred_parameters"
						? parameters.namedChildren
						: [])
					scopes.declare(p.text, UNKNOWN);
			}
		}
	};

	/** The fields of a class, in sight in its whole body and those of the classes inside. */
	const declareFields = (body: Node, name: string | null) => {
		const types = new Map<string, string>();
		const record = body.parent?.childForFieldName("parameters");
		if (body.parent?.type === "record_declaration")
			for (const p of record?.namedChildren ?? [])
				types.set(
					p.childForFieldName("name")?.text ?? "",
					typeName(p.childForFieldName("type")),
				);
		for (const member of members(body))
			if (member.type === "field_declaration")
				for (const d of member.childrenForFieldName("declarator"))
					types.set(
						d?.childForFieldName("name")?.text ?? "",
						typeName(member.childForFieldName("type")),
					);
		for (const [field, type] of types) scopes.declare(field, type);
		if (name) fields.set(name, types);
	};

	const visit = (node: Node, outer: number | null): void => {
		let from = outer;
		const nameNode = node.childForFieldName("name");
		const add = (kind: SymbolKind, name: string, container: string | null) => {
			const modifiers = node.namedChildren.find((c) => c.type === "modifiers");
			return (
				result.symbols.push({
					name,
					kind,
					container,
					startLine: line(afterAnnotations(node, modifiers)),
					endLine: node.endPosition.row + 1,
					exported:
						/\bpublic\b/.test(modifiers?.text ?? "") ||
						node.parent?.type === "interface_body",
				}) - 1
			);
		};
		const type = TYPES[node.type];
		if (type && nameNode) {
			from = add(type, nameNode.text, null);
			const superclass = node.childForFieldName("superclass")?.namedChildren[0];
			refer("extends", superclass, from);
			for (const list of node.namedChildren)
				if (
					list.type === "super_interfaces" ||
					list.type === "extends_interfaces"
				)
					for (const parent of list.namedChildren[0]?.namedChildren ?? [])
						refer(
							list.type === "super_interfaces" ? "implements" : "extends",
							parent,
							from,
						);
			const body = node.childForFieldName("body");
			owners.push({
				name: nameNode.text,
				parent: typeName(superclass),
				hidden: new Set(),
			});
			scopes.within(() => {
				if (body) declareFields(body, nameNode.text);
				for (const child of node.namedChildren) visit(child, from);
			});
			owners.pop();
			return;
		}
		switch (node.type) {
			case "method_declaration":
				if (nameNode)
					from = add("method", nameNode.text, owners.at(-1)?.name ?? null);
				break;
			case "constructor_declaration":
			case "compact_constructor_declaration":
				from = add("method", "constructor", owners.at(-1)?.name ?? null);
				break;
			case "method_invocation":
				call(
					nameNode?.text,
					node.childForFieldName("object"),
					from,
					nameNode ?? node,
				);
				break;
			case "method_reference": {
				// Store::get, this::run (Store::new has no name)
				const [object, name] = node.namedChildren;
				call(
					name?.type === "identifier" ? name.text : undefined,
					object,
					from,
					node,
				);
				break;
			}
			case "object_creation_expression":
				refer("new", node.childForFieldName("type"), from);
				break;
			case "import_declaration":
				result.imports.push(importOf(node));
				return;
			case "class_body": {
				if (TYPES[node.parent?.type ?? ""]) break;
				// shortcut: a call in an anonymous class may reach a method of the class around it that
				// a library's class hides; read the types of the libraries to tell.
				const made = node.parent;
				owners.push({
					name: null,
					parent:
						made?.type === "object_creation_expression"
							? typeName(made.childForFieldName("type"))
							: self(),
					hidden: new Set(
						node.namedChildren
							.filter((c) => c.type === "method_declaration")
							.map((c) => c.childForFieldName("name")?.text ?? ""),
					),
				});
				scopes.within(() => {
					declareFields(node, null);
					for (const child of node.namedChildren) visit(child, from);
				});
				owners.pop();
				return;
			}
		}
		const early =
			node.type === "enhanced_for_statement" ||
			node.type === "lambda_expression";
		const inside = () => {
			if (early) declare(node);
			for (const child of node.namedChildren) visit(child, from);
		};
		if (BLOCKS.has(node.type)) scopes.within(inside);
		else inside();
		if (!early && node.type !== "field_declaration") declare(node);
	};
	visit(root, null);
	return result;
}

/** What a class body declares; an enum keeps its methods one level down. */
const members = (body: Node): Node[] =>
	body.namedChildren.flatMap((c) =>
		c.type === "enum_body_declarations" ? c.namedChildren : [c],
	);

/** The first word of a declaration after `@Override` and the like: the line to show in lists. */
function afterAnnotations(node: Node, modifiers: Node | undefined): Node {
	if (!modifiers) return node;
	const isAnnotation = (n: Node) => n.type.endsWith("annotation");
	return (
		modifiers.children.find((c) => !isAnnotation(c)) ??
		modifiers.nextSibling ??
		node
	);
}

/** `Store`, `Store<T>` → Store; `Store.Builder` as it is; arrays and int have no methods here. */
function typeName(node: Node | null | undefined): string {
	switch (node?.type) {
		case "type_identifier":
			return node.text;
		case "scoped_type_identifier":
			return node.namedChildren
				.map(typeName)
				.filter((name) => name !== UNKNOWN)
				.join(".");
		case "generic_type":
			return typeName(node.namedChildren[0]);
		default:
			return UNKNOWN;
	}
}

function importOf(node: Node): ExtractedImport {
	const path = node.namedChildren[0]?.text ?? "";
	const line = node.startPosition.row + 1;
	const last = path.slice(path.lastIndexOf(".") + 1);
	const isStatic = node.children.some((c) => c.type === "static");
	if (node.namedChildren.some((c) => c.type === "asterisk"))
		return {
			local: "",
			imported: isStatic ? "" : "*",
			source: isStatic ? path : `${path}.*`,
			line,
		};
	return {
		local: last,
		imported: last,
		source: isStatic ? path.slice(0, -last.length - 1) : path,
		line,
	};
}

/** `com.app.Store` → the only …/com/app/Store.java of the project; `com.app.*` → its package. */
export function javaResolver(paths: Set<string>) {
	const byName = new Map<string, string[]>();
	/** Package folder, as its last part → one file of each package that ends so. */
	const byFolder = new Map<string, Map<string, string>>();
	for (const path of paths) {
		if (!path.endsWith(".java")) continue;
		const name = posix.basename(path);
		byName.set(name, [...(byName.get(name) ?? []), path]);
		const folder = posix.basename(posix.dirname(path));
		const packages = byFolder.get(folder) ?? new Map();
		packages.set(javaPackage(path), path);
		byFolder.set(folder, packages);
	}
	const only = (found: string[]) =>
		found.length === 1 ? (found[0] ?? null) : null;
	const endsWith = (path: string, end: string) =>
		`/${path}`.endsWith(`/${end}`);
	return (_from: string, source: string): string | null => {
		const parts = source.split(".");
		if (parts.at(-1) === "*") {
			parts.pop();
			const dir = parts.join("/");
			const found = [...(byFolder.get(parts.at(-1) ?? "")?.values() ?? [])];
			return only(found.filter((path) => endsWith(posix.dirname(path), dir)));
		}
		// `com.app.Store.Builder` is in Store.java.
		for (; parts.length > 0; parts.pop()) {
			const file = `${parts.join("/")}.java`;
			const found = byName.get(`${parts.at(-1)}.java`) ?? [];
			const matching = found.filter((path) => endsWith(path, file));
			if (matching.length > 0) return only(matching);
		}
		return null;
	};
}
