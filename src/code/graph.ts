// Code graph: the symbols of a repository (functions, classes, methods…) and the links between
// them (calls, `new`, extends, implements), kept in SQLite. Re-indexing only reads the files
// whose size or date changed. Links are resolved when the target is certain; otherwise they
// stay "unresolved", never guessed.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { columnsOf, openDatabase, transaction } from "../core/database.js";
import { errorMessage } from "../core/errors.js";
import { insideProject, isInside, realPath } from "../core/project.js";
import { goProvider } from "./go.js";
import { javaProvider } from "./java.js";
import { pythonProvider } from "./python.js";
import { rustProvider } from "./rust.js";
import {
	type FileExtract,
	type LanguageProvider,
	typescriptProvider,
} from "./typescript.js";

const PROVIDERS: LanguageProvider[] = [
	typescriptProvider,
	pythonProvider,
	goProvider,
	rustProvider,
	javaProvider,
];
/** Larger files are usually generated or minified: their symbols are noise. */
const MAX_FILE_BYTES = 1_000_000;
const MAX_FILES = 50_000;
/**
 * Files read and parsed before they are written to the database together: only this many are
 * kept in memory, and one write for many files is much faster than one per file.
 */
const WRITE_BATCH = 200;
/** References resolved per round: the others stay in the database meanwhile. */
const RESOLVE_PAGE = 5_000;
/** Folders never worth indexing when the repository is not a git checkout. */
const SKIPPED_DIRS = new Set([
	"node_modules",
	".git",
	"dist",
	"build",
	"out",
	"coverage",
]);

const SCHEMA = `
CREATE TABLE IF NOT EXISTS code_roots (
	root TEXT PRIMARY KEY,
	indexed_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS code_files (
	id INTEGER PRIMARY KEY,
	root TEXT NOT NULL,
	path TEXT NOT NULL,
	size INTEGER NOT NULL,
	mtime REAL NOT NULL,
	hash TEXT NOT NULL,
	UNIQUE (root, path)
);
CREATE TABLE IF NOT EXISTS code_symbols (
	id INTEGER PRIMARY KEY,
	file_id INTEGER NOT NULL REFERENCES code_files ON DELETE CASCADE,
	name TEXT NOT NULL,
	kind TEXT NOT NULL,
	container TEXT,
	start_line INTEGER NOT NULL,
	end_line INTEGER NOT NULL,
	exported INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS code_symbols_name ON code_symbols (name);
CREATE TABLE IF NOT EXISTS code_refs (
	id INTEGER PRIMARY KEY,
	file_id INTEGER NOT NULL REFERENCES code_files ON DELETE CASCADE,
	from_symbol INTEGER REFERENCES code_symbols ON DELETE CASCADE,
	kind TEXT NOT NULL,
	name TEXT NOT NULL,
	receiver TEXT,
	line INTEGER NOT NULL,
	to_symbol INTEGER,
	on_type TEXT
);
CREATE INDEX IF NOT EXISTS code_refs_to ON code_refs (to_symbol);
CREATE INDEX IF NOT EXISTS code_refs_from ON code_refs (from_symbol);
CREATE INDEX IF NOT EXISTS code_refs_name ON code_refs (name);
CREATE TABLE IF NOT EXISTS code_imports (
	file_id INTEGER NOT NULL REFERENCES code_files ON DELETE CASCADE,
	local TEXT NOT NULL,
	imported TEXT NOT NULL,
	source TEXT NOT NULL,
	line INTEGER NOT NULL,
	target_path TEXT
);
`;

/** SymbolRow, to complete with a WHERE. */
const SYMBOL_ROWS = `SELECT s.id, f.path, s.name, s.kind, s.container, s.start_line, s.end_line, s.exported
	FROM code_symbols s JOIN code_files f ON f.id = s.file_id`;

/** How many uses of a name could not be linked to a symbol; parameters: root, name. */
const UNLINKED_USES = `SELECT count(*) AS n FROM code_refs r JOIN code_files f ON f.id = r.file_id
	WHERE f.root = ? AND r.name = ? AND r.to_symbol IS NULL`;

export interface IndexReport {
	files: number;
	changed: number;
	removed: number;
	ms: number;
}

/** A file read and parsed, waiting to be written. */
interface Parsed {
	path: string;
	oldId: number | undefined;
	stat: { size: number; mtimeMs: number };
	hash: string;
	extract: FileExtract;
}

export interface SymbolRow {
	id: number;
	path: string;
	name: string;
	kind: string;
	container: string | null;
	start_line: number;
	end_line: number;
	exported: number;
}

/** An indexed project, with when it was last brought up to date. */
interface ProjectRow {
	root: string;
	indexedAt: number;
	files: number;
	symbols: number;
}

/** What a file imports. */
interface FileImports {
	/** By its name in the file; no target: outside the repository. */
	named: Map<string, { imported: string; target: string | null }>;
	/** Files whose every name is imported (`use a::*`). */
	all: string[];
}

const unitOf = (path: string) => providerFor(path)?.unit?.(path) ?? path;

const isType = (s: SymbolRow) => s.kind !== "function" && s.kind !== "method";

/** True when `inner` is written inside `outer`. */
const holds = (
	outer: SymbolRow,
	inner: { path: string; start_line: number; end_line: number },
) =>
	outer.path === inner.path &&
	outer.start_line <= inner.start_line &&
	outer.end_line >= inner.end_line;

/** Which symbols a name can mean, seen from a file. Several answers: it is not certain. */
class Names {
	readonly #inFile: Map<string, SymbolRow[]>;
	readonly #inUnit: Map<string, SymbolRow[]>;
	readonly #imports: Map<string, FileImports>;
	/** Type → the ones it extends or implements, once those links are resolved. */
	readonly #parents = new Map<number, SymbolRow[]>();
	/** Type and method name → methods. */
	readonly #methods = new Map<string, SymbolRow[]>();

