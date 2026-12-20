// Code graph: the symbols of a repository (functions, classes, methods…) and the links between
// them (calls, `new`, extends, implements), kept in SQLite. Re-indexing only reads the files
// whose size or date changed. Links are resolved when the target is certain; otherwise they
// stay "unresolved", never guessed.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, posix, relative, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type LanguageProvider, typescriptProvider } from "./typescript.js";

const PROVIDERS: LanguageProvider[] = [typescriptProvider];
/** Larger files are usually generated or minified: their symbols are noise. */
const MAX_FILE_BYTES = 1_000_000;
const MAX_FILES = 50_000;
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
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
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
	to_symbol INTEGER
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

export interface IndexReport {
	files: number;
	changed: number;
	removed: number;
	ms: number;
}

interface SymbolRow {
	id: number;
	path: string;
	name: string;
	kind: string;
	container: string | null;
	start_line: number;
	end_line: number;
	exported: number;
}

export class CodeGraph {
	readonly #db: DatabaseSync;

	/** @param path SQLite file (the search index file is fine), or ":memory:". */
	constructor(path: string) {
		if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
		this.#db = new DatabaseSync(path);
		this.#db.exec(SCHEMA);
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
		for (const path of files) {
			const full = join(root, path);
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
			this.#transaction(() => {
				if (old) db.prepare("DELETE FROM code_files WHERE id = ?").run(old.id);
				const { lastInsertRowid: fileId } = db
					.prepare(
						"INSERT INTO code_files (root, path, size, mtime, hash) VALUES (?, ?, ?, ?, ?)",
					)
					.run(root, path, stat.size, stat.mtimeMs, hash);
				const insertSymbol = db.prepare(
					"INSERT INTO code_symbols (file_id, name, kind, container, start_line, end_line, exported) VALUES (?, ?, ?, ?, ?, ?, ?)",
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
				const insertRef = db.prepare(
					"INSERT INTO code_refs (file_id, from_symbol, kind, name, receiver, line) VALUES (?, ?, ?, ?, ?, ?)",
				);
				for (const r of extract.references)
					insertRef.run(
						fileId,
						r.from === null ? null : (ids[r.from] ?? null),
						r.kind,
						r.name,
						r.receiver,
						r.line,
					);
				const insertImport = db.prepare(
					"INSERT INTO code_imports (file_id, local, imported, source, line) VALUES (?, ?, ?, ?, ?)",
				);
				for (const i of extract.imports)
					insertImport.run(fileId, i.local, i.imported, i.source, i.line);
			});
		}

