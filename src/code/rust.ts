// Extracts the symbols, references and imports of one Rust file (tree-sitter grammar in
// assets/grammars, MIT). Modules written inside the file are read as part of it.
import { posix } from "node:path";
import type { Node } from "web-tree-sitter";
import { manifests, Scopes, UNKNOWN } from "./typed.js";
import {
	extractWith,
	type FileExtract,
	type LanguageProvider,
	type ReferenceKind,
	type SymbolKind,
	shortReceiver,
} from "./typescript.js";

export const rustProvider: LanguageProvider = {
	extensions: [".rs"],
	extract: (_path, text) =>
		extractWith("tree-sitter-rust.wasm", text, extractFrom),
	resolver: rustResolver,
	// A module sees the private names of the modules above it.
	importsPrivate: true,
};

const TYPES: Record<string, SymbolKind> = {
	struct_item: "struct",
	union_item: "struct",
	enum_item: "enum",
	trait_item: "trait",
	type_item: "type",
	macro_definition: "macro",
};

const BLOCKS = new Set([
	"function_item",
	"closure_expression",
	"block",
	"if_expression",
	"while_expression",
	"for_expression",
	"match_arm",
]);

/** `Arc<Store>` has the methods of Store. */
const POINTERS = new Set(["Box", "Rc", "Arc"]);

