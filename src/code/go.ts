// Extracts the symbols, references and imports of one Go file (tree-sitter grammar in
// assets/grammars, MIT).
import { posix } from "node:path";
import type { Node } from "web-tree-sitter";
import { manifests, Scopes, UNKNOWN } from "./typed.js";
import {
	extractWith,
	type FileExtract,
	type LanguageProvider,
	type ReferenceKind,
	shortReceiver,
} from "./typescript.js";

export const goProvider: LanguageProvider = {
	extensions: [".go"],
	extract: (_path, text) =>
		extractWith("tree-sitter-go.wasm", text, extractFrom),
	resolver: goResolver,
	// The files of a folder are one package: they see each other's names without an import.
	unit: (path) => `${posix.dirname(path)}/*.go`,
};

const BLOCKS = new Set([
	"function_declaration",
	"method_declaration",
	"func_literal",
	"block",
	"if_statement",
	"for_statement",
	"expression_switch_statement",
	"type_switch_statement",
	"expression_case",
	"type_case",
	"default_case",
	"communication_case",
]);

function extractFrom(root: Node): FileExtract {
	const result: FileExtract = { symbols: [], references: [], imports: [] };
	const scopes = new Scopes();
	/** Struct → field → type, for `s.store.Get()`. */
	const fields = new Map<string, Map<string, string>>();
	const line = (node: Node) => node.startPosition.row + 1;

	const typeOf = (node: Node | null | undefined): string => {
		switch (node?.type) {
			case "identifier":
				return scopes.typeOf(node.text) ?? UNKNOWN;
			case "selector_expression":
				return (
					fields
						.get(typeOf(node.childForFieldName("operand")))
						?.get(node.childForFieldName("field")?.text ?? "") ?? UNKNOWN
				);
			case "composite_literal":
			case "type_assertion_expression":
				return typeName(node.childForFieldName("type"));
			case "unary_expression": // &Server{}
				return typeOf(node.childForFieldName("operand"));
			case "parenthesized_expression":
				return typeOf(node.namedChildren[0]);
			default:
				return UNKNOWN;
		}
	};

	const refer = (
		kind: ReferenceKind,
		type: string,
		from: number | null,
		at: Node,
	) => {
		if (!type) return;
		const [name = "", receiver = null] = type.split(".").reverse();
		result.references.push({ kind, name, receiver, from, line: line(at) });
	};

	const call = (target: Node | null, from: number | null, at: Node): void => {
		switch (target?.type) {
			case "identifier": {
				// A variable that holds a function hides the function of the same name.
				const type =
					scopes.typeOf(target.text) === undefined ? undefined : UNKNOWN;
				result.references.push({
					kind: "call",
					name: target.text,
					receiver: null,
					type,
					from,
					line: line(at),
				});
				break;
			}
			case "selector_expression": {
				const object = target.childForFieldName("operand");
				const name = target.childForFieldName("field")?.text;
				if (!object || !name) return;
				// A name that is no variable of this file may be a package.
				const known =
					object.type !== "identifier" ||
					scopes.typeOf(object.text) !== undefined;
				result.references.push({
					kind: "call",
					name,
					receiver: shortReceiver(object.text),
					type: known ? typeOf(object) : undefined,
					from,
					line: line(target.childForFieldName("field") ?? at),
				});
				break;
			}
			case "index_expression": // Map[int](x)
				call(target.childForFieldName("operand"), from, at);
				break;
			case "parenthesized_expression":
				call(target.namedChildren[0] ?? null, from, at);
		}
	};

	/** The variables this node adds to its block; called once what is inside it has been read. */
	const declare = (node: Node) => {
		switch (node.type) {
			case "parameter_declaration":
			case "variadic_parameter_declaration":
			case "var_spec":
			case "const_spec": {
				const type = node.childForFieldName("type");
				const values = node.childForFieldName("value")?.namedChildren ?? [];
				node.childrenForFieldName("name").forEach((name, i) => {
					const one = node.type !== "variadic_parameter_declaration";
					scopes.declare(
						name?.text,
						type ? (one ? typeName(type) : UNKNOWN) : typeOf(values[i]),
					);
				});
				break;
			}
			case "short_var_declaration":
			case "range_clause":
			case "receive_statement": {
				const right = node.childForFieldName("right");
				const values = node.type === "short_var_declaration" ? right : null;
				node.childForFieldName("left")?.namedChildren.forEach((name, i) => {
					if (name.type === "identifier")
						scopes.declare(name.text, typeOf(values?.namedChildren[i]));
				});
			}
		}
	};

	const visit = (node: Node, outer: number | null): void => {
		let from = outer;
		const nameNode = node.childForFieldName("name");
		const add = (
			kind: FileExtract["symbols"][number]["kind"],
			container: string | null,
			name = nameNode?.text ?? "",
		) =>
			result.symbols.push({
				name,
				kind,
				container,
				startLine: line(node),
				endLine: node.endPosition.row + 1,
				exported: /^\p{Lu}/u.test(name),
			}) - 1;
		switch (node.type) {
			case "function_declaration":
				from = add("function", null);
				break;
			case "method_declaration": {
				const receiver = node.childForFieldName("receiver")?.namedChildren[0];
				from = add(
					"method",
					typeName(receiver?.childForFieldName("type")) || null,
				);
				break;
			}
			case "type_spec":
			case "type_alias": {
				// A type declared in a function is only seen there.
				if (outer !== null) break;
				const type = node.childForFieldName("type");
				from = add(
					type?.type === "struct_type"
						? "struct"
						: type?.type === "interface_type"
							? "interface"
							: "type",
					null,
				);
				// `type Cache = Store` has the methods of Store; `type Cache Store` has none.
				if (node.type === "type_alias")
					refer("extends", typeName(type), from, node);
				for (const part of type?.namedChildren ?? [])
					if (part.type === "method_elem")
						// The methods of an interface, for calls on a variable of its type.
						result.symbols.push({
							name: part.childForFieldName("name")?.text ?? "",
							kind: "method",
							container: nameNode?.text ?? null,
							startLine: line(part),
							endLine: part.endPosition.row + 1,
							exported: /^\p{Lu}/u.test(part.text),
						});
					else if (part.type === "type_elem" && part.namedChildCount === 1)
						refer("extends", typeName(part.namedChildren[0]), from, part);
					else if (part.type === "field_declaration_list")
						// A field without a name gives its methods to the struct.
						for (const field of part.namedChildren)
							if (
								field.type === "field_declaration" &&
								!field.childForFieldName("name")
							)
								refer(
									"extends",
									typeName(field.childForFieldName("type")),
									from,
									field,
								);
				break;
			}
			case "call_expression":
				call(node.childForFieldName("function"), from, node);
				break;
			case "type_conversion_expression":
				// `Open[int](3)` is read as a conversion.
				refer("call", typeName(node.childForFieldName("type")), from, node);
				break;
			case "composite_literal":
				refer("new", typeName(node.childForFieldName("type")), from, node);
				break;
			case "import_spec":
				result.imports.push(importOf(node));
				return;
		}
		const inside = () => {
			const alias =
				node.type === "type_case"
					? node.parent?.childForFieldName("alias")?.text
					: undefined;
			const types = alias ? node.childrenForFieldName("type") : [];
			if (alias)
				scopes.declare(
					alias,
					types.length === 1 ? typeName(types[0]) : UNKNOWN,
				);
			for (const child of node.namedChildren) visit(child, from);
		};
		if (BLOCKS.has(node.type)) scopes.within(inside);
		else inside();
		declare(node);
	};

	// The variables and structs of the file first: functions use them before they are declared.
	for (const top of root.namedChildren) {
		if (top.type === "var_declaration" || top.type === "const_declaration")
			for (const spec of top.descendantsOfType(["var_spec", "const_spec"]))
				if (spec) declareTop(spec);
		if (top.type === "type_declaration")
			for (const spec of top.namedChildren) {
				const list = spec.childForFieldName("type")?.namedChildren[0];
				if (list?.type !== "field_declaration_list") continue;
				const types = new Map<string, string>();
				for (const field of list.namedChildren) {
					const type = typeName(field.childForFieldName("type"));
					const names = field.childrenForFieldName("name");
					for (const name of names) if (name) types.set(name.text, type);
					// An embedded field is named after its type.
					if (names.length === 0) types.set(type.split(".").at(-1) ?? "", type);
				}
				fields.set(spec.childForFieldName("name")?.text ?? "", types);
			}
	}
	function declareTop(spec: Node) {
		// Not the variables of a function given as a value.
		let parent = spec.parent;
		while (parent && parent.type !== "func_literal") parent = parent.parent;
		if (!parent) declare(spec);
	}
	visit(root, null);
	return result;
}

