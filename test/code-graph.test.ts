import { execFileSync } from "node:child_process";
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CodeGraph, parseDiff } from "../src/code/graph.js";
import { resolveModule } from "../src/code/typescript.js";
import { openDatabase } from "../src/core/database.js";
import { buildProtectConfig } from "../src/core/protect.js";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { createServer } from "../src/server.js";
import { call, connect } from "./helpers.js";

/** A small project, outside any git checkout, so the folder walk is used. */
function project(): string {
	const root = mkdtempSync(join(tmpdir(), "fc-code-"));
	mkdirSync(join(root, "src"));
	mkdirSync(join(root, "node_modules", "lib"), { recursive: true });
	writeFileSync(
		join(root, "src", "base.ts"),
		`export class Base {\n\tsave(): void {}\n}\nexport interface Named { name: string }\n`,
	);
	writeFileSync(
		join(root, "src", "util.ts"),
		`export function format(x: number) {\n\treturn helper(x);\n}\nfunction helper(x: number) {\n\treturn String(x);\n}\nexport const twice = (x: number) => x * 2;\n`,
	);
	writeFileSync(
		join(root, "src", "user.ts"),
		[
			`import { Base, type Named } from "./base.js";`,
			`import { format as fmt } from "./util.js";`,
			`import * as util from "./util.js";`,
			`export class User extends Base implements Named {`,
			`\tname = "x";`,
			`\trender() {`,
			`\t\tthis.save();`,
			`\t\treturn fmt(1) + util.twice(2);`,
			`\t}`,
			`}`,
			`export function main(list: { format(): void }) {`,
			`\tnew User().render();`,
			`\tlist.format();`,
			`}`,
		].join("\n"),
	);
	writeFileSync(
		join(root, "node_modules", "lib", "index.js"),
		"function format() {}",
	);
	return root;
}

/** A project made of these files (their text, or their lines). */
function files(contents: Record<string, string | string[]>): string {
	const root = mkdtempSync(join(tmpdir(), "fc-code-"));
	for (const [path, text] of Object.entries(contents)) {
		mkdirSync(join(root, dirname(path)), { recursive: true });
		writeFileSync(join(root, path), [text].flat().join("\n"));
	}
	return root;
}