function extractFrom(root: Node): FileExtract {
	const result: FileExtract = { symbols: [], references: [], imports: [] };
	const scopes = new Scopes();
	/** Struct → field → type, for `self.store.get()`. */
	const fields = new Map<string, Map<string, string>>();
	/** Modules named in a path (`store::open()`), to import under that name. */
	const modules = new Map<string, { depth: number; line: number }>();
	/** `impl Trait for Type`: the type may come later in the file. */
	const impls: { type: string; trait: string; line: number }[] = [];
	const line = (node: Node) => node.startPosition.row + 1;
	/** The type of the `impl` or trait being read. */
	let owner = UNKNOWN;
	/** How many modules written in this file we are in. */
	let depth = 0;

	/** `a::b` → a::b, noted as a module to look for. */
	const moduleNamed = (parts: string[], at: Node) => {
		const name = parts.join("::");
		if (!modules.has(name)) modules.set(name, { depth, line: line(at) });
		return name;
	};
	/** `Store` → Store; `store::Store` → `store.Store`, Store in the module `store`. */
	const typeAt = (parts: string[], at: Node): string => {
		const name = parts.at(-1) ?? "";
		if (parts.length === 1) return name === "Self" ? owner : name;
		return `${moduleNamed(parts.slice(0, -1), at)}.${name}`;
	};
	const typeName = (node: Node | null | undefined): string => {
		switch (node?.type) {
			case "type_identifier":
			case "identifier":
			case "scoped_type_identifier":
			case "scoped_identifier": {
				const parts = pathParts(node);
				return parts.length > 0 ? typeAt(parts, node) : UNKNOWN;
			}
			case "generic_type": {
				const type = node.childForFieldName("type");
				const inner = node.childForFieldName("type_arguments");
				return POINTERS.has(type?.text ?? "")
					? typeName(inner?.namedChildren[0])
					: typeName(type);
			}
			case "reference_type":
				return typeName(node.childForFieldName("type"));
			case "dynamic_type":
			case "abstract_type":
				return typeName(node.childForFieldName("trait"));
			default:
				return UNKNOWN;
		}
	};

	const typeOf = (node: Node | null | undefined): string => {
		switch (node?.type) {
			case "self":
				return owner;
			case "identifier":
				return scopes.typeOf(node.text) ?? UNKNOWN;
			case "field_expression":
				return (
					fields
						.get(typeOf(node.childForFieldName("value")))
						?.get(node.childForFieldName("field")?.text ?? "") ?? UNKNOWN
				);
			case "struct_expression":
				return typeName(node.childForFieldName("name"));
			case "reference_expression":
				return typeOf(node.childForFieldName("value"));
			case "parenthesized_expression":
			case "try_expression":
			case "await_expression":
				return typeOf(node.namedChildren[0]);
			case "call_expression": {
				const target = node.childForFieldName("function");
				if (target?.type === "field_expression")
					return /^(unwrap|expect)$/.test(
						target.childForFieldName("field")?.text ?? "",
					)
						? typeOf(target.childForFieldName("value"))
						: UNKNOWN;
				// By convention `Store::new()` gives a Store (or a Result of one).
				const parts = target ? pathParts(target) : [];
				return /^(new|default)$/.test(parts.pop() ?? "") &&
					/^\p{Lu}/u.test(parts.at(-1) ?? "")
					? typeAt(parts, node)
					: UNKNOWN;
			}
			default:
				return UNKNOWN;
		}
	};

	const refer = (
		kind: ReferenceKind,
		type: string,
		from: number | null,
		at: number,
	) => {
		if (!type) return;
		const dot = type.lastIndexOf(".");
		result.references.push({
			kind,
			name: type.slice(dot + 1),
			receiver: dot < 0 ? null : type.slice(0, dot),
			from,
			line: at,
		});
	};
	/** `open()`, `store::open()`, `Store::open()`. */
	const callPath = (parts: string[], from: number | null, at: Node) => {
		const name = parts.at(-1);
		if (!name) return;
		const path = parts.slice(0, -1);
		const last = path.at(-1);
		const onType = last !== undefined && /^\p{Lu}/u.test(last);
		const hidden = last === undefined && scopes.typeOf(name) !== undefined;
		result.references.push({
			kind: "call",
			name,
			receiver:
				last === undefined
					? null
					: onType
						? path.join("::")
						: moduleNamed(path, at),
			type: onType ? typeAt(path, at) : hidden ? UNKNOWN : undefined,
			from,
			line: line(at),
		});
	};
	const callMethod = (
		name: string,
		object: Node,
		from: number | null,
		at: Node,
	) =>
		result.references.push({
			kind: "call",
			name,
			receiver: object.type === "token_tree" ? "…" : shortReceiver(object.text),
			// `x.clone()` on an Arc<Store> copies the Arc.
			type: name === "clone" ? UNKNOWN : typeOf(object),
			from,
			line: line(at),
		});

	/** Calls among the words given to a macro, which the grammar does not read as code. */
	const callsInMacro = (tree: Node, from: number | null) => {
		const words = tree.children;
		words.forEach((word, i) => {
			if (
				word.type !== "identifier" ||
				words[i + 1]?.type !== "token_tree" ||
				!words[i + 1]?.text.startsWith("(")
			)
				return;
			const parts = [word.text];
			let at = i - 1;
			for (; words[at]?.type === "::" && words[at - 1]; at -= 2)
				parts.unshift(words[at - 1]?.text ?? "");
			if (words[at]?.type !== ".") {
				if (parts.every((p) => /^\w+$/.test(p))) callPath(parts, from, word);
				return;
			}
			const object = words[at - 1];
			// Only `x.f()`: what comes before `a.x.f()` is not worth guessing.
			if (object && words[at - 2]?.type !== "." && words[at - 2]?.type !== "::")
				callMethod(word.text, object, from, word);
		});
	};

	/** The names a pattern binds, whose types are unknown unless given. */
	const bind = (pattern: Node | null, type = UNKNOWN) => {
		if (pattern?.type === "identifier") scopes.declare(pattern.text, type);
		else
			for (const name of pattern?.descendantsOfType([
				"identifier",
				"shorthand_field_identifier",
			]) ?? [])
				if (name && /^[\p{Ll}_]/u.test(name.text))
					scopes.declare(name.text, UNKNOWN);
	};

	const visitAll = (node: Node, from: number | null) => {
		for (const child of node.namedChildren) visit(child, from);
	};
	/** Reads the body of an `impl` or a trait, whose functions are methods of `type`. */
	const visitOwned = (node: Node, type: string, from: number | null) => {
		const before = owner;
		owner = type;
		visitAll(node, from);
		owner = before;
	};

	const visit = (node: Node, outer: number | null): void => {
		let from = outer;
		const name = node.childForFieldName("name")?.text ?? "";
		const container = node.parent?.parent;
		const isMethod =
			node.parent?.type === "declaration_list" &&
			(container?.type === "impl_item" || container?.type === "trait_item");
		const isPublic = (n: Node) =>
			n.namedChildren.some((c) => c.type === "visibility_modifier");
		const add = (kind: SymbolKind) =>
			result.symbols.push({
				name,
				kind,
				container: isMethod ? (owner.split(".").at(-1) ?? null) || null : null,
				startLine: line(node),
				endLine: node.endPosition.row + 1,
				// The methods of a trait are as public as the trait.
				exported:
					isPublic(node) ||
					(isMethod &&
						(container.type === "trait_item"
							? isPublic(container)
							: container.childForFieldName("trait") !== null)),
			}) - 1;

		const kind = TYPES[node.type];
		// `type Item = …` in an impl is part of it, not a type of the file.
		if (kind && !isMethod) from = add(kind);
		switch (node.type) {
			case "function_item":
			case "function_signature_item":
				from = add(isMethod ? "method" : "function");
				break;
			case "type_item":
				// `type Cache = Store<u8>` has the methods of Store.
				if (!isMethod)
					refer(
						"extends",
						typeName(node.childForFieldName("type")),
						from,
						line(node),
					);
				break;
			case "trait_item":
				for (const parent of node.childForFieldName("bounds")?.namedChildren ??
					[])
					refer("extends", typeName(parent), from, line(parent));
				visitOwned(node, name, from);
				return;
			case "impl_item": {
				const type = typeName(node.childForFieldName("type"));
				const trait = typeName(node.childForFieldName("trait"));
				if (trait) impls.push({ type, trait, line: line(node) });
				visitOwned(node, type, from);
				return;
			}
			case "macro_definition":
				return; // its body is a pattern, not code
			case "mod_item": {
				const body = node.childForFieldName("body");
				if (depth === 0 || body)
					result.imports.push({
						local: name,
						imported: "*",
						source: body ? "self" : `self::${name}`,
						line: line(node),
					});
				depth++;
				visitAll(node, from);
				depth--;
				return;
			}
			case "use_declaration": {
				const argument = node.childForFieldName("argument");
				if (argument)
					for (const use of usesOf(argument, [])) {
						const parts = inFile(use.parts, depth);
						const at = { local: use.local, line: line(node) };
						const last = parts.at(-1) ?? "";
						if (use.local && parts.length > 1)
							result.imports.push({
								...at,
								imported: last,
								source: parts.slice(0, -1).join("::"),
							});
						// `store` in `use crate::store` may be a module: the graph keeps this one if so.
						result.imports.push({
							...at,
							imported: use.local === "" && !use.all ? "" : "*",
							source: parts.join("::"),
						});
					}
				return;
			}
			case "call_expression": {
				let target = node.childForFieldName("function");
				if (target?.type === "generic_function")
					target = target.childForFieldName("function");
				const field = target?.childForFieldName("field");
				const object = target?.childForFieldName("value");
				if (target?.type === "field_expression") {
					if (field?.type === "field_identifier" && object)
						callMethod(field.text, object, from, field);
				} else if (target) callPath(pathParts(target), from, node);
				break;
			}
			case "struct_expression":
				refer(
					"new",
					typeName(node.childForFieldName("name")),
					from,
					line(node),
				);
				break;
			case "macro_invocation": {
				const macro = node.childForFieldName("macro");
				if (macro) callPath(pathParts(macro), from, node);
				break;
			}
			case "token_tree":
				callsInMacro(node, from);
		}
		const inside = () => {
			if (node.type === "for_expression")
				bind(node.childForFieldName("pattern"));
			visitAll(node, from);
		};
		if (BLOCKS.has(node.type)) scopes.within(inside);
		else inside();
		// After what is inside: in `let x = x.next()`, the second x is the one before.
		switch (node.type) {
			case "parameter":
				bind(
					node.childForFieldName("pattern"),
					typeName(node.childForFieldName("type")),
				);
				break;
			case "let_declaration": {
				const type = node.childForFieldName("type");
				bind(
					node.childForFieldName("pattern"),
					type ? typeName(type) : typeOf(node.childForFieldName("value")),
				);
				break;
			}
			case "let_condition":
				bind(node.childForFieldName("pattern"));
				break;
			case "match_pattern":
				bind(node);
				break;
			case "closure_parameters":
				for (const parameter of node.namedChildren)
					if (parameter.type !== "parameter") bind(parameter);
		}
	};

	for (const struct of root.descendantsOfType("struct_item")) {
		const types = new Map<string, string>();
		for (const field of struct?.childForFieldName("body")?.namedChildren ?? [])
			if (field.type === "field_declaration")
				types.set(
					field.childForFieldName("name")?.text ?? "",
					typeName(field.childForFieldName("type")),
				);
		fields.set(struct?.childForFieldName("name")?.text ?? "", types);
	}
	visit(root, null);

	for (const { type, trait, line } of impls) {
		const from = result.symbols.findIndex(
			(s) => s.name === type && s.kind !== "function" && s.kind !== "method",
		);
		refer("implements", trait, from < 0 ? null : from, line);
	}
	// `use crate::store;` then `store::cache::get()`: the module is crate::store::cache.
	const uses = new Map(
		result.imports
			.filter((i) => i.local && i.imported === "*")
			.map((i) => [i.local, i.source]),
	);
	for (const [name, { depth, line }] of modules) {
		if (uses.has(name)) continue;
		const [first = "", ...rest] = name.split("::");
		const start = uses.get(first);
		const parts = start ? [...start.split("::"), ...rest] : [first, ...rest];
		result.imports.push({
			local: name,
			imported: "*",
			source: (start ? parts : inFile(parts, depth)).join("::"),
			line,
		});
	}
	return result;
}