		// Files that disappeared.
		for (const gone of known.values())
			db.prepare("DELETE FROM code_files WHERE id = ?").run(gone.id);
		if (changed > 0 || known.size > 0) this.#resolve(root);
		return {
			files: files.length,
			changed,
			removed: known.size,
			ms: Date.now() - started,
		};
	}

	/**
	 * Links each reference to the symbol it names, when that is certain: a symbol of the same
	 * file (`this.x()` looks in the same class), or the one an import points to. Everything is
	 * recomputed, since the ids of a re-indexed file change.
	 */
	#resolve(root: string): void {
		const db = this.#db;
		const files = db
			.prepare("SELECT id, path FROM code_files WHERE root = ?")
			.all(root) as { id: number; path: string }[];
		const paths = new Set(files.map((f) => f.path));
		const symbols = db
			.prepare(
				"SELECT s.id, f.path, s.name, s.kind, s.container, s.exported FROM code_symbols s JOIN code_files f ON f.id = s.file_id WHERE f.root = ?",
			)
			.all(root) as unknown as SymbolRow[];
		const byFileAndName = new Map<string, SymbolRow[]>();
		const byId = new Map<number, SymbolRow>();
		for (const s of symbols) {
			const key = `${s.path}\0${s.name}`;
			byFileAndName.set(key, [...(byFileAndName.get(key) ?? []), s]);
			byId.set(s.id, s);
		}
		const inFile = (path: string, name: string) =>
			byFileAndName.get(`${path}\0${name}`) ?? [];

		this.#transaction(() => {
			// Imports: which file of the repository each one points to.
			const imports = db
				.prepare(
					"SELECT i.rowid AS id, f.path, i.local, i.imported, i.source FROM code_imports i JOIN code_files f ON f.id = i.file_id WHERE f.root = ?",
				)
				.all(root) as {
				id: number;
				path: string;
				local: string;
				imported: string;
				source: string;
			}[];
			const setTarget = db.prepare(
				"UPDATE code_imports SET target_path = ? WHERE rowid = ?",
			);
			const importsByFile = new Map<
				string,
				Map<string, { imported: string; target: string }>
			>();
			for (const i of imports) {
				const target = resolveModule(i.path, i.source, paths);
				setTarget.run(target, i.id);
				if (!target || !i.local) continue;
				const map = importsByFile.get(i.path) ?? new Map();
				map.set(i.local, { imported: i.imported, target });
				importsByFile.set(i.path, map);
			}

			const refs = db
				.prepare(
					// extends first: `this.x()` needs the parent classes to look into.
					"SELECT r.id, r.kind, f.path, r.from_symbol, r.name, r.receiver FROM code_refs r JOIN code_files f ON f.id = r.file_id WHERE f.root = ? ORDER BY r.kind != 'extends'",
				)
				.all(root) as {
				id: number;
				kind: string;
				path: string;
				from_symbol: number | null;
				name: string;
				receiver: string | null;
			}[];
			const setTo = db.prepare(
				"UPDATE code_refs SET to_symbol = ? WHERE id = ?",
			);
			/** Class symbol → the class it extends, once that link is resolved. */
			const parentOf = new Map<number, SymbolRow>();
			/** Methods named `name` of a class, else of its parents. */
			const methodOf = (cls: SymbolRow | undefined, name: string) => {
				for (
					let c = cls, depth = 0;
					c && depth < 20;
					c = parentOf.get(c.id), depth++
				) {
					const found = inFile(c.path, name).filter(
						(s) => s.container === c.name,
					);
					if (found.length > 0) return found;
				}
				return [];
			};
			for (const r of refs) {
				const imported = importsByFile.get(r.path);
				let candidates: SymbolRow[] = [];
				if (r.receiver === "this") {
					const owner =
						r.from_symbol === null ? null : byId.get(r.from_symbol)?.container;
					const cls = owner
						? inFile(r.path, owner).find((s) => s.kind === "class")
						: undefined;
					candidates = methodOf(cls, r.name);
				} else if (r.receiver === null) {
					const local = inFile(r.path, r.name).filter(
						(s) => s.kind !== "method",
					);
					const viaImport = imported?.get(r.name);
					candidates =
						local.length > 0
							? local
							: viaImport &&
									viaImport.imported !== "*" &&
									viaImport.imported !== "default"
								? inFile(viaImport.target, viaImport.imported).filter(
										(s) => s.exported,
									)
								: [];
				} else {
					// `ns.f()` on `import * as ns`.
					const viaImport = imported?.get(r.receiver);
					if (viaImport?.imported === "*")
						candidates = inFile(viaImport.target, r.name).filter(
							(s) => s.exported,
						);
				}
				const target = candidates.length === 1 ? candidates[0] : undefined;
				setTo.run(target?.id ?? null, r.id);
				if (r.kind === "extends" && target && r.from_symbol !== null)
					parentOf.set(r.from_symbol, target);
			}
		});
	}

	/** Callers, callees and imports of a symbol (`name` or `Class.method`), as short text. */
	context(root: string, query: string, limit = 20): string {
		const db = this.#db;
		const [container, name] = query.includes(".")
			? [
					query.slice(0, query.lastIndexOf(".")),
					query.slice(query.lastIndexOf(".") + 1),
				]
			: [null, query];
		const matches = db
			.prepare(
				`SELECT s.id, f.path, s.name, s.kind, s.container, s.start_line, s.end_line, s.exported
				FROM code_symbols s JOIN code_files f ON f.id = s.file_id
				WHERE f.root = ? AND s.name = ? AND (? IS NULL OR s.container = ?)
				ORDER BY f.path, s.start_line`,
			)
			.all(root, name, container, container) as unknown as SymbolRow[];

		if (matches.length === 0) {
			const close = db
				.prepare(
					`SELECT DISTINCT coalesce(s.container || '.', '') || s.name AS label
					FROM code_symbols s JOIN code_files f ON f.id = s.file_id
					WHERE f.root = ? AND s.name LIKE ? ESCAPE '\\' ORDER BY length(label) LIMIT 10`,
				)
				.all(root, `%${name.replace(/[\\%_]/g, "\\$&")}%`) as {
				label: string;
			}[];
			return `No symbol named "${query}".${
				close.length
					? ` Close names: ${close.map((c) => c.label).join(", ")}.`
					: ""
			}`;
		}

		const shown = matches.slice(0, 5);
		const sections = shown.map((s) => this.#describe(s, root, limit));
		if (matches.length > shown.length)
			sections.push(
				`… ${matches.length - shown.length} more symbols named "${query}": give Class.method to narrow.`,
			);
		else if (matches.length > 1)
			sections.unshift(`${matches.length} symbols are named "${query}".`);
		return sections.join("\n\n");
	}

	#describe(s: SymbolRow, root: string, limit: number): string {
		const db = this.#db;
		const label = (container: string | null, name: string) =>
			container ? `${container}.${name}` : name;
		const lines = [
			`${s.kind} ${label(s.container, s.name)}${s.exported ? " (exported)" : ""} — ${s.path}:${s.start_line}-${s.end_line}`,
		];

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
				callers.map(
					(c) =>
						`${c.name ? label(c.container, c.name) : "(top level)"} — ${c.path}:${c.line}${c.kind === "call" ? "" : ` (${c.kind})`}`,
				),
				limit,
			),
		);
		const { unresolved } = db
			.prepare(
				`SELECT count(*) AS unresolved FROM code_refs r JOIN code_files f ON f.id = r.file_id
				WHERE f.root = ? AND r.name = ? AND r.to_symbol IS NULL`,
			)
			.get(root, s.name) as { unresolved: number };
		if (unresolved > 0)
			lines.push(
				`  + ${unresolved} other use${unresolved > 1 ? "s" : ""} of a "${s.name}" could not be linked to a definition (method on a variable, dynamic or ambiguous): they may or may not be this one.`,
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
				callees
					.filter((c) => c.target_path)
					.map(
						(c) =>
							`${called(c)} line ${c.line} → ${label(c.target_container, c.target ?? c.name)} in ${c.target_path}:${c.start_line}`,
					),
				limit,
			),
		);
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

		const imports = db
			.prepare(
				`SELECT DISTINCT source, target_path FROM code_imports
				WHERE file_id = (SELECT file_id FROM code_symbols WHERE id = ?)`,
			)
			.all(s.id) as { source: string; target_path: string | null }[];
		lines.push(
			...section(
				`Imports of ${s.path}`,
				imports.map((i) => (i.target_path ? i.target_path : i.source)),
				limit,
			),
		);
		return lines.join("\n");
	}

	#transaction(work: () => void): void {
		this.#db.exec("BEGIN");
		try {
			work();
			this.#db.exec("COMMIT");
		} catch (error) {
			this.#db.exec("ROLLBACK");
			throw error;
		}
	}
}

/** "Title (n):" then at most `limit` indented lines, and how many were left out. */
function section(title: string, items: string[], limit: number): string[] {
	if (items.length === 0) return [`${title}: none found.`];
	const shown = items.slice(0, limit).map((i) => `  ${i}`);
	if (items.length > limit) shown.push(`  … ${items.length - limit} more`);
	return [`${title} (${items.length}):`, ...shown];
}

function providerFor(path: string): LanguageProvider | undefined {
	const ext = extname(path);
	return PROVIDERS.find((p) => p.extensions.includes(ext));
}

/** Source files of the repository, relative, with `/` separators. Uses git to honour .gitignore. */
function listSourceFiles(root: string): string[] {
	let all: string[];
	try {
		all = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], {
			cwd: root,
			encoding: "utf8",
			maxBuffer: 64 * 1024 * 1024,
			stdio: ["ignore", "pipe", "ignore"],
		}).split("\n");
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