/** `Store`, `*Store`, `Store[int]` → Store; `store.Store` → store.Store; others have no name. */
function typeName(node: Node | null | undefined): string {
	switch (node?.type) {
		case "type_identifier":
			return node.text;
		case "qualified_type":
			return `${node.childForFieldName("package")?.text}.${node.childForFieldName("name")?.text}`;
		case "generic_type":
			return typeName(node.childForFieldName("type"));
		case "pointer_type":
		case "parenthesized_type":
			return typeName(node.namedChildren[0]);
		default:
			return UNKNOWN;
	}
}

function importOf(node: Node): FileExtract["imports"][number] {
	const source = node.childForFieldName("path")?.text.slice(1, -1) ?? "";
	const alias = node.childForFieldName("name")?.text;
	// shortcut: a package is taken to be named after its folder (`/v2` aside), read its
	// `package` line if projects with other names turn out to be common.
	const parts = source.split("/");
	const last = /^v\d+$/.test(parts.at(-1) ?? "") ? parts.at(-2) : parts.at(-1);
	return {
		local: alias === "." || alias === "_" ? "" : (alias ?? last ?? source),
		imported: alias === "_" ? "" : "*",
		source,
		line: node.startPosition.row + 1,
	};
}

/** Follows an import through the `module` line of the project's go.mod files. */
export function goResolver(root: string, paths: Set<string>) {
	const modules = manifests(root, paths, ".go", "go.mod")
		.map(({ dir, text }) => ({
			dir,
			name: /^module\s+"?([^\s"]+)/m.exec(text)?.[1],
		}))
		.sort((a, b) => (b.name?.length ?? 0) - (a.name?.length ?? 0));
	/** One file of each package stands for all of them. */
	const packages = new Map<string, string>();
	for (const path of paths)
		if (path.endsWith(".go") && !path.endsWith("_test.go"))
			packages.set(posix.dirname(path), path);
	return (_from: string, source: string): string | null => {
		const module = modules.find(
			(m) => source === m.name || source.startsWith(`${m.name}/`),
		);
		if (!module?.name) return null;
		const dir = posix.join(module.dir, source.slice(module.name.length));
		return packages.get(dir) ?? null;
	};
}