/** `a::b::<T>` → a, b. Empty for a shape without a plain path, such as `<T as Trait>`. */
function pathParts(node: Node): string[] {
	switch (node.type) {
		case "identifier":
		case "type_identifier":
		case "crate":
		case "self":
		case "super":
			return [node.text];
		case "generic_type":
		case "generic_type_with_turbofish": {
			const type = node.childForFieldName("type");
			return type ? pathParts(type) : [];
		}
		case "generic_function": {
			const target = node.childForFieldName("function");
			return target ? pathParts(target) : [];
		}
		case "scoped_identifier":
		case "scoped_type_identifier": {
			const path = node.childForFieldName("path");
			const before = path ? pathParts(path) : [];
			const name = node.childForFieldName("name")?.text;
			return before.length > 0 && name ? [...before, name] : [];
		}
		default:
			return [];
	}
}

/** The path as the file sees it: `super` in a module written in this file is the file itself. */
function inFile(parts: string[], depth: number): string[] {
	let left = depth;
	let at = 0;
	for (; left > 0 && parts[at] === "super"; at++) left--;
	const rest = parts.slice(at);
	return at > 0 && rest[0] !== "super" ? ["self", ...rest] : rest;
}

interface Use {
	parts: string[];
	/** The name it gets here, or "" (`use a::*`, `use Trait as _`). */
	local: string;
	all: boolean;
}