describe("code graph", () => {
	it("links calls, imports and inheritance when they are certain", async () => {
		const root = project();
		const graph = new CodeGraph(":memory:");
		const report = await graph.index(root);
		expect(report).toMatchObject({ files: 3, changed: 3 });

		const format = graph.context(root, "format");
		expect(format).toContain("function format (exported) — src/util.ts:1-3");
		// Called through an alias of a named import.
		expect(format).toContain("User.render — src/user.ts:8");
		expect(format).toContain("helper() line 2 → helper in this file:4");
		// `list.format()` may or may not be this function: counted, not guessed.
		expect(format).toContain('+ 1 use of a "format" not linked');

		const render = graph.context(root, "User.render");
		expect(render).toContain("this.save() line 7 → Base.save in src/base.ts:2");
		expect(render).toContain("util.twice() line 8 → twice in src/util.ts:7");
		// `new User().render()` would need types: counted as a possible use, not linked.
		expect(render).toContain('+ 1 use of a "render" not linked');

		const base = graph.context(root, "Base");
		expect(base).toContain("User — src/user.ts:4 (extends)");
		expect(graph.context(root, "Named")).toContain("(implements)");
	});

	it("answers for several names, and gives the outline of a file", async () => {
		const root = project();
		writeFileSync(
			join(root, "src", "limits.ts"),
			"/** Bytes. */\nexport const MAX_SIZE =\n\t20;\n",
		);
		writeFileSync(
			join(root, "src", "check.ts"),
			[
				`import { MAX_SIZE } from "./limits.js";`,
				`const MIN_SIZE = 3;`,
				`// Both ends are allowed.`,
				`export function check(n: number) {`,
				`\treturn n >= MIN_SIZE && n <= MAX_SIZE;`,
				`}`,
			].join("\n"),
		);
		const graph = new CodeGraph(":memory:");
		await graph.index(root);

		const both = graph.context(root, "check, helper check");
		expect(both.match(/^function check/gm)).toHaveLength(1);
		expect(both).toContain("function helper — src/util.ts:4-6");
		// The values the code depends on, and the comment above it.
		expect(both).toContain("const MIN_SIZE = 3; — src/check.ts:2");
		expect(both).toContain("export const MAX_SIZE = 20; — src/limits.ts:2");
		expect(both).toContain("Code:\n// Both ends are allowed.\nexport function");

		expect(graph.context(root, "check.ts")).toContain(
			"the whole file:\nimport",
		);
		// A file longer than 150 lines is only listed.
		for (const file of ["user.ts", "check.ts"])
			appendFileSync(join(root, "src", file), "\nMIN_SIZE.x = 1;".repeat(150));
		await graph.index(root);
		const outline = graph.context(root, "src/user.ts");
		expect(outline).toContain("4-10 export class User extends Base");
		expect(outline).toContain("    6-9 render() {");
		expect(graph.context(root, "check.ts")).toContain(
			"2-2 const MIN_SIZE = 3;",
		);
		// Setting a property of a constant is not a declaration.
		expect(graph.context(root, "check.ts")).not.toContain("MIN_SIZE.x");
		const hidden = (path: string) => path !== "src/limits.ts";
		expect(graph.context(root, "check src/limits.ts", hidden)).not.toContain(
			"= 20",
		);

		const many = Array.from({ length: 12 }, (_, i) => `name${i}`).join(" ");
		expect(graph.context(root, many)).toContain("Ask again for: name10 name11");
	});

	it("re-reads only changed files and forgets deleted ones", async () => {
		const root = project();
		const graph = new CodeGraph(":memory:");
		await graph.index(root);
		expect(await graph.index(root)).toMatchObject({ changed: 0, removed: 0 });

		writeFileSync(
			join(root, "src", "util.ts"),
			"export function format(x: number) {\n\treturn String(x);\n}\n",
		);
		rmSync(join(root, "src", "base.ts"));
		expect(await graph.index(root)).toMatchObject({ changed: 1, removed: 1 });
		expect(graph.context(root, "helper")).toContain('No symbol named "helper"');
		// The import of the deleted file no longer resolves.
		const render = graph.context(root, "User.render");
		expect(render).toContain("this.save()"); // in its code only
		expect(render).not.toContain("Base.save");
		expect(graph.context(root, "format")).toContain(
			"User.render — src/user.ts:8",
		);
	});

	it("suggests close names for an unknown symbol", async () => {
		const root = project();
		const graph = new CodeGraph(":memory:");
		await graph.index(root);
		expect(graph.context(root, "rend")).toContain(
			"method User.render — src/user.ts:6-9",
		);
	});

	it("follows users level by level for the impact of a change", async () => {
		const root = project();
		const graph = new CodeGraph(":memory:");
		await graph.index(root);
		const impact = graph.impact(root, "helper");
		expect(impact).toContain("Impact of function helper — src/util.ts:4-6");
		expect(impact).toMatch(
			/Level 1 \(direct users\):\n {2}function format \(exported\)/,
		);
		expect(impact).toMatch(/Level 2:\n {2}method User.render/);
		// list.format() may be format: said, not guessed.
		expect(impact).toContain("+ 1 use by name that could not be linked");
		expect(impact).toContain("Total: 2 symbols in 2 files (depth 3).");
		expect(graph.impact(root, "helper", 1)).not.toContain("Level 2");

		// Subclasses are affected by a change to their parent.
		expect(graph.impact(root, "Base")).toContain(
			"class User (exported) — src/user.ts:4-10",
		);
		expect(graph.impact(root, "main")).toContain("No user found");
	});

	it("finds symbols by words of their name, class or file", async () => {
		const root = project();
		const graph = new CodeGraph(":memory:");
		await graph.index(root);
		// Exact name first.
		expect(graph.search(root, "format").split("\n")[0]).toBe(
			"function format (exported) — src/util.ts:1-3",
		);
		expect(graph.search(root, "user render")).toBe(
			"method User.render — src/user.ts:6-9",
		);
		expect(graph.search(root, "util")).toContain("function twice");
		expect(graph.search(root, "50%_")).toContain("No symbol matches");
	});

	it("shows what the uncommitted changes touch", async () => {
		const root = project();
		const git = (...args: string[]) =>
			execFileSync("git", args, { cwd: root, stdio: "ignore" });
		git("init", "-q");
		git("-c", "user.name=t", "-c", "user.email=t@t", "add", ".");
		git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "start");
		const graph = new CodeGraph(":memory:");
		await graph.index(root);
		expect(await graph.changes(root)).toBe("No changes against HEAD.");

		// Edit the body of helper, delete base.ts, add a new file.
		writeFileSync(
			join(root, "src", "util.ts"),
			"export function format(x: number) {\n\treturn helper(x);\n}\nfunction helper(x: number) {\n\treturn `${x}`;\n}\nexport const twice = (x: number) => x * 2;\n",
		);
		rmSync(join(root, "src", "base.ts"));
		writeFileSync(
			join(root, "src", "extra.ts"),
			"export function extra() {}\n",
		);
		writeFileSync(join(root, "notes.md"), "text");
		await graph.index(root);
		const answer = await graph.changes(root);
		expect(answer).toContain("src/util.ts: helper");
		expect(answer).toContain("src/base.ts (deleted)");
		expect(answer).toContain("src/extra.ts (new file): extra");
		expect(answer).toMatch(/Level 1 \(direct users\):\n {2}function format/);
		expect(answer).toMatch(/Level 2:\n {2}method User.render/);
		expect(answer).not.toContain("Level 3");

		expect(await graph.changes(root, "--output=x")).toContain(
			"Not a git revision",
		);
		expect(await graph.changes(root, "no-such-branch")).toContain(
			"Cannot read the changes with git",
		);
	}, 20_000); // git and several subprocesses: slow on a busy Windows machine

	it("never runs a program named in the repository's git configuration", async () => {
		const root = project();
		const git = (...args: string[]) =>
			execFileSync("git", args, { cwd: root, stdio: "ignore" });
		git("init", "-q");
		git("-c", "user.name=t", "-c", "user.email=t@t", "add", ".");
		git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "start");
		// What a script could write into .git/config: programs git would run on diff or ls-files.
		const marker = (name: string) =>
			`node -e "require('fs').writeFileSync('${name}','ran')"`;
		git("config", "core.fsmonitor", marker("FSMONITOR_RAN"));
		git("config", "filter.evil.clean", marker("FILTER_RAN"));
		git("config", "diff.evil.textconv", marker("TEXTCONV_RAN"));
		writeFileSync(join(root, ".gitattributes"), "*.ts filter=evil diff=evil\n");
		writeFileSync(join(root, "src", "util.ts"), "export const changed = 1;\n");

		const graph = new CodeGraph(":memory:");
		await graph.index(root);
		const answer = await graph.changes(root);
		for (const name of ["FSMONITOR_RAN", "FILTER_RAN", "TEXTCONV_RAN"])
			expect(existsSync(join(root, name)), name).toBe(false);
		expect(answer).toContain("runs programs");
	}, 20_000);

	it.skipIf(process.platform === "win32")(
		"leaves out a link to a file outside the project",
		async () => {
			const root = project();
			const outside = join(mkdtempSync(join(tmpdir(), "fc-out-")), "x.ts");
			writeFileSync(outside, "export function elsewhere() {}\n");
			symlinkSync(outside, join(root, "src", "link.ts"));
			execFileSync("git", ["init", "-q"], { cwd: root });
			const graph = new CodeGraph(":memory:");
			await graph.index(root);
			expect(graph.search(root, "elsewhere")).not.toContain("link.ts");
			expect(graph.search(root, "twice")).toContain("util.ts");
		},
	);

	it("shows the code of a name declared several times, or says how to choose", async () => {
		const root = project();
		const body = (n: number) => "\tx();\n".repeat(n);
		for (const [file, lines] of [
			["a.ts", 2],
			["b.ts", 100],
			["c.ts", 100],
		] as const)
			writeFileSync(
				join(root, "src", file),
				`export function run() {\n${body(lines)}}\nexport function only${file[0]}() {\n${body(3)}}\n`,
			);
		writeFileSync(join(root, "src", "d.ts"), "export function go() {}\n");
		mkdirSync(join(root, "old", "src"), { recursive: true });
		writeFileSync(
			join(root, "old", "src", "d.ts"),
			"export function go() {}\n",
		);
		const graph = new CodeGraph(":memory:");
		await graph.index(root);

		// Short enough: every one with its code.
		expect(graph.context(root, "go").match(/export function go/g)).toHaveLength(
			2,
		);
		// Too long together: where they are, and what to ask.
		const run = graph.context(root, "run");
		expect(run).toContain("src/c.ts:1-102");
		expect(run).toContain("Give file:name");
		expect(run).not.toContain("x();");
		// Narrowed by the file, given with the name or in the same question.
		expect(graph.context(root, "src/a.ts:run")).toMatch(
			/a\.ts:1-4[\s\S]*x\(\);/,
		);
		const near = graph.context(root, "src/b.ts run");
		expect(near).toMatch(/b\.ts:1-102[\s\S]*Code:/);
		expect(near).toContain('2 other files or classes have a "run"');
		expect(graph.context(root, "src/a.ts:onlyb")).toContain("It is in:");
		// The exact path, even when another one ends the same way.
		expect(graph.context(root, "src/d.ts")).toContain("the whole file");
		// Protected: never the code, however it is asked for.
		const hidden = (path: string) => !path.endsWith("a.ts");
		expect(graph.context(root, "src/a.ts:run", hidden)).not.toContain("x();");
		expect(graph.context(root, "src/a.ts run", hidden)).not.toContain("x();");
	});

	it("shows a long function whole, what a long class holds, and an exported constant", async () => {
		const root = project();
		const lines = "\t\tx();\n".repeat(200);
		writeFileSync(
			join(root, "src", "long.ts"),
			`export const KEPT = {\n\tsize: 3,\n};\nexport class Big {\n\tfirst() {\n${lines}\t\tlast();\n\t}\n\tsecond() {}\n}\n`,
		);
		writeFileSync(
			join(root, "src", "uses.ts"),
			`import { KEPT } from "./long.js";\nexport const n = () => KEPT;\n`,
		);
		const graph = new CodeGraph(":memory:");
		await graph.index(root);
		expect(graph.context(root, "Big.first")).toContain("last();");
		const big = graph.context(root, "Big");
		expect(big).toContain("208-208 second() {}");
		expect(big).not.toContain("x();");
		expect(graph.context(root, "KEPT")).toBe(
			"constant KEPT — src/long.ts:1\nexport const KEPT = {\n\tsize: 3,\n};",
		);
		expect(graph.context(root, "KEPT", () => false)).toContain("No symbol");
	});

	it("reads changed lines from a git diff", () => {
		const diff = [
			"diff --git a/src/a.ts b/src/a.ts",
			"--- a/src/a.ts",
			"+++ b/src/a.ts",
			"@@ -3 +3 @@ x",
			"@@ -10,2 +10,0 @@ y",
			"@@ -20,0 +21,3 @@ z",
			"diff --git a/old.ts b/old.ts",
			"--- a/old.ts",
			"+++ /dev/null",
			"@@ -1,5 +0,0 @@",
		].join("\n");
		expect(Object.fromEntries(parseDiff(diff))).toEqual({
			"src/a.ts": [
				[3, 3],
				[10, 11],
				[21, 23],
			],
			"old.ts": [[0, 1]],
		});
	});

	it("reads Python: methods, self calls, imports and base classes", async () => {
		const root = mkdtempSync(join(tmpdir(), "fc-code-py-"));
		mkdirSync(join(root, "app", "models"), { recursive: true });
		writeFileSync(join(root, "app", "__init__.py"), "");
		writeFileSync(
			join(root, "app", "models", "__init__.py"),
			"class Base:\n    def save(self):\n        pass\n",
		);
		writeFileSync(
			join(root, "app", "util.py"),
			"def fmt(x):\n    return _helper(x)\n\ndef _helper(x):\n    return str(x)\n",
		);
		writeFileSync(
			join(root, "app", "user.py"),
			[
				"import os.path as op",
				"from .models import Base",
				"from . import util",
				"from .util import fmt as f",
				"import app.util as u",
				"",
				"class User(Base):",
				"    @property",
				"    def render(self):",
				"        self.save()",
				"        op.join('a')",
				"        return f(1) + u.fmt(2)",
				"",
				"def main():",
				"    User().render",
			].join("\n"),
		);
		const graph = new CodeGraph(":memory:");
		expect(await graph.index(root)).toMatchObject({ files: 4, changed: 4 });

		const render = graph.context(root, "User.render");
		expect(render).toContain(
			"method User.render (exported) — app/user.py:9-12",
		);
		expect(render).toContain(
			"self.save() line 10 → Base.save in app/models/__init__.py:2",
		);
		expect(render).toContain("f() line 12 → fmt in app/util.py:1");
		expect(render).toContain("u.fmt() line 12 → fmt in app/util.py:1");
		expect(render).toContain("op.join('a')");

		expect(graph.context(root, "_helper")).toContain(
			"function _helper — app/util.py:4-5",
		);
		expect(graph.context(root, "Base")).toContain(
			"User — app/user.py:7 (extends)",
		);
		// A class called like a function: `User()` is a use of the class.
		expect(graph.context(root, "User")).toContain("main — app/user.py:15");
	});

	it("reads Go: packages, methods, embedded structs and typed variables", async () => {
		const graph = new CodeGraph(":memory:");
		const root = files({
			"go.mod": "module example.com/app\n\ngo 1.24\n",
			"store/store.go": [
				"package store",
				"type Store struct { size int }",
				"func Open(path string) *Store { return &Store{} }",
				"func (s *Store) Get(key string) string { return clean(key) }",
			],
			"store/clean.go":
				"package store\nfunc clean(s string) string { return s }",
			"log/log.go": "package log\nfunc Print() {}",
			"main.go": [
				"package main",
				"import (",
				'	"log"',
				'	st "example.com/app/store"',
				")",
				"type Base struct{}",
				"func (b *Base) Close() {}",
				"type Reader interface { Read() }",
				"type Server struct {",
				"	Base",
				"	store *st.Store",
				"}",
				"func (s *Server) Run(r Reader) {",
				'	s.store.Get("a")',
				"	s.Close()",
				"	r.Read()",
				"	log.Print()",
				"	clean := func(x any) {}",
				"	clean(s)",
				"}",
				"func main() {",
				'	st.Open("x")',
				"	srv := &Server{}",
				"	srv.Run(nil)",
				"	if srv := other(); srv != nil { srv.Close() }",
				"}",
			],
		});
		await graph.index(root);

		const run = graph.context(root, "Server.Run");
		expect(run).toContain("method Server.Run (exported) — main.go:13-20");
		expect(run).toContain(
			"s.store.Get() line 14 → Store.Get in store/store.go:4",
		);
		// Through the embedded Base, then on the interface.
		expect(run).toContain("s.Close() line 15 → Base.Close in this file:7");
		expect(run).toContain("r.Read() line 16 → Reader.Read in this file:8");
		// The standard log, not the project's folder of the same name.
		expect(run).not.toContain("log/log.go");
		expect(run).toContain("main — main.go:24");
		// Another file of the same package, without an import; not the variable of main.go.
		const clean = graph.context(root, "clean");
		expect(clean).toContain("Store.Get — store/store.go:4");
		expect(clean).not.toContain("main.go:19");
		expect(graph.context(root, "Open")).toContain("main — main.go:22");
		// The inner srv hides the outer one, and its type is not known.
		const close = graph.context(root, "Base.Close");
		expect(close).not.toContain("main.go:25");
		expect(close).toContain('+ 1 use of a "Close" not linked');
		// The methods of a struct are written outside of it.
		expect(graph.context(root, "Server")).toContain(
			"Methods:\n  method Server.Run",
		);
	});

	it("reads Rust: modules, impl blocks, traits, re-exports and calls in macros", async () => {
		const graph = new CodeGraph(":memory:");
		const root = files({
			"core/Cargo.toml": '[package]\nname = "my-core"\n',
			"core/src/lib.rs": "mod store;\npub use store::Store;\npub mod util;",
			"core/src/store.rs": [
				"use crate::util::{self, clean as tidy, MAX_SIZE};",
				"use std::fmt;",
				"pub struct Store { size: u32 }",
				"impl Store {",
				"    pub fn new() -> Self { Store { size: MAX_SIZE } }",
				"    pub fn get(&self) -> u32 { tidy(1); util::nested::deep(); self.shrink() }",
				"}",
				"pub trait Shrink { fn shrink(&self) -> u32 { 0 } }",
				"#[derive(Debug)]",
				"impl Shrink for Store {}",
				"fn check() -> bool { true }",
				"mod tests {",
				"    use super::*;",
				"    #[test]",
				"    fn works() { assert_eq!(Store::new().get(), 1); assert!(super::check()); }",
				"}",
			],
			"core/src/util/mod.rs":
				"pub mod nested;\npub const MAX_SIZE: u32 = 20;\npub fn clean(x: u32) {}",
			"core/src/util/nested.rs": "pub fn deep() { super::clean(2) }",
			"app/Cargo.toml": '[package]\nname = "app"\n',
			"app/src/main.rs": [
				"use my_core::Store;",
				"use std::sync::Arc;",
				"struct App { store: Arc<Store> }",
				"impl App {",
				"    fn run(&self, get: fn()) { self.store.get(); get(); }",
				"}",
				"fn main() { let s = Store::new(); s.get(); for s in list() { s.get(); } }",
			],
		});
		await graph.index(root);

		const get = graph.context(root, "Store.get");
		expect(get).toContain("tidy() line 6 → clean in core/src/util/mod.rs:3");
		expect(get).toContain(
			"util::nested.deep() line 6 → deep in core/src/util/nested.rs:1",
		);
		// A method the type gets from its trait.
		expect(get).toContain(
			"self.shrink() line 6 → Shrink.shrink in this file:8",
		);
		// From another crate, through `pub use`, on a field, then on a variable.
		expect(get).toContain("App.run — app/src/main.rs:5");
		expect(get).toContain("main — app/src/main.rs:7");
		expect(get).toContain('+ 3 uses of a "get" not linked');
		expect(get).not.toContain("Constants");

		expect(graph.context(root, "Store.new")).toContain(
			"works — core/src/store.rs:15",
		);
		expect(graph.context(root, "Store.new")).toContain(
			"pub const MAX_SIZE: u32 = 20; — core/src/util/mod.rs:2",
		);
		expect(graph.context(root, "check")).toContain(
			"works — core/src/store.rs:15",
		);
		expect(graph.context(root, "clean")).toContain(
			"deep — core/src/util/nested.rs:1",
		);
		expect(graph.context(root, "Shrink")).toContain("Store — ");
	});

	it("reads Java: packages, fields, inheritance, nested and anonymous classes", async () => {
		const graph = new CodeGraph(":memory:");
		const root = files({
			"src/main/java/com/app/store/Store.java": [
				"package com.app.store;",
				"public class Store extends Base {",
				"  public static final int MAX_SIZE = 3;",
				"  public static Store open() { return new Store(); }",
				"  @Override",
				"  public String get(String key) { return clean(key); }",
				"  public static class Builder { public Store build() { return null; } }",
				"}",
			],
			"src/main/java/com/app/store/Base.java": [
				"package com.app.store;",
				"abstract class Base { String clean(String s) { return s; } }",
			],
			"src/main/java/com/app/List.java":
				"package com.app;\nclass List { void add() {} }",
			"src/main/java/com/app/App.java": [
				"package com.app;",
				"import com.app.store.*;",
				"import java.util.List;",
				"import static com.app.Util.max;",
				"public class App implements Runnable {",
				"  private final Store store = Store.open();",
				"  private List list;",
				"  public void run() {",
				'    this.store.get("a");',
				"    list.add();",
				"    max(1);",
				"    new Store.Builder().build();",
				"    new Thread() { public void run() { stop(); run(); } };",
				'    for (var store : all()) store.get("b");',
				"  }",
				"  void stop() {}",
				"}",
			],
			"src/main/java/com/app/Util.java":
				"package com.app;\nclass Util { public static int max(int a) { return a; } }",
			"src/test/java/com/app/AppTest.java":
				"package com.app;\nclass AppTest { void test(App app) { app.stop(); } }",
		});
		await graph.index(root);

		const get = graph.context(root, "Store.get");
		// The line after the annotation, and the code with it.
		expect(get).toContain(
			"method Store.get (exported) — src/main/java/com/app/store/Store.java:6-6",
		);
		expect(get).toContain("Code:\n  @Override");
		expect(get).toContain("clean() line 6 → Base.clean in");
		expect(get).toContain("App.run — src/main/java/com/app/App.java:9");
		expect(get).toContain('+ 1 use of a "get" not linked');

		const run = graph.context(root, "App.run");
		expect(run).toContain("max() line 11 → Util.max in");
		expect(run).toContain("new Store.Builder line 12 → Builder in");
		expect(run).toContain("Builder.build in");
		// java.util.List, not the List of the package.
		expect(run).not.toContain("com/app/List.java");
		// From the test folder: the same package.
		expect(graph.context(root, "App.stop")).toContain(
			"AppTest.test — src/test/java/com/app/AppTest.java:2",
		);
		// The `run()` of the anonymous class is not App.run.
		expect(run).toContain("Used by: none found");
		expect(graph.context(root, "Store.java")).toContain("MAX_SIZE");
	});

	it("brings a database from before the typed languages up to date", async () => {
		const path = join(mkdtempSync(join(tmpdir(), "fc-old-")), "index.sqlite");
		const old = openDatabase(path, (db) =>
			db.exec(
				"CREATE TABLE code_refs (id INTEGER PRIMARY KEY, file_id INTEGER, from_symbol INTEGER, kind TEXT, name TEXT, receiver TEXT, line INTEGER, to_symbol INTEGER)",
			),
		);
		old.close();
		const root = project();
		const graph = new CodeGraph(path);
		await graph.index(root);
		expect(graph.context(root, "format")).toContain("User.render");
	});

	it("resolves relative imports written with .js to .ts files", () => {
		const paths = new Set(["src/a.ts", "src/lib/index.ts"]);
		expect(resolveModule("src/b.ts", "./a.js", paths)).toBe("src/a.ts");
		expect(resolveModule("src/b.ts", "./lib", paths)).toBe("src/lib/index.ts");
		expect(resolveModule("src/b.ts", "zod", paths)).toBeNull();
	});

	it("is offered as code_context locally, not on the shared server", async () => {
		const root = project();
		const deps = {
			stats: new Stats(),
			store: new Store(":memory:"),
			dataDir: root,
			code: new CodeGraph(":memory:"),
		};
		vi.stubEnv("CLAUDE_PROJECT_DIR", root); // the project the tools may read
		const local = await connect(createServer(deps));
		const answer = await call(local, "code_context", {
			symbol: "twice",
			cwd: root,
		});
		expect(answer.text).toContain("indexed 3 changed files of 3");
		expect(answer.text).toContain("User.render — src/user.ts:8");
		// One match: its code comes with it, so the agent need not read the file.
		expect(answer.text).toContain(
			"Code:\nexport const twice = (x: number) => x * 2;",
		);
		const guarded = await connect(
			createServer({
				...deps,
				protect: buildProtectConfig(
					{
						mode: "enforce",
						rules: [
							{
								id: "util",
								kind: "read_file",
								path: "**/util.ts",
								action: "deny",
								message: "no",
							},
						],
					},
					undefined,
				),
			}),
		);
		const hidden = await call(guarded, "code_context", {
			symbol: "twice",
			cwd: root,
		});
		expect(hidden.text).toContain("src/util.ts:7");
		expect(hidden.text).not.toContain("x * 2");

		const shared = await connect(createServer({ ...deps, shared: true }));
		const names = (await shared.listTools()).tools.map((t) => t.name);
		expect(names.filter((n) => n.startsWith("code_"))).toEqual([]);
		// The instructions only name tools that are offered.
		expect(local.getInstructions()).toContain("code_context");
		expect(shared.getInstructions()).not.toMatch(/code_|ctx_execute/);
		expect(shared.getInstructions()).toContain("ctx_search");
		const localNames = (await local.listTools()).tools.map((t) => t.name);
		expect(localNames).toEqual(
			expect.arrayContaining(["code_context", "code_impact", "code_search"]),
		);
		expect(
			(await call(local, "code_search", { query: "twice", cwd: root })).text,
		).toBe("function twice (exported) — src/util.ts:7-7");
		// A folder outside the project is refused.
		expect(
			(await call(local, "code_search", { query: "twice", cwd: tmpdir() }))
				.text,
		).toContain("outside the project");
		vi.unstubAllEnvs();
	});
});
