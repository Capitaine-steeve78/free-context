import {
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { paint, plain } from "../src/config-screen/paint.js";
import { ConfigScreen } from "../src/config-screen/screen.js";
import { openSettings } from "../src/config-screen/source.js";
import { screenLanguage } from "../src/config-screen/terminal.js";
import { Stats } from "../src/core/stats.js";
import { Store } from "../src/core/store.js";
import { FR } from "../src/dashboard/i18n/fr.js";
import { shippedPrices } from "../src/gateway/activity.js";
import { UserStore } from "../src/gateway/team.js";
import { createSharedServer } from "../src/shared/http.js";

const folders: string[] = [];
function folder(files: Record<string, string> = {}): string {
	const dir = mkdtempSync(join(tmpdir(), "free-context-config-"));
	folders.push(dir);
	for (const [name, text] of Object.entries(files))
		writeFileSync(join(dir, name), text);
	return dir;
}
afterAll(() => {
	for (const dir of folders) rmSync(dir, { recursive: true, force: true });
});

type Remote = Parameters<typeof openSettings>[1];

/** The screen on a data folder, with what a person does and sees. */
async function open(
	dataDir: string,
	{
		remote,
		columns = 120,
		rows = 300,
	}: { remote?: Remote; columns?: number; rows?: number } = {},
) {
	const quit = vi.fn();
	const redraw = vi.fn();
	const saveLanguage = vi.fn();
	const screen = new ConfigScreen({
		source: await openSettings(dataDir, remote),
		language: "en",
		strings: { fr: FR },
		saveLanguage,
		quit,
		redraw,
	});
	const lines = () => screen.render(columns, rows).lines.map(plain);
	const press = (...names: string[]) => {
		for (const name of names) screen.key(undefined, { name });
	};
	const type = (text: string) => {
		for (const character of text) screen.key(character, { name: character });
	};
	/** The line that has the focus, without its frame. */
	const focused = () =>
		(
			lines().find((line) =>
				/▌ {2}\S|▌ {3,}\S/.test(line.slice(columns >= 96 ? 28 : 0)),
			) ?? ""
		)
			.replace(/^.*▌\s*/, "")
			.replace(/\s*│$/, "");
	/** Moves down to the line that starts with this text. */
	const goTo = (text: string) => {
		press("home");
		for (let i = 0; i < 200; i++) {
			if (focused().startsWith(text)) return;
			press("down");
		}
		throw new Error(`Not found: ${text}\n${lines().join("\n")}`);
	};
	const save = async () => {
		redraw.mockClear();
		press("s");
		await vi.waitFor(() => expect(redraw).toHaveBeenCalled());
	};
	const text = () => lines().join("\n");
	return {
		screen,
		lines,
		text,
		press,
		type,
		focused,
		goTo,
		save,
		quit,
		saveLanguage,
	};
}
const saved = (dataDir: string, file: string) =>
	JSON.parse(readFileSync(join(dataDir, file), "utf8"));

describe("free-context config", () => {
	it("shows every settings file, group by group", async () => {
		const { text, press } = await open(folder());
		let all = "";
		for (let i = 0; i < 4; i++) {
			all += text();
			press("right");
		}
		for (const title of [
			"Updates",
			"Heavy sessions",
			"Resources",
			"Dev mode",
			"Search by meaning",
			"Web pages (team server)",
			"Sandbox",
			"Protect rules",
			"Remote access",
			"Gateway",
			"Model prices",
			"About",
		])
			expect(all).toContain(`> ${title}`);
	});

	it("changes a choice, a yes/no and a number, and saves only that file", async () => {
		const dataDir = folder();
		const { goTo, press, type, save, text } = await open(dataDir);
		goTo("Channel");
		press("return", "down", "return");
		goTo("Update automatically");
		press("space");
		expect(text()).toContain("General ●");
		expect(existsSync(join(dataDir, "update.json"))).toBe(false);
		await save();
		expect(saved(dataDir, "update.json")).toEqual({
			channel: "prerelease",
			auto: false,
			agent: true,
		});
		expect(text()).toContain("Updates: saved.");
		expect(text()).not.toContain("General ●");

		goTo("Advise to compact from");
		press("return");
		for (let i = 0; i < 6; i++) press("backspace");
		type("oops");
		press("return");
		expect(text()).toContain("Not a number: oops");
		for (let i = 0; i < 4; i++) press("backspace");
		type("5000");
		press("return");
		await save();
		expect(saved(dataDir, "session.json")).toEqual({ alertTokens: 5000 });
		expect(existsSync(join(dataDir, "sandbox.json"))).toBe(false);
	});

	it("refuses a wrong value and writes nothing", async () => {
		const dataDir = folder();
		const { goTo, press, type, save, text } = await open(dataDir);
		press("right", "right", "right");
		goTo("Keep the activity for");
		press("return", "backspace", "backspace");
		type("-3");
		press("return");
		await save();
		expect(text()).toContain("Gateway: not saved.");
		expect(existsSync(join(dataDir, "gateway.json"))).toBe(false);
	});

	it("adds a rule, then removes it", async () => {
		const dataDir = folder();
		const { goTo, press, type, save } = await open(dataDir);
		press("right", "right");
		const add = (text: string, value: string) => {
			goTo(text);
			press("return");
			type(value);
			press("return");
		};
		// The first "+ Add" is the one of the Docker images.
		goTo("Mode");
		press("down", "return");
		add("Rule name", "no-prod");
		add("Command matches", "deploy .*prod");
		goTo("Action");
		press("return", "down", "return");
		await save();
		expect(saved(dataDir, "protect.json")).toEqual({
			mode: "enforce",
			rules: [
				{
					id: "no-prod",
					command: "deploy .*prod",
					action: "deny",
					message: "",
				},
			],
		});
		goTo("[ Remove ]");
		press("return");
		await save();
		expect(saved(dataDir, "protect.json").rules).toEqual([]);
	});

	it("names the entries of a table", async () => {
		const dataDir = folder();
		const { goTo, press, type, save, text } = await open(dataDir);
		press("right", "right");
		for (const name of ["python", "shell"]) {
			goTo("[ + Add ]");
			press("return");
			goTo("Name");
			press("return");
			if (name === "shell") {
				type("python");
				press("return");
				expect(text()).toContain("Give a name that is not taken.");
				for (let i = 0; i < 6; i++) press("backspace");
			}
			type(name);
			press("return", "down", "return");
			type(`${name}:latest`);
			press("return");
			goTo(`▼ ${name}`);
			press("return");
		}
		await save();
		expect(saved(dataDir, "sandbox.json").images).toEqual({
			python: "python:latest",
			shell: "shell:latest",
		});
	});

	it("keeps the prices changed, and the model chosen for the savings", async () => {
		const dataDir = folder();
		const { goTo, press, type, save, focused, text } = await open(dataDir);
		const [first, second] = Object.keys(shippedPrices()) as [string, string];
		press("right", "right", "right");
		goTo(`► ${second}`);
		press("return", "down", "return");
		for (let i = 0; i < 5; i++) press("backspace");
		type("99");
		press("return");
		goTo("[ Back to the shipped price ]");
		await save();
		// The model of the "$ saved" card stays the first one, though only another was changed.
		expect(Object.keys(saved(dataDir, "prices.json"))).toEqual([first, second]);
		expect(saved(dataDir, "prices.json")[second].input).toBe(99);

		goTo("[ Back to the shipped price ]");
		press("return");
		expect(text()).not.toContain("Back to the shipped price");
		goTo('Model of the "$ saved" card');
		press("return");
		for (let i = 0; i < 100; i++) press("up");
		press("return");
		const chosen = Object.keys(shippedPrices()).sort()[0] as string;
		expect(focused()).toContain(chosen);
		await save();
		expect(Object.keys(saved(dataDir, "prices.json"))).toEqual([chosen]);
	});

	it("tells what was never chosen from a refusal", async () => {
		const dataDir = folder();
		const { goTo, press, save, focused } = await open(dataDir);
		press("right", "right");
		goTo("Allow remote access");
		expect(focused()).toContain("[-] default");
		press("space", "space");
		await save();
		expect(saved(dataDir, "remote.json")).toEqual({ enabled: false });
		press("delete");
		await save();
		expect(saved(dataDir, "remote.json")).toEqual({});
	});

	it("asks before making the search model on this machine", async () => {
		const { goTo, press, focused, text } = await open(folder());
		press("right");
		goTo("Make the model on this machine");
		press("return");
		expect(text()).toContain("135 MB downloaded from Hugging Face");
		press("return"); // Cancel has the focus
		expect(focused()).toContain("[-]");
		press("return", "left", "return");
		expect(focused()).toContain("[x] Yes");
	});

	it("asks before leaving unsaved changes", async () => {
		const { goTo, press, quit, text, screen } = await open(folder());
		goTo("Update automatically");
		press("space", "q");
		expect(text()).toContain("Quit without saving?");
		expect(text()).toContain("Not saved: Updates.");
		press("return");
		expect(quit).not.toHaveBeenCalled();
		press("q", "left", "return");
		expect(quit).toHaveBeenCalledOnce();
		screen.key("\x03", { name: "c", ctrl: true });
		screen.key("\x03", { name: "c", ctrl: true });
		expect(quit).toHaveBeenCalledTimes(2);
	});

	it("never takes a pasted text for keys", async () => {
		const { goTo, press, type, quit, focused } = await open(folder());
		press("paste-start");
		type("q s\n");
		press("paste-end");
		expect(quit).not.toHaveBeenCalled();
		press("right");
		goTo("Ollama address");
		press("return", "paste-start");
		type("http://host:1/\nq");
		press("paste-end", "return");
		expect(focused()).toContain("http://host:1/ q");
	});

	it("says that a file is broken, and shows nothing a terminal would obey", async () => {
		const dataDir = folder({
			"update.json": "{ oops",
			"sandbox.json": JSON.stringify({
				images: { "a\x1b[2Jb": "x\x1b]0;t\x07" },
			}),
		});
		const { text, press } = await open(dataDir);
		expect(text()).toContain("This file is not valid JSON.");
		press("right", "right");
		expect(text()).toContain("► a[2Jb");
		// biome-ignore lint/suspicious/noControlCharactersInRegex: what must not be there
		expect(text()).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f]/);
	});

	it("fills the terminal exactly, whatever its size, and keeps the focus in view", async () => {
		const dataDir = folder();
		for (const [columns, rows] of [
			[200, 50],
			[96, 20],
			[80, 24],
			[40, 12],
			[20, 5],
		] as const) {
			const { lines, press, screen } = await open(dataDir, { columns, rows });
			for (let group = 0; group < 4; group++) {
				for (let i = 0; i < 70; i++) {
					const shown = lines();
					expect(shown).toHaveLength(rows);
					for (const line of shown) expect([...line]).toHaveLength(columns);
					if (columns >= 80)
						expect(
							shown.some((line) =>
								line.slice(columns >= 96 ? 28 : 0).includes("▌"),
							),
						).toBe(true);
					press("down");
				}
				press("return");
				expect(screen.render(columns, rows).lines).toHaveLength(rows);
				press("escape", "right");
			}
		}
	});

	it("changes the language at once", async () => {
		const { press, text, saveLanguage } = await open(folder());
		press("return", "down", "return");
		expect(text()).toContain("> Mises à jour");
		expect(saveLanguage).toHaveBeenCalledWith("fr");
	});

	it("starts in the language chosen, else the system's", () => {
		const env = (LANG: string) => ({ LANG });
		expect(screenLanguage(folder(), env("fr_FR.UTF-8"))).toBe("fr");
		expect(screenLanguage(folder(), env("en_GB.UTF-8"))).toBe("en");
		const chosen = folder({ "config-screen.json": '{ "language": "fr" }' });
		expect(screenLanguage(chosen, env("en_GB.UTF-8"))).toBe("fr");
	});

	it("draws with the colors the terminal has", () => {
		expect(paint([["accent", "x"]], 24)).toContain("38;2;45;212;191");
		expect(paint([["accent", "x"]], 8)).toContain("38;5;43");
		expect(paint([["accent", "x"]], 4)).toContain("36");
		expect(paint([["accent", "x"]], 1)).toBe("\x1b[0mx\x1b[0m");
	});
});