	constructor(symbols: SymbolRow[], imports: Map<string, FileImports>) {
		this.#inFile = Map.groupBy(symbols, (s) => `${s.path}\0${s.name}`);
		this.#inUnit = Map.groupBy(symbols, (s) => `${unitOf(s.path)}\0${s.name}`);
		this.#imports = imports;
		for (const s of symbols) {
			if (s.kind !== "method" || !s.container) continue;
			const owner = this.type(s.path, s.container, s.start_line);
			if (!owner) continue;
			const key = `${owner.id}\0${s.name}`;
			const same = this.#methods.get(key);
			if (same) same.push(s);
			else this.#methods.set(key, [s]);
		}
	}

	addParent(type: number, parent: SymbolRow): void {
		this.#parents.set(type, [...(this.#parents.get(type) ?? []), parent]);
	}

	/** Functions and types a bare `name` can mean: of the file, imported, or of its package. */
	seenFrom(path: string, name: string): SymbolRow[] {
		const own = this.#declared(this.#inFile, path, name);
		if (own.length > 0) return own;
		const imports = this.#imports.get(path);
		const named = imports?.named.get(name);
		if (named) return this.#imported(named, new Set());
		const near = this.#declared(this.#inUnit, unitOf(path), name);
		if (near.length > 0) return near;
		return this.#fromAll(imports, name, new Set());
	}

	/** `name` in the module or package imported as `namespace`. */
	inNamespace(path: string, namespace: string, name: string): SymbolRow[] {
		const module = this.#imports.get(path)?.named.get(namespace);
		return module?.target && module.imported === "*"
			? this.#fromModule(module.target, name, new Set())
			: [];
	}

	/** The types called `type`: `Store`, `store.Store` in a package, `Store.Builder` in a class. */
	types(path: string, type: string): SymbolRow[] {
		const dot = type.lastIndexOf(".");
		if (dot < 0) return this.seenFrom(path, type).filter(isType);
		const before = type.slice(0, dot);
		const name = type.slice(dot + 1);
		const inside = this.inNamespace(path, before, name);
		if (inside.length > 0) return inside.filter(isType);
		const [outer, ...others] = this.types(path, before);
		if (!outer || others.length > 0) return [];
		return this.#declared(this.#inFile, outer.path, name).filter(
			(s) => isType(s) && holds(outer, s),
		);
	}

	/** The one type `type` means at this line; among several, the class around the line. */
	type(path: string, type: string, line: number): SymbolRow | undefined {
		const found = this.types(path, type);
		if (found.length < 2) return found[0];
		const at = { path, start_line: line, end_line: line };
		// TypeScript lets a class and an interface share a name: the class has the methods.
		const classes = found.filter((s) => s.kind === "class");
		return (
			found.findLast((s) => holds(s, at)) ??
			(classes.length === 1 ? classes[0] : undefined)
		);
	}

	/** Methods called `name` of a type, else of its nearest parents. */
	methods(type: SymbolRow | undefined, name: string): SymbolRow[] {
		const seen = new Set<number>();
		let level = type ? [type] : [];
		while (level.length > 0) {
			for (const t of level) {
				seen.add(t.id);
				const found = this.#methods.get(`${t.id}\0${name}`);
				if (found) return found;
			}
			level = level
				.flatMap((t) => this.#parents.get(t.id) ?? [])
				.filter((t) => !seen.has(t.id));
		}
		return [];
	}

	#declared(where: Map<string, SymbolRow[]>, place: string, name: string) {
		const found = where.get(`${place}\0${name}`) ?? [];
		return found.filter((s) => s.kind !== "method");
	}

	#imported(
		{ imported, target }: { imported: string; target: string | null },
		seen: Set<string>,
	): SymbolRow[] {
		if (!target || imported === "*" || imported === "default") return [];
		const found = this.#fromModule(target, imported, seen);
		if (found.length > 0) return found;
		// `import static com.app.Util.max`
		const same = this.#inFile.get(`${target}\0${imported}`) ?? [];
		return same.filter((s) => s.exported);
	}

	/** What `name` means in the file `target`, for one that imports it; follows what it re-exports. */
	#fromModule(target: string, name: string, seen: Set<string>): SymbolRow[] {
		if (seen.has(target)) return [];
		seen.add(target);
		const visible = (s: SymbolRow) =>
			s.exported || providerFor(target)?.importsPrivate;
		const own = this.#declared(this.#inFile, target, name).filter(visible);
		if (own.length > 0) return own;
		const near = this.#declared(this.#inUnit, unitOf(target), name);
		if (near.some(visible)) return near.filter(visible);
		const imports = this.#imports.get(target);
		const named = imports?.named.get(name);
		return named
			? this.#imported(named, seen)
			: this.#fromAll(imports, name, seen);
	}

	#fromAll(imports: FileImports | undefined, name: string, seen: Set<string>) {
		const found = (imports?.all ?? []).flatMap((target) =>
			this.#fromModule(target, name, seen),
		);
		return [...new Set(found)];
	}
}

export class CodeGraph {
	readonly #db: DatabaseSync;

