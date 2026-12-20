import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CodeGraph, resolveModule } from "../src/code/graph.js";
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
		expect(format).toContain("helper() line 2 → helper in src/util.ts:4");
		// `list.format()` may or may not be this function: counted, not guessed.
		expect(format).toContain('+ 1 other use of a "format" could not be linked');

		const render = graph.context(root, "User.render");
		expect(render).toContain("this.save() line 7 → Base.save in src/base.ts:2");
		expect(render).toContain("util.twice() line 8 → twice in src/util.ts:7");
		// `new User().render()` would need types: counted as a possible use, not linked.
		expect(render).toContain('+ 1 other use of a "render"');

		const base = graph.context(root, "Base");
		expect(base).toContain("User — src/user.ts:4 (extends)");
		expect(graph.context(root, "Named")).toContain("(implements)");
		expect(graph.context(root, "User")).toContain(
			"Imports of src/user.ts (2):",
		);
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
		expect(graph.context(root, "User.render")).toContain("not linked");
		expect(graph.context(root, "format")).toContain(
			"User.render — src/user.ts:8",
		);
	});

	it("suggests close names for an unknown symbol", async () => {
		const root = project();
		const graph = new CodeGraph(":memory:");
		await graph.index(root);
		expect(graph.context(root, "rend")).toContain("Close names: User.render");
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
		const local = await connect(createServer(deps));
		const answer = await call(local, "code_context", {
			symbol: "twice",
			cwd: root,
		});
		expect(answer.text).toContain("indexed 3 changed files of 3");
		expect(answer.text).toContain("User.render — src/user.ts:8");

		const shared = await connect(createServer({ ...deps, shared: true }));
		const names = (await shared.listTools()).tools.map((t) => t.name);
		expect(names).not.toContain("code_context");
	});
});