describe("free-context config on a light client", () => {
	it("changes the team server's settings for an admin, nothing for a member", async () => {
		const server = folder();
		const users = new UserStore(join(server, "gateway.sqlite"));
		const tokens = {
			admin: users.add("root", "admin"),
			member: users.add("alice", "member"),
		};
		const stats = new Stats(join(server, "stats.sqlite"));
		const store = new Store(join(server, "index.sqlite"));
		const http = createSharedServer(
			{
				stats,
				store,
				dataDir: server,
			},
			users,
			false,
		);
		await new Promise<void>((done) => http.listen(0, "127.0.0.1", done));
		const address = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
		try {
			const client = folder();
			const admin = await open(client, {
				remote: { server: address, token: tokens.admin },
			});
			expect(admin.text()).toContain("Settings of the team");
			admin.goTo("Update automatically");
			admin.press("space");
			await admin.save();
			expect(saved(server, "update.json").auto).toBe(false);
			expect(existsSync(join(client, "update.json"))).toBe(false);

			const member = await open(client, {
				remote: { server: address, token: tokens.member },
			});
			expect(member.text()).toContain("Only an admin of the team server");
			expect(member.text()).not.toContain("> Updates");
			expect(member.text()).toContain("> About");
		} finally {
			http.close();
			// Windows does not delete a folder whose databases are open.
			for (const database of [users, stats, store]) database.close();
		}
	});
});