	/** @param path SQLite file (the search index file is fine), or ":memory:". */
	constructor(path: string) {
		this.#db = openDatabase(path, (db) => {
			db.exec(SCHEMA);
			// Databases from before v0.9.8.
			if (!columnsOf(db, "code_refs").includes("on_type"))
				db.exec("ALTER TABLE code_refs ADD COLUMN on_type TEXT");
		});
	}

	/** Brings the graph of the repository at `root` up to date. */
	async index(root: string): Promise<IndexReport> {
		const started = Date.now();
		const db = this.#db;
		const files = listSourceFiles(root);
		const known = new Map(
			(
				db
					.prepare(
						"SELECT id, path, size, mtime FROM code_files WHERE root = ?",
					)
					.all(root) as {
					id: number;
					path: string;
					size: number;
					mtime: number;
				}[]
			).map((f) => [f.path, f]),
		);

		let changed = 0;
		let parsed: Parsed[] = [];
		const realRoot = realPath(root);
		for (const path of files) {
			const full = join(root, path);
			// git lists links too: one that leaves the project is not part of it.
			if (!isInside(realPath(full), realRoot)) continue;
			let stat: ReturnType<typeof statSync>;
			try {
				stat = statSync(full);
			} catch {
				continue;
			}
			const old = known.get(path);
			known.delete(path);
			if (old && old.size === stat.size && old.mtime === stat.mtimeMs) continue;
			if (stat.size > MAX_FILE_BYTES) continue;
			const text = readFileSync(full, "utf8");
			const hash = createHash("sha1").update(text).digest("hex");
			const provider = providerFor(path);
			if (!provider) continue;
			const extract = await provider.extract(path, text);
			changed++;
			parsed.push({ path, oldId: old?.id, stat, hash, extract });
			if (parsed.length >= WRITE_BATCH) {
				this.#write(root, parsed);
				parsed = [];
			}
		}
		this.#write(root, parsed);

		// Files that disappeared.
		for (const gone of known.values())
			db.prepare("DELETE FROM code_files WHERE id = ?").run(gone.id);
		if (changed > 0 || known.size > 0) this.#resolve(root);
		db.prepare(
			"INSERT INTO code_roots (root, indexed_at) VALUES (?, ?) ON CONFLICT (root) DO UPDATE SET indexed_at = excluded.indexed_at",
		).run(root, Date.now());
		return {
			files: files.length,
			changed,
			removed: known.size,
			ms: Date.now() - started,
		};
	}

	/** Writes parsed files, replacing their old version, in one transaction. */
	#write(root: string, parsed: Parsed[]): void {
		if (parsed.length === 0) return;
		const db = this.#db;
		const removeFile = db.prepare("DELETE FROM code_files WHERE id = ?");
		const insertFile = db.prepare(
			"INSERT INTO code_files (root, path, size, mtime, hash) VALUES (?, ?, ?, ?, ?)",
		);
		const insertSymbol = db.prepare(
			"INSERT INTO code_symbols (file_id, name, kind, container, start_line, end_line, exported) VALUES (?, ?, ?, ?, ?, ?, ?)",
		);
		const insertRef = db.prepare(
			"INSERT INTO code_refs (file_id, from_symbol, kind, name, receiver, line, on_type) VALUES (?, ?, ?, ?, ?, ?, ?)",
		);
		const insertImport = db.prepare(
			"INSERT INTO code_imports (file_id, local, imported, source, line) VALUES (?, ?, ?, ?, ?)",
		);
		transaction(db, () => {
			for (const { path, oldId, stat, hash, extract } of parsed) {
				if (oldId !== undefined) removeFile.run(oldId);
				const { lastInsertRowid: fileId } = insertFile.run(
					root,
					path,
					stat.size,
					stat.mtimeMs,
					hash,
				);
				const ids = extract.symbols.map(
					(s) =>
						insertSymbol.run(
							fileId,
							s.name,
							s.kind,
							s.container,
							s.startLine,
							s.endLine,
							s.exported ? 1 : 0,
						).lastInsertRowid,
				);
				for (const r of extract.references)
					insertRef.run(
						fileId,
						r.from === null ? null : (ids[r.from] ?? null),
						r.kind,
						r.name,
						r.receiver,
						r.line,
						r.type ?? null,
					);
				for (const i of extract.imports)
					insertImport.run(fileId, i.local, i.imported, i.source, i.line);
			}
		});
	}

	/**
	 * Links each reference to the symbol it names, when that is certain: a name the file sees, or
	 * a method of a type that is known. Everything is recomputed, since the ids of a re-indexed
	 * file change.
	 */
	#resolve(root: string): void {
		const db = this.#db;
		const files = db
			.prepare("SELECT id, path FROM code_files WHERE root = ?")
			.all(root) as { id: number; path: string }[];
		const symbols = db
			.prepare(`${SYMBOL_ROWS} WHERE f.root = ?`)
			.all(root) as unknown as SymbolRow[];

		transaction(db, () => {
			const names = new Names(
				symbols,
				this.#importedNames(root, new Set(files.map((f) => f.path))),
			);
			const byId = new Map(symbols.map((s) => [s.id, s]));

			// A page of references at a time, parents first: `this.x()` needs the parent classes
			// to look into.
			const page = db.prepare(
				"SELECT r.id, r.kind, f.path, r.from_symbol, r.name, r.receiver, r.line, r.on_type FROM code_refs r JOIN code_files f ON f.id = r.file_id WHERE f.root = ? AND (r.kind IN ('extends', 'implements')) = ? AND r.id > ? ORDER BY r.id LIMIT ?",
			);
			function* refs() {
				for (const parentsFirst of [1, 0]) {
					let after = 0;
					for (;;) {
						const rows = page.all(root, parentsFirst, after, RESOLVE_PAGE) as {
							id: number;
							kind: string;
							path: string;
							from_symbol: number | null;
							name: string;
							receiver: string | null;
							line: number;
							on_type: string | null;
						}[];
						yield* rows;
						if (rows.length < RESOLVE_PAGE) break;
						after = (rows.at(-1) as { id: number }).id;
					}
				}
			}
			const setTo = db.prepare(
				"UPDATE code_refs SET to_symbol = ? WHERE id = ?",
			);
			for (const r of refs()) {
				let candidates: SymbolRow[] = [];
				const from = r.from_symbol === null ? null : byId.get(r.from_symbol);
				const onSelf = r.receiver === "this" || r.receiver === "self";
				const types = r.on_type ?? (onSelf ? (from?.container ?? "") : null);
				for (const type of (types ?? "").split(" ").filter(Boolean)) {
					candidates = names.methods(names.type(r.path, type, r.line), r.name);
					if (candidates.length > 0) break;
				}
				if (r.receiver === null) {
					if (candidates.length === 0 && types !== "")
						candidates = names.seenFrom(r.path, r.name);
				} else if (types === null)
					candidates =
						r.kind === "call"
							? names.inNamespace(r.path, r.receiver, r.name)
							: names.types(r.path, `${r.receiver}.${r.name}`);
				const target = candidates.length === 1 ? candidates[0] : undefined;
				setTo.run(target?.id ?? null, r.id);
				if (
					(r.kind === "extends" || r.kind === "implements") &&
					target &&
					r.from_symbol !== null
				)
					names.addParent(r.from_symbol, target);
			}
		});
	}

	/** Finds the file of the repository each import points to; the imports of each file. */
	#importedNames(root: string, paths: Set<string>): Map<string, FileImports> {
		const rows = this.#db
			.prepare(
				"SELECT i.rowid AS id, f.path, i.local, i.imported, i.source FROM code_imports i JOIN code_files f ON f.id = i.file_id WHERE f.root = ? ORDER BY i.rowid",
			)
			.all(root) as {
			id: number;
			path: string;
			local: string;
			imported: string;
			source: string;
		}[];
		const setTarget = this.#db.prepare(
			"UPDATE code_imports SET target_path = ? WHERE rowid = ?",
		);
		const resolvers = new Map<
			LanguageProvider,
			ReturnType<LanguageProvider["resolver"]>
		>();
		const byFile = new Map<string, FileImports>();
		for (const i of rows) {
			const provider = providerFor(i.path);
			if (!provider) continue;
			const resolve = resolvers.get(provider) ?? provider.resolver(root, paths);
			resolvers.set(provider, resolve);
			const target = resolve(i.path, i.source);
			setTarget.run(target, i.id);
			const found: FileImports = byFile.get(i.path) ?? {
				named: new Map(),
				all: [],
			};
			byFile.set(i.path, found);
			// One that leads nowhere counts too: `List` of a library is not the `List` next door.
			if (i.local && (target || !found.named.has(i.local)))
				found.named.set(i.local, { imported: i.imported, target });
			else if (!i.local && i.imported === "*" && target) found.all.push(target);
		}
		return byFile;
	}

	/**
	 * What to know of each symbol (`name`, `Class.method` or `file:name`) or file named in `query`,
	 * separated by spaces, as short text: the code, users and callees of a symbol, the outline of a file.
	 */
	context(
		root: string,
		query: string,
		/** May the code of this file be shown? (Protect rules) */
		readable: (path: string) => boolean = () => true,
		limit = 20,
	): string {
		const names = [...new Set(query.split(/[\s,]+/).filter(Boolean))];
		// A name that several files declare is looked for first in the files of the same question.
		const files = names
			.filter(providerFor)
			.flatMap((name) => this.#filesNamed(root, name));
		const answers = names
			.slice(0, MAX_NAMES)
			.map(
				(name) =>
					this.#outline(root, name, readable) ??
					this.#symbolContext(root, name, files, readable, limit),
			);
		if (names.length > MAX_NAMES)
			answers.push(`Ask again for: ${names.slice(MAX_NAMES).join(" ")}`);
		return answers.join("\n\n---\n");
	}

	#symbolContext(
		root: string,
		name: string,
		files: string[],
		readable: (path: string) => boolean,
		limit: number,
	): string {
		const all = this.#lookup(root, name);
		if (typeof all === "string")
			return this.#constant(root, name, readable) ?? all;
		const near = all.filter((s) => files.includes(s.path));
		const matches = near.length > 0 ? near : all;
		const [only] = matches;
		const lines = matches.reduce((n, s) => n + s.end_line - s.start_line, 0);
		const sections =
			matches.length === 1 || lines < MAX_CODE_LINES
				? matches.map((s) => this.#withCode(root, s, readable, limit))
				: [listed(matches)];
		if (matches.length > 1)
			sections.unshift(`${matches.length} symbols are named "${name}".`);
		if (matches.length < all.length)
			sections.push(
				`${all.length - matches.length} other files or classes have a "${name}": not shown.`,
			);
		if (only && lines >= MAX_CODE_LINES && matches.length > 1)
			sections.push(
				`Give file:name for one of them, for example ${only.path}:${fullName(only.container, only.name)}.`,
			);
		return sections.join("\n\n");
	}

	/** A symbol with its code; for a class too long to show, what it holds. */
	#withCode(
		root: string,
		s: SymbolRow,
		readable: (path: string) => boolean,
		limit: number,
	): string {
		if (!readable(s.path)) return this.#describe(root, s, limit, false);
		let about = this.#describe(root, s, limit, true);
		// Go and Rust write the methods of a type outside of it.
		const methods = this.#methodsOutside(root, s);
		if (methods.length > 0) about += `\nMethods:\n${methods.join("\n")}`;
		if (s.kind === "class" && s.end_line - s.start_line >= MAX_CODE_LINES)
			return [
				about,
				"Holds (give Class.method for its code):",
				...this.#symbolLines(root, s.path, s.start_line + 1, s.end_line),
			].join("\n");
		const code = codeOf(s, root);
		const constants = this.#constants(root, s, code, readable);
		return [about, ...constants, code].join("\n");
	}

	/** One line for each method of a type that is declared outside of it, in the same file or package. */
	#methodsOutside(root: string, type: SymbolRow): string[] {
		if (type.kind === "function" || type.kind === "method") return [];
		const methods = this.#db
			.prepare(
				`${SYMBOL_ROWS} WHERE f.root = ? AND s.kind = 'method' AND s.container = ? ORDER BY f.path, s.start_line`,
			)
			.all(root, type.name) as unknown as SymbolRow[];
		return methods
			.filter((m) => unitOf(m.path) === unitOf(type.path) && !holds(type, m))
			.filter((m) => /\.(go|rs)$/.test(m.path))
			.map((m) => `  ${describeShort(m)}`);
	}

	/** A constant that a file of the project exports, with its value. */
	#constant(
		root: string,
		name: string,
		readable: (path: string) => boolean,
	): string | undefined {
		const paths = this.#db
			.prepare(
				`SELECT DISTINCT i.target_path AS path FROM code_imports i JOIN code_files f ON f.id = i.file_id
				WHERE f.root = ? AND i.imported = ? AND i.target_path IS NOT NULL`,
			)
			.all(root, name)
			.map((row) => String(row.path))
			.filter(readable);
		const found = paths.flatMap((path) => {
			const lines = linesOf(path, root);
			const at = lines.findIndex((line) => CONSTANT.exec(line)?.[1] === name);
			if (at < 0) return [];
			// Up to the line that closes the value: the next one that is not indented.
			const length = /[[({`]$/.test(lines[at] ?? "")
				? lines.slice(at + 1).findIndex((line) => /^\S/.test(line)) + 2
				: 2;
			const value = lines.slice(at, at + Math.min(length, MAX_CONSTANT_LINES));
			return [`constant ${name} — ${path}:${at + 1}\n${value.join("\n")}`];
		});
		return found.length > 0 ? found.join("\n\n") : undefined;
	}

	/** The files a path or the end of one names; the exact path alone when there is one. */
	#filesNamed(root: string, name: string): string[] {
		const paths = this.#db
			.prepare("SELECT path FROM code_files WHERE root = ? ORDER BY path")
			.all(root)
			.map((row) => String(row.path));
		return paths.includes(name)
			? [name]
			: paths.filter((path) => path.endsWith(`/${name}`));
	}

	/** One line for each symbol declared between two lines of a file. */
	#symbolLines(
		root: string,
		path: string,
		from = 1,
		to = Number.MAX_SAFE_INTEGER,
	): string[] {
		const lines = linesOf(path, root);
		const symbols = this.#db
			.prepare(
				`${SYMBOL_ROWS} WHERE f.root = ? AND f.path = ? ORDER BY s.start_line, s.end_line DESC`,
			)
			.all(root, path) as unknown as SymbolRow[];
		const constants = lines.flatMap((line, i) =>
			CONSTANT.test(line) && !symbols.some((s) => s.start_line === i + 1)
				? [{ start_line: i + 1, end_line: i + 1, container: null }]
				: [],
		);
		return [...symbols, ...constants]
			.filter((s) => s.start_line >= from && s.start_line <= to)
			.sort((a, b) => a.start_line - b.start_line)
			.map(
				(s) =>
					`  ${s.container ? "  " : ""}${s.start_line}-${s.end_line} ${firstLine(lines, s.start_line - 1)}`,
			);
	}

	/** A short file whole; the symbols of a longer one, with the line that declares each. Undefined: not a file of the graph. */
	#outline(
		root: string,
		name: string,
		readable: (path: string) => boolean,
	): string | undefined {
		if (!providerFor(name)) return undefined;
		const paths = this.#filesNamed(root, name);
		const [path] = paths;
		if (path === undefined) return undefined;
		if (paths.length > 1)
			return `${paths.length} files are named "${name}":\n${paths.map((p) => `  ${p}`).join("\n")}`;
		if (!readable(path)) return `${path} is protected: ask the user.`;
		const lines = linesOf(path, root);
		const text = lines.join("\n");
		// A minified file has few lines, but long ones.
		if (lines.length <= MAX_CODE_LINES && text.length < 100 * MAX_CODE_LINES)
			return `${path}, the whole file:\n${text}`;
		return [
			`${path}, ${lines.length} lines. Give a name to code_context for its code.`,
			...this.#symbolLines(root, path),
		].join("\n");
	}

	/** Where the constants a code uses get their value, in its file or the project's files it imports. */
	#constants(
		root: string,
		s: SymbolRow,
		code: string,
		readable: (path: string) => boolean,
	): string[] {
		const used = new Set(code.match(/\b[A-Z][A-Z0-9_]{2,}\b/g));
		if (used.size === 0) return [];
		const imported = this.#db
			.prepare(
				`SELECT DISTINCT i.local, i.imported, i.target_path FROM code_imports i JOIN code_files f ON f.id = i.file_id
				WHERE f.root = ? AND f.path = ? AND i.target_path IS NOT NULL`,
			)
			.all(root, s.path) as {
			local: string;
			imported: string;
			target_path: string;
		}[];
		const found = [...used].flatMap((name) => {
			const from = imported.find((i) => i.local === name);
			const path = from?.target_path ?? s.path;
			if (!readable(path)) return [];
			const at = linesOf(path, root).findIndex(
				(line) => CONSTANT.exec(line)?.[1] === (from?.imported ?? name),
			);
			// Declared in the code itself: already shown.
			if (at < 0 || (!from && at + 1 >= s.start_line && at < s.end_line))
				return [];
			return [`  ${firstLine(linesOf(path, root), at)} — ${path}:${at + 1}`];
		});
		return found.length > 0 ? ["Constants:", ...found] : [];
	}

	/**
	 * What a change to a symbol may affect: its users, their users, and so on, up to `depth`
	 * levels, through the links that are certain. Uses that could not be linked are counted per
	 * level, since they may hide more impact.
	 */
	impact(root: string, query: string, depth = 3, limit = 50): string {
		const matches = this.#lookup(root, query);
		if (typeof matches === "string") return matches;
		return [
			matches.length > 1
				? `${matches.length} symbols are named "${query}": impact of all of them (give Class.method to narrow).`
				: `Impact of ${describeShort(matches[0] as SymbolRow)}`,
			...this.#usersByLevel(root, matches, depth, limit),
		].join("\n");
	}

	/**
	 * Impact of the uncommitted changes (`git diff HEAD`, or against `base`): the symbols whose
	 * lines changed, then their users level by level. New untracked files count as changed.
	 */
	async changes(
		root: string,
		base = "HEAD",
		depth = 2,
		limit = 50,
	): Promise<string> {
		const git = (args: string[]) => runGit(root, args);
		// A base starting with "-" would be read as an option (`--output=<file>` writes a file).
		if (base.startsWith("-")) return `Not a git revision: ${base}`;
		let diff: string;
		let untracked: string[];
		try {
			// `--`: the base is never read as a path.
			diff = git([
				"diff",
				"--no-color",
				"--no-ext-diff",
				"--no-textconv",
				"-U0",
				base,
				"--",
			]);
			untracked = git(["ls-files", "-o", "--exclude-standard"])
				.split("\n")
				.filter((p) => p && providerFor(p));
		} catch (error) {
			const message = errorMessage(error);
			return `Cannot read the changes with git (${message.split("\n")[0]}). Is ${root} a git repository, and does "${base}" exist?`;
		}
		const changed: Map<string, [number, number][] | "all"> = parseDiff(diff);
		for (const path of untracked) changed.set(path, "all");
		if (changed.size === 0) return `No changes against ${base}.`;

		const symbolsOf = this.#db.prepare(
			`${SYMBOL_ROWS}
			WHERE f.root = ? AND f.path = ? ORDER BY s.start_line`,
		);
		const touched: SymbolRow[] = [];
		const lines = [`Changes against ${base}:`];
		for (const [path, ranges] of changed) {
			if (!providerFor(path)) continue;
			const all = symbolsOf.all(root, path) as unknown as SymbolRow[];
			const hit =
				ranges === "all"
					? all
					: all.filter((s) =>
							ranges.some(
								([from, to]) => from <= s.end_line && to >= s.start_line,
							),
						);
			// A class contains its changed method: name it only if one of its own lines changed
			// (a line outside every changed symbol it holds).
			const ownLineChanged = (s: SymbolRow) => {
				const inner = hit.filter(
					(o) =>
						o !== s && o.start_line >= s.start_line && o.end_line <= s.end_line,
				);
				return (ranges as [number, number][]).some(([from, to]) => {
					for (
						let l = Math.max(from, s.start_line);
						l <= Math.min(to, s.end_line);
						l++
					)
						if (!inner.some((o) => o.start_line <= l && l <= o.end_line))
							return true;
					return false;
				});
			};
			const innermost = ranges === "all" ? hit : hit.filter(ownLineChanged);
			const state =
				ranges === "all"
					? " (new file)"
					: all.length === 0 && !existsSync(join(root, path))
						? " (deleted)"
						: "";
			lines.push(
				`  ${path}${state}: ${innermost.length ? innermost.map((s) => fullName(s.container, s.name)).join(", ") : "no symbol (top level, imports or comments)"}`,
			);
			touched.push(...innermost);
		}
		const other = [...changed.keys()].filter((p) => !providerFor(p)).length;
		if (other > 0)
			lines.push(
				`  + ${other} other changed files (not code this graph reads)`,
			);
		if (touched.length > 0)
			lines.push(
				`Impact of the ${touched.length} changed symbols:`,
				...this.#usersByLevel(root, touched, depth, limit),
			);
		return lines.join("\n");
	}

	/** Users of `starts`, then their users…, as "Level n:" sections and a total. */
	#usersByLevel(
		root: string,
		matches: SymbolRow[],
		depth: number,
		limit: number,
	): string[] {
		const users = this.#db.prepare(
			`SELECT DISTINCT c.id, f.path, c.name, c.kind, c.container, c.start_line, c.end_line, c.exported
			FROM code_refs r JOIN code_symbols c ON c.id = r.from_symbol JOIN code_files f ON f.id = c.file_id
			WHERE r.to_symbol = ?`,
		);
		const topLevelUses = this.#db.prepare(
			`SELECT DISTINCT f.path FROM code_refs r JOIN code_files f ON f.id = r.file_id
			WHERE r.to_symbol = ? AND r.from_symbol IS NULL`,
		);
		const unlinked = this.#db.prepare(UNLINKED_USES);

		const seen = new Set(matches.map((m) => m.id));
		const files = new Set(matches.map((m) => m.path));
		const lines: string[] = [];
		let level = matches;
		let shown = 0;
		let hidden = 0;
		for (let d = 1; d <= depth && level.length > 0; d++) {
			const next: SymbolRow[] = [];
			const topLevel = new Set<string>();
			let maybe = 0;
			for (const s of level) {
				for (const u of users.all(s.id) as unknown as SymbolRow[])
					if (!seen.has(u.id)) {
						seen.add(u.id);
						next.push(u);
					}
				for (const t of topLevelUses.all(s.id) as { path: string }[])
					topLevel.add(t.path);
				maybe += (unlinked.get(root, s.name) as { n: number }).n;
			}
			if (next.length === 0 && topLevel.size === 0 && maybe === 0) break;
			lines.push(`Level ${d}${d === 1 ? " (direct users)" : ""}:`);
			for (const u of next) {
				files.add(u.path);
				if (shown < limit) lines.push(`  ${describeShort(u)}`);
				else hidden++;
				shown++;
			}
			for (const path of topLevel) {
				files.add(path);
				lines.push(`  top level of ${path}`);
			}
			if (maybe > 0)
				lines.push(
					`  + ${maybe} use${maybe > 1 ? "s" : ""} by name that could not be linked (may add more impact)`,
				);
			level = next;
		}
		if (hidden > 0) lines.push(`… ${hidden} more symbols not shown.`);
		if (lines.length === 0) lines.push("No user found in the project.");
		else
			lines.push(
				`Total: ${seen.size - matches.length} symbols in ${files.size} files (depth ${depth}).`,
			);
		return lines;
	}

	/**
	 * Symbols whose name, class or file contains every word of the query (case ignored,
	 * `protect refusal` finds protectRefusal). Exact names first, then names that start with it.
	 */
	search(root: string, query: string, limit = 20): string {
		const rows = this.searchSymbols(root, query, limit + 1);
		if (rows.length === 0) return `No symbol matches "${query}".`;
		const lines = rows.slice(0, limit).map(describeShort);
		if (rows.length > limit)
			lines.push(`… more matches: add a word to narrow.`);
		return lines.join("\n");
	}

	/** The rows behind `search`, for the dashboard. */
	searchSymbols(root: string, query: string, limit: number): SymbolRow[] {
		const words = query
			.toLowerCase()
			.split(/[\s.,/]+/)
			.filter(Boolean);
		if (words.length === 0) return [];
		const name = words.join("");
		const escapeLike = (text: string) => text.replace(/[\\%_]/g, "\\$&");
		const haystack =
			"lower(coalesce(s.container, '') || '.' || s.name || ' ' || f.path)";
		return this.#db
			.prepare(
				`${SYMBOL_ROWS}
				WHERE f.root = ? ${words.map(() => `AND ${haystack} LIKE ? ESCAPE '\\'`).join(" ")}
				ORDER BY lower(s.name) = ? DESC, lower(s.name) LIKE ? ESCAPE '\\' DESC, length(s.name), f.path
				LIMIT ?`,
			)
			.all(
				root,
				...words.map((w) => `%${escapeLike(w)}%`),
				name,
				`${escapeLike(name)}%`,
				limit,
			) as unknown as SymbolRow[];
	}

	/** The indexed projects, with when they were last brought up to date. */
	projects(): ProjectRow[] {
		return this.#db
			.prepare(
				`SELECT r.root, r.indexed_at AS indexedAt,
					(SELECT count(*) FROM code_files f WHERE f.root = r.root) AS files,
					(SELECT count(*) FROM code_symbols s JOIN code_files f ON f.id = s.file_id WHERE f.root = r.root) AS symbols
				FROM code_roots r ORDER BY r.indexed_at DESC`,
			)
			.all() as unknown as ProjectRow[];
	}

	/** Symbols named `name` or `Class.method`, or a message saying none exists. */
	#lookup(root: string, query: string): SymbolRow[] | string {
		const db = this.#db;
		const [, file, symbol = query] = /^(.+\.\w+):([\w$.]+)$/.exec(query) ?? [];
		if (file) {
			const files = this.#filesNamed(root, file);
			const found = this.#lookup(root, symbol);
			if (typeof found === "string") return found;
			const there = found.filter((s) => files.includes(s.path));
			return there.length > 0
				? there
				: `No "${symbol}" in ${file}. It is in:\n${listed(found)}`;
		}
		const dot = query.lastIndexOf(".");
		const [container, name] =
			dot > 0 ? [query.slice(0, dot), query.slice(dot + 1)] : [null, query];
		const matches = db
			.prepare(
				`${SYMBOL_ROWS}
				WHERE f.root = ? AND s.name = ? AND (? IS NULL OR s.container = ?)
				ORDER BY f.path, s.start_line`,
			)
			.all(root, name, container, container) as unknown as SymbolRow[];
		if (matches.length > 0) return matches;
		const close = this.search(root, name, 10);
		return `No symbol named "${query}".${
			close.startsWith("No symbol") ? "" : ` Close matches:\n${close}`
		}`;
	}

	/** `withCode`: its code comes next, which shows the uses that could not be linked. */
	#describe(
		root: string,
		s: SymbolRow,
		limit: number,
		withCode: boolean,
	): string {
		const db = this.#db;
		const lines = [describeShort(s)];

		const callers = db
			.prepare(
				`SELECT r.kind, f.path, r.line, c.name, c.container FROM code_refs r
				JOIN code_files f ON f.id = r.file_id LEFT JOIN code_symbols c ON c.id = r.from_symbol
				WHERE r.to_symbol = ? ORDER BY f.path, r.line`,
			)
			.all(s.id) as {
			kind: string;
			path: string;
			line: number;
			name: string | null;
			container: string | null;
		}[];
		lines.push(
			...section(
				"Used by",
				grouped(callers, (c) => [
					`${c.name ? fullName(c.container, c.name) : "(top level)"} — ${c.path}:`,
					c.line,
					c.kind === "call" ? "" : ` (${c.kind})`,
				]),
				limit,
			),
		);
		const { n: unresolved } = db.prepare(UNLINKED_USES).get(root, s.name) as {
			n: number;
		};
		if (unresolved > 0)
			lines.push(
				`  + ${unresolved} use${unresolved > 1 ? "s" : ""} of a "${s.name}" not linked: perhaps this one.`,
			);

		const callees = db
			.prepare(
				`SELECT r.kind, r.name, r.receiver, r.line, t.name AS target, t.container AS target_container, tf.path AS target_path, t.start_line
				FROM code_refs r LEFT JOIN code_symbols t ON t.id = r.to_symbol LEFT JOIN code_files tf ON tf.id = t.file_id
				WHERE r.from_symbol = ? ORDER BY r.line`,
			)
			.all(s.id) as {
			kind: string;
			name: string;
			receiver: string | null;
			line: number;
			target: string | null;
			target_container: string | null;
			target_path: string | null;
			start_line: number | null;
		}[];
		const called = (c: (typeof callees)[number]) =>
			`${c.kind === "call" || c.kind === "new" ? "" : `${c.kind} `}${c.kind === "new" ? "new " : ""}${c.receiver ? `${c.receiver}.` : ""}${c.name}${c.kind === "call" ? "()" : ""}`;
		lines.push(
			...section(
				"Uses",
				grouped(
					callees.filter((c) => c.target_path),
					(c) => [
						`${called(c)} line `,
						c.line,
						` → ${fullName(c.target_container, c.target ?? c.name)} in ${c.target_path === s.path ? "this file" : c.target_path}:${c.start_line}`,
					],
				),
				limit,
			),
		);
		if (withCode) return lines.join("\n");
		// Library and method calls on variables: names only, once each, to stay short.
		const counts = new Map<string, number>();
		for (const c of callees.filter((c) => !c.target_path))
			counts.set(called(c), (counts.get(called(c)) ?? 0) + 1);
		if (counts.size > 0) {
			const names = [...counts].map(([n, k]) => (k > 1 ? `${n} ×${k}` : n));
			lines.push(
				`  + not linked (libraries, methods on variables): ${names.slice(0, limit).join(", ")}${names.length > limit ? `, … ${names.length - limit} more` : ""}`,
			);
		}
		return lines.join("\n");
	}
}

/** Longest file, class, or group of symbols with the same name shown whole. */
const MAX_CODE_LINES = 150;

/** Longest function shown: cut, the agent reads its file again. */
const MAX_FUNCTION_LINES = 400;

const MAX_CONSTANT_LINES = 40;

/** Symbols with the same name listed at most. */
const MAX_LISTED = 20;

/** Names answered at once by `context`. */
const MAX_NAMES = 10;

/**
 * A constant declared at the top level: `const MAX_SIZE = …`, `MAX_SIZE = …` in Python,
 * `pub const MAX_SIZE: u32 = …` in Rust; or in a class in Java: `static final int MAX_SIZE = …`.
 */
const CONSTANT =
	/^(?:(?:export |pub(?:\([^)]*\))? )?(?:const |static )?|\s+(?:(?:public|protected|private) )?static final [\w<>[\], ?.]+ )([A-Z][A-Z0-9_]{2,})(?::[^=(]*|\s*)=/;

const linesOf = (path: string, root: string) =>
	readFileSync(insideProject(path, realPath(root)), "utf8").split(/\r?\n/);

/** The line that declares something, for a list, with the next one when the value starts there. */
function firstLine(lines: string[], at: number): string {
	const line = (lines[at] ?? "").trim();
	const text = line.endsWith("=")
		? `${line} ${(lines[at + 1] ?? "").trim()}`
		: line;
	return text.length > 160 ? `${text.slice(0, 160)}…` : text;
}

/** The lines of a symbol, as they are in its file, with the comment above it. */
function codeOf(s: SymbolRow, root: string): string {
	const lines = linesOf(s.path, root);
	let start = s.start_line - 1;
	while (/^\s*(\/\/|\/?\*|#|@)/.test(lines[start - 1] ?? "")) start--;
	const all = lines.slice(start, s.end_line);
	const shown = all.slice(0, MAX_FUNCTION_LINES).join("\n");
	return all.length > MAX_FUNCTION_LINES
		? `Code (first ${MAX_FUNCTION_LINES} of ${all.length} lines):\n${shown}`
		: `Code:\n${shown}`;
}

/** One line for the uses that only differ by their line number: "before 12, 15 after". */
function grouped<T>(
	uses: T[],
	parts: (use: T) => [before: string, line: number, after: string],
): string[] {
	const groups = new Map<string, [string, number[], string]>();
	for (const use of uses) {
		const [before, line, after] = parts(use);
		const group = groups.get(before + after);
		if (!group) groups.set(before + after, [before, [line], after]);
		else if (!group[1].includes(line)) group[1].push(line);
	}
	return [...groups.values()].map(
		([before, lines, after]) => before + lines.join(", ") + after,
	);
}

/** `Store.index`, or the bare name outside a class. */
const fullName = (container: string | null, name: string) =>
	container ? `${container}.${name}` : name;

/** `method Store.index (exported) — src/core/store.ts:82-118` */
function describeShort(s: SymbolRow): string {
	return `${s.kind} ${fullName(s.container, s.name)}${s.exported ? " (exported)" : ""} — ${s.path}:${s.start_line}-${s.end_line}`;
}

const listed = (symbols: SymbolRow[]): string => {
	const lines = symbols
		.slice(0, MAX_LISTED)
		.map((s) => `  ${describeShort(s)}`);
	if (symbols.length > MAX_LISTED)
		lines.push(`  … ${symbols.length - MAX_LISTED} more`);
	return lines.join("\n");
};

/** "Title (n):" then at most `limit` indented lines, and how many were left out. */
function section(title: string, items: string[], limit: number): string[] {
	if (items.length === 0) return [`${title}: none found.`];
	const shown = items.slice(0, limit).map((i) => `  ${i}`);
	if (items.length > limit) shown.push(`  … ${items.length - limit} more`);
	return [`${title} (${items.length}):`, ...shown];
}

/**
 * Changed line ranges per file, in the new version, from `git diff -U0`. A pure deletion
 * marks the lines around it, so the symbol that lost lines still counts as changed.
 */
export function parseDiff(diff: string): Map<string, [number, number][]> {
	const changed = new Map<string, [number, number][]>();
	let ranges: [number, number][] | undefined;
	let oldPath = "";
	for (const line of diff.split("\n")) {
		if (line.startsWith("--- ")) oldPath = line.slice(4).replace(/^a\//, "");
		else if (line.startsWith("+++ ")) {
			const newPath = line.slice(4).replace(/^b\//, "");
			// A deleted file: keep its old name, with no line to match.
			const path = newPath === "/dev/null" ? oldPath : newPath;
			ranges = changed.get(path) ?? [];
			changed.set(path, ranges);
		} else if (line.startsWith("@@") && ranges) {
			const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
			if (!hunk) continue;
			const start = Number(hunk[1]);
			const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
			ranges.push(
				count === 0 ? [start, start + 1] : [start, start + count - 1],
			);
		}
	}
	return changed;
}

function providerFor(path: string): LanguageProvider | undefined {
	const ext = extname(path);
	return PROVIDERS.find((p) => p.extensions.includes(ext));
}

/**
 * Settings of a repository's own configuration that make git run a program. Scripts run by the
 * agent can write .git/config, and git runs outside the sandbox: such a repository is not used.
 */
const RUNS_A_PROGRAM =
	/^(core\.fsmonitor=(?!(true|false)?$)|core\.(hookspath|sshcommand|askpass|pager)=|diff\.external=|(filter|diff|merge)\.[^=]*\.(clean|smudge|process|textconv|command|driver)=)/i;

/** Runs git in `root` after checking the repository's own configuration (see RUNS_A_PROGRAM). */
function runGit(root: string, args: string[]): string {
	const git = (gitArgs: string[]) =>
		execFileSync("git", gitArgs, {
			cwd: root,
			encoding: "utf8",
			maxBuffer: 64 * 1024 * 1024,
			stdio: ["ignore", "pipe", "pipe"],
		});
	for (const line of git(["config", "--list", "--show-scope"]).split("\n")) {
		const [scope, setting = ""] = line.split("\t");
		if (
			(scope === "local" || scope === "worktree") &&
			RUNS_A_PROGRAM.test(setting)
		)
			throw new Error(
				`this repository's git configuration runs programs (${setting.split("=")[0]}): git is not used on it`,
			);
	}
	// Even a setting allowed above must not start the file-system monitor.
	return git(["-c", "core.fsmonitor=false", ...args]);
}

/** Source files of the repository, relative, with `/` separators. Uses git to honour .gitignore. */
function listSourceFiles(root: string): string[] {
	let all: string[];
	try {
		all = runGit(root, ["ls-files", "-co", "--exclude-standard"]).split("\n");
	} catch {
		all = walk(root);
	}
	return all.filter((p) => p && providerFor(p)).slice(0, MAX_FILES);
}

function walk(root: string, dir = root, found: string[] = []): string[] {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (found.length >= MAX_FILES) break;
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			if (!SKIPPED_DIRS.has(entry.name) && !entry.name.startsWith("."))
				walk(root, full, found);
		} else if (entry.isFile())
			found.push(relative(root, full).split(sep).join("/"));
	}
	return found;
}