/** `use a::{b, c as d, e::*}` → each path it names. */
function usesOf(node: Node, before: string[]): Use[] {
	switch (node.type) {
		case "use_list":
			return node.namedChildren.flatMap((n) => usesOf(n, before));
		case "scoped_use_list": {
			const path = node.childForFieldName("path");
			const list = node.childForFieldName("list");
			const parts = path ? [...before, ...pathParts(path)] : before;
			return list ? usesOf(list, parts) : [];
		}
		case "use_wildcard": {
			const path = node.namedChildren[0];
			const parts = path ? [...before, ...pathParts(path)] : before;
			return parts.length > 0 ? [{ parts, local: "", all: true }] : [];
		}
		case "use_as_clause": {
			const path = node.childForFieldName("path");
			const alias = node.childForFieldName("alias")?.text ?? "_";
			const [use] = path ? usesOf(path, before) : [];
			return use ? [{ ...use, local: alias === "_" ? "" : alias }] : [];
		}
		default: {
			const own = pathParts(node);
			// `store::{self}` is store.
			const parts =
				node.type === "self" && before.length > 0
					? before
					: [...before, ...own];
			const local = parts.at(-1);
			return own.length > 0 && local ? [{ parts, local, all: false }] : [];
		}
	}
}

/** Follows a path from its crate, its module or another crate of the project, folder by folder. */
export function rustResolver(root: string, paths: Set<string>) {
	const crates = new Map<string, string>();
	for (const { dir, text } of manifests(root, paths, ".rs", "Cargo.toml")) {
		const name = /^\[package\][^[]*?^name\s*=\s*"([^"]+)"/ms.exec(text)?.[1];
		if (name) crates.set(name.replaceAll("-", "_"), posix.join(dir, "src"));
	}
	/** The file of the module whose submodules are in `dir`. */
	const fileOf = (dir: string) =>
		[`${dir}/mod.rs`, `${dir}.rs`, `${dir}/lib.rs`, `${dir}/main.rs`]
			.map((path) => posix.normalize(path))
			.find((path) => paths.has(path));
	const isRoot = (path: string) =>
		/(^|\/)(lib|main)\.rs$|(^|\/)(src\/bin|tests|examples|benches)\/[^/]+\.rs$/.test(
			path,
		);

	return (from: string, source: string): string | null => {
		const parts = source.split("::");
		const here =
			isRoot(from) || posix.basename(from) === "mod.rs"
				? posix.dirname(from)
				: from.slice(0, -".rs".length);
		let dir = here;
		const first = parts[0] ?? "";
		if (first === "crate") {
			if (!isRoot(from))
				while (
					!paths.has(posix.join(dir, "lib.rs")) &&
					!paths.has(posix.join(dir, "main.rs"))
				) {
					if (dir === ".") return null;
					dir = posix.dirname(dir);
				}
			parts.shift();
		} else if (first === "self" || first === "super") {
			if (first === "self") parts.shift();
			for (; parts[0] === "super"; parts.shift()) dir = posix.dirname(dir);
		} else if (!fileOf(posix.join(dir, first))) {
			const crate = crates.get(first);
			if (!crate) return null; // a library, or a name of this file
			dir = crate;
			parts.shift();
		}
		// The file itself, even beside another root (lib.rs and main.rs).
		if (parts.length === 0 && dir === here) return from;
		for (const part of parts) {
			dir = posix.join(dir, part);
			if (!fileOf(dir)) return null;
		}
		return fileOf(dir) ?? null;
	};
}
