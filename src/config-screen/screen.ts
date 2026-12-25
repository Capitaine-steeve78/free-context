// The screen of `free-context config`: the dashboard's Settings tab, in a terminal. It holds what
// is shown and what each key does; terminal.ts draws it and sends it the keys.
import type { Key } from "node:readline";
import { errorMessage } from "../core/errors.js";
import { CONFIGS, SETTING_GROUPS } from "../dashboard/settings-text.js";
import {
	complete,
	formRows,
	type Path,
	putFirst,
	type Row,
	renamed,
	type Schema,
	type Translate,
	withValue,
} from "./form.js";
import {
	after,
	clean,
	fitTo,
	type Line,
	plain,
	type Style,
	widthOf,
	wrap,
} from "./paint.js";
import type { SettingsFile, SettingsSource } from "./source.js";

export const LANGUAGES = { en: "English", fr: "Français" } as const;
export type Language = keyof typeof LANGUAGES;

export interface ScreenOptions {
	source: SettingsSource;
	language: Language;
	/** The texts of a language, by their English one. */
	strings: Partial<Record<Language, Record<string, string>>>;
	/** Keeps the language chosen. */
	saveLanguage(language: Language): void;
	/** Shown first, in the status line. */
	notice?: (t: Translate) => string | undefined;
	quit(): void;
	/** Something changed without a key: a save has ended. */
	redraw(): void;
}

interface Panel {
	name: string;
	file: SettingsFile;
	draft: unknown;
	/** What is saved, to know what has changed. */
	saved: string;
	/** The file is not valid JSON. */
	broken: boolean;
}

type Popup =
	| {
			kind: "pick";
			title: string;
			choices: { label: string; value: string | undefined }[];
			index: number;
			pick(value: string | undefined): void;
	  }
	| {
			kind: "ask";
			title: string;
			text: string;
			yes: string;
			danger: boolean;
			onYes: boolean;
			agree(): void;
	  };

/** Something the arrows stop on: its lines on the page, and what Enter does. */
interface Stop {
	id: string;
	from: number;
	to: number;
	panel?: Panel;
	row?: Row;
	act?(): void;
}

interface Page {
	lines: Line[];
	stops: Stop[];
	/** Where the text being typed has its cursor. */
	cursor?: { x: number; y: number };
}

/** As the dashboard does under this width, the groups go on top. */
const WIDE = 96;
const SIDE = 28;

export class ConfigScreen {
	readonly #options: ScreenOptions;
	#language: Language;
	readonly #panels: Panel[] = [];
	#group = Object.keys(SETTING_GROUPS)[0] as string;
	readonly #open = new Set<string>();
	/** The stop that has the focus, and its place, for when it disappears. */
	#focus = "";
	#index = 0;
	#scroll = 0;
	#edit:
		| { text: string[]; at: number; done(text: string): boolean }
		| undefined;
	#popup: Popup | undefined;
	#status: { text: string; ok: boolean } | undefined;
	#pasting = false;
	#saving = false;
	#size = { columns: 80, rows: 24 };

	constructor(options: ScreenOptions) {
		this.#options = options;
		this.#language = options.language;
		for (const name of Object.keys(CONFIGS)) {
			const file = options.source.files.get(name);
			if (file) this.#panels.push(open(name, file));
		}
		const notice = options.notice?.(this.t);
		if (notice) this.#status = { text: notice, ok: true };
	}

	readonly t: Translate = (text, values = {}) =>
		(this.#options.strings[this.#language]?.[text] ?? text).replace(
			/\{(\w+)\}/g,
			(all, key: string) => clean(values[key] ?? all),
		);

	/** A member of a team changes nothing on the server: only the language is left. */
	get #groups(): string[] {
		const all = Object.keys(SETTING_GROUPS);
		return this.#panels.length > 0 ? all : all.slice(0, 1);
	}

	// --- Keys ---

	key(text: string | undefined, key: Key): void {
		// A pasted text never acts as keys: it only goes in the field being edited.
		if (key.name === "paste-start" || key.name === "paste-end") {
			this.#pasting = key.name === "paste-start";
			return;
		}
		if (this.#pasting) {
			if (this.#edit && text) this.#type(text);
			return;
		}
		if (key.ctrl && key.name === "c") {
			this.#leave();
			return;
		}
		// The answer of a save replaces what is shown: nothing is typed meanwhile.
		if (this.#saving) return;
		if (this.#popup) {
			this.#popupKey(this.#popup, key);
			return;
		}
		if (this.#edit) {
			this.#editKey(text, key);
			return;
		}
		this.#status = undefined;
		const page = this.#page();
		const stop = page.stops[this.#index];
		switch (key.name) {
			case "up":
				this.#move(page, -1);
				return;
			case "down":
				this.#move(page, 1);
				return;
			case "pageup":
				this.#move(page, -6);
				return;
			case "pagedown":
				this.#move(page, 6);
				return;
			case "home":
				this.#move(page, -page.stops.length);
				return;
			case "end":
				this.#move(page, page.stops.length);
				return;
			case "left":
				this.#turn(-1);
				return;
			case "right":
				this.#turn(1);
				return;
			case "tab":
				this.#turn(key.shift ? -1 : 1);
				return;
			case "return":
			case "enter":
			case "space":
				stop?.act?.();
				return;
			case "backspace":
			case "delete":
				// Back to "not set": the default then applies.
				if (stop?.panel && stop.row?.kind === "field")
					this.#set(stop.panel, stop.row.path, undefined);
				return;
			case "s":
				if (stop?.panel) this.#save(stop.panel);
				return;
			case "q":
			case "escape":
				this.#leave();
				return;
		}
	}

	#move(page: Page, by: number): void {
		this.#index = clamp(this.#index + by, page.stops.length);
		this.#focus = page.stops[this.#index]?.id ?? "";
	}

	#turn(by: number): void {
		const groups = this.#groups;
		const at = groups.indexOf(this.#group) + by + groups.length;
		this.#group = groups[at % groups.length] as string;
		this.#focus = "";
		this.#index = 0;
		this.#scroll = 0;
	}

	#leave(): void {
		if (!this.#panels.some(isChanged)) {
			this.#options.quit();
			return;
		}
		// Ctrl+C twice always leaves.
		if (this.#popup?.kind === "ask" && this.#popup.danger) {
			this.#options.quit();
			return;
		}
		this.#edit = undefined;
		this.#popup = {
			kind: "ask",
			title: this.t("Quit without saving?"),
			text: this.t("Not saved: {names}.", {
				names: this.#panels
					.filter(isChanged)
					.map((panel) => this.#title(panel.name))
					.join(", "),
			}),
			yes: this.t("Quit"),
			danger: true,
			onYes: false,
			agree: this.#options.quit,
		};
	}

	#popupKey(popup: Popup, { name }: Key): void {
		if (name === "escape" || name === "q") this.#popup = undefined;
		else if (popup.kind === "pick") {
			const last = popup.choices.length;
			if (name === "up") popup.index = clamp(popup.index - 1, last);
			else if (name === "down") popup.index = clamp(popup.index + 1, last);
			else if (name === "pageup") popup.index = clamp(popup.index - 6, last);
			else if (name === "pagedown") popup.index = clamp(popup.index + 6, last);
			else if (name === "return" || name === "enter" || name === "space") {
				this.#popup = undefined;
				popup.pick(popup.choices[popup.index]?.value);
			}
		} else if (["left", "right", "tab", "up", "down"].includes(name ?? ""))
			popup.onYes = !popup.onYes;
		else if (name === "return" || name === "enter" || name === "space") {
			this.#popup = undefined;
			if (popup.onYes) popup.agree();
		}
	}

	#type(text: string): void {
		const edit = this.#edit;
		const typed = [...clean(text)];
		edit?.text.splice(edit.at, 0, ...typed);
		if (edit) edit.at += typed.length;
	}

	#editKey(text: string | undefined, key: Key): void {
		const edit = this.#edit;
		if (!edit) return;
		if (key.name === "escape") this.#edit = undefined;
		else if (key.name === "return" || key.name === "enter") {
			if (edit.done(edit.text.join("").trim())) this.#edit = undefined;
		} else if (key.name === "left") edit.at = Math.max(0, edit.at - 1);
		else if (key.name === "right")
			edit.at = Math.min(edit.text.length, edit.at + 1);
		else if (key.name === "home") edit.at = 0;
		else if (key.name === "end") edit.at = edit.text.length;
		else if (key.name === "backspace") {
			if (edit.at > 0) edit.text.splice(--edit.at, 1);
		} else if (key.name === "delete") edit.text.splice(edit.at, 1);
		else if (text && !key.ctrl && !key.meta && key.name !== "tab")
			this.#type(text);
	}

	// --- Changes ---

	#title(name: string): string {
		return this.t(CONFIGS[name]?.[0] ?? name);
	}

	#set(panel: Panel, path: Path, value: unknown): void {
		panel.draft = withValue(panel.draft, path, value);
	}

	#save(panel: Panel): void {
		if (this.#saving) return;
		this.#saving = true;
		const title = this.#title(panel.name);
		this.#options.source
			.save(panel.name, complete(panel.file.schema as Schema, panel.draft))
			.then(
				(file) => {
					Object.assign(panel, open(panel.name, file));
					this.#status = {
						ok: true,
						text: this.t("{title}: saved. Takes effect: {when}", {
							title,
							when: this.t(file.appliesWhen),
						}),
					};
				},
				(error: unknown) => {
					this.#status = {
						ok: false,
						text: this.t("{title}: not saved. {error}", {
							title,
							error: errorMessage(error),
						}),
					};
				},
			)
			.finally(() => {
				this.#saving = false;
				this.#options.redraw();
			});
	}

	/** What Enter does on a row. */
	#act(panel: Panel, row: Row): void {
		switch (row.kind) {
			case "field":
				this.#change(panel, row);
				return;
			case "name":
				this.#write(row.name, (name) => {
					if (name === row.name) return true;
					const table = at(panel.draft, row.path);
					if (!name || Object.hasOwn(Object(table), name)) {
						this.#status = {
							ok: false,
							text: this.t("Give a name that is not taken."),
						};
						return false;
					}
					this.#set(panel, row.path, renamed(table, row.name, name));
					// Its rows are named after it: it stays open, with the focus.
					const id = (each: string) =>
						[panel.name, ...row.path, each].join("\0");
					this.#open.add(`${id(name)}\0entry`);
					this.#focus = `${id(name)}\0name`;
					return true;
				});
				return;
			case "first":
				this.#pick(
					row.label,
					[...row.names].sort(),
					row.names[0],
					false,
					(name) =>
						this.#set(
							panel,
							row.path,
							putFirst(at(panel.draft, row.path), name as string),
						),
				);
				return;
			case "entry":
				if (!this.#open.delete(row.id)) this.#open.add(row.id);
				return;
			case "add": {
				// The new item is empty and open: its fields say what is needed.
				if (at(panel.draft, row.path) === undefined)
					this.#set(panel, row.path, isText(panel, row.path) ? "" : {});
				const id = [panel.name, ...row.path].join("\0");
				this.#open.add(`${id}\0entry`);
				this.#focus = `${id}\0entry`;
				return;
			}
			case "remove": {
				const id = (path: Path) => [panel.name, ...path].join("\0");
				const list = row.path.slice(0, -1);
				const isList = typeof row.path.at(-1) === "number";
				// The items after it take its number: closed, so that none opens in its place.
				for (const each of this.#open)
					if (each.startsWith(id(isList ? list : row.path)))
						this.#open.delete(each);
				this.#set(panel, row.path, undefined);
				// Its rows are gone: the focus stays in this list, on "+ Add".
				const items = at(panel.draft, list);
				const next = isList ? (items as unknown[]).length : "";
				this.#focus = `${id([...list, next])}\0add`;
				return;
			}
			case "reset":
				this.#set(panel, row.path, row.value);
				this.#focus = `${[panel.name, ...row.path].join("\0")}\0entry`;
				return;
		}
	}

	#write(text: string, done: (text: string) => boolean): void {
		const characters = [...clean(text)];
		this.#edit = { text: characters, at: characters.length, done };
	}

	#pick(
		title: string,
		values: string[],
		current: unknown,
		optional: boolean,
		pick: (value: string | undefined) => void,
	): void {
		const choices: { label: string; value: string | undefined }[] = values.map(
			(value) => ({ label: value, value }),
		);
		if (optional) choices.unshift({ label: "—", value: undefined });
		const index = choices.findIndex(({ value }) => value === current);
		this.#popup = {
			kind: "pick",
			title,
			choices,
			index: Math.max(0, index),
			pick,
		};
	}

	#change(panel: Panel, row: Extract<Row, { kind: "field" }>): void {
		const { schema, path, value } = row;
		if (schema.enum) {
			this.#pick(row.label, schema.enum, value, row.optional, (choice) =>
				this.#set(panel, path, choice),
			);
			return;
		}
		if (schema.type === "boolean") {
			// Same agreement as in the dashboard: without it, no search by meaning.
			if (panel.name === "embeddings" && path[0] === "makeHere" && !value) {
				this.#popup = {
					kind: "ask",
					title: this.t(
						"Make the search model on this machine when the Free-Context CDN does not have it?",
					),
					text: this.t(
						"135 MB downloaded from Hugging Face, about a minute. Without it, search by meaning is not available: searches use words only.",
					),
					yes: this.t("Make it here"),
					danger: false,
					onYes: false,
					agree: () => this.#set(panel, path, true),
				};
				return;
			}
			this.#set(panel, path, value !== true);
			return;
		}
		const isNumber = schema.type === "number" || schema.type === "integer";
		this.#write(value === undefined ? "" : String(value), (text) => {
			const number = Number(text.replace(",", "."));
			if (isNumber && text && !Number.isFinite(number)) {
				this.#status = {
					ok: false,
					text: this.t("Not a number: {text}", { text }),
				};
				return false;
			}
			this.#status = undefined;
			this.#set(
				panel,
				path,
				text === "" ? undefined : isNumber ? number : text,
			);
			return true;
		});
	}

	// --- What is shown ---

	/** The whole screen, one line per row, and where the terminal's cursor goes. */
	render(
		columns: number,
		rows: number,
	): { lines: Line[]; cursor?: { x: number; y: number } } {
		this.#size = { columns, rows };
		const wide = columns >= WIDE;
		const left = wide ? SIDE + 3 : 1;
		const top = wide ? [] : this.#top(columns);
		const bottom = this.#bottom(columns - left);
		const height = Math.max(1, rows - top.length - bottom.length);
		const page = this.#page();
		const stop = page.stops[this.#index];
		if (stop) {
			const last = this.#index === page.stops.length - 1;
			const from = this.#index === 0 ? 0 : stop.from - 1;
			const to = last ? page.lines.length : stop.to + 1;
			// The end first: of a stop taller than the screen, the start is shown.
			this.#scroll = Math.max(this.#scroll, to - height);
			this.#scroll = Math.min(this.#scroll, from);
		}
		this.#scroll = Math.max(
			0,
			Math.min(this.#scroll, page.lines.length - height),
		);
		const shown = page.lines.slice(this.#scroll, this.#scroll + height);
		while (shown.length < height) shown.push([]);
		const main = [...shown, ...bottom];
		const side = wide ? this.#side(rows) : [];
		let lines = [
			...top,
			...main.map(
				(line, i): Line =>
					wide
						? [
								...fitTo(side[i] ?? [], SIDE),
								["line", "│"],
								["text", "  "],
								...line,
							]
						: [["text", " "], ...line],
			),
		]
			.slice(0, rows)
			.map((line) => fitTo(line, columns));
		if (this.#popup) lines = this.#over(lines, this.#popup, columns);
		const cursor = page.cursor;
		const y = cursor ? cursor.y - this.#scroll + top.length : -1;
		return cursor && !this.#popup && y >= top.length && y < rows
			? { lines, cursor: { x: cursor.x + left, y } }
			: { lines };
	}

	#side(rows: number): Line[] {
		const { info, server } = this.#options.source;
		const texts = (text: string): Line[] =>
			wrap(text, SIDE - 4).map((line) => [["dim", `  ${line}`]]);
		const lines: Line[] = [
			[],
			[
				["accent", "  $ "],
				["title", "Free-Context"],
			],
			...texts(`v${info.version}`),
			[],
			...texts(
				server
					? this.t("Settings of the team server {server}.", { server })
					: this.t("The settings of this machine."),
			),
			...(server ? [] : texts(clean(info.dataDir))),
			[],
		];
		for (const group of this.#groups) {
			const chosen = group === this.#group;
			lines.push([
				["accent", chosen ? "  ▌ " : "    "],
				[chosen ? "title" : "dim", this.t(group)],
				["accent", this.#changedIn(group) ? " ●" : ""],
			]);
			lines.push([]);
		}
		return lines.slice(0, rows);
	}

	/** On a narrow terminal: the name, then the groups side by side. */
	#top(columns: number): Line[] {
		const { info, server } = this.#options.source;
		const groups: Line = [["text", " "]];
		for (const group of this.#groups) {
			const mark = this.#changedIn(group) ? " ●" : "";
			groups.push(
				[group === this.#group ? "fill" : "text", ` ${this.t(group)}${mark} `],
				["text", " "],
			);
		}
		// Too many for the width: the chosen one stays in view.
		const at = groups.findIndex(([style]) => style === "fill");
		const end = widthOf(groups.slice(0, at + 1));
		return [
			[
				["accent", " $ "],
				["title", "Free-Context"],
				["dim", `  v${info.version}  ${clean(server ?? info.dataDir)}`],
			],
			after(groups, Math.max(0, end - columns)),
			[["line", "─".repeat(columns)]],
		];
	}

	#changedIn(group: string): boolean {
		return this.#panels.some(
			(panel) =>
				SETTING_GROUPS[group]?.includes(panel.name) && isChanged(panel),
		);
	}

	#bottom(width: number): Line[] {
		const { text = "", ok = true } = this.#status ?? {};
		const status = text
			? text
					.split("\n")
					.flatMap((line) => wrap(clean(line), width - 4))
					.slice(0, 4)
			: [""];
		const keys = this.#edit
			? this.t("Enter: confirm   Esc: cancel   Empty: the default")
			: this.#popup
				? this.t("Arrows: choose   Enter: confirm   Esc: cancel")
				: this.t(
						"Up/Down: move   Enter: change   Left/Right: section   s: save   q: quit",
					);
		return [
			[["line", "─".repeat(Math.max(0, width - 1))]],
			...status.map(
				(line, i): Line => [
					[ok ? "accent" : "error", line && (i === 0 ? "> " : "  ") + line],
				],
			),
			...wrapKeys(keys, width - 2).map((line): Line => [["dim", line]]),
		];
	}

	/** The panels of the group: their lines, and where the arrows stop. */
	#page(): Page {
		const { columns } = this.#size;
		const width = Math.min(
			columns >= WIDE ? columns - SIDE - 4 : columns - 2,
			120,
		);
		const page: Page = { lines: [], stops: [] };
		page.lines.push([]);
		const intro =
			this.#panels.length > 0
				? this.t(
						"Each section is saved on its own, after a check: a wrong value is refused and nothing changes.",
					)
				: this.t("Only an admin of the team server can see or change this.");
		for (const line of wrap(intro, width)) page.lines.push([["dim", line]]);
		const names = SETTING_GROUPS[this.#group] ?? [];
		if (names.includes("language")) this.#languagePanel(page, width);
		for (const panel of this.#panels)
			if (names.includes(panel.name)) this.#panel(page, panel, width);
		if (names.includes("language")) this.#about(page, width);

		// The focus follows its row; when it is gone, the one at its place.
		const found = page.stops.findIndex(({ id }) => id === this.#focus);
		this.#index = found >= 0 ? found : clamp(this.#index, page.stops.length);
		const stop = page.stops[this.#index];
		this.#focus = stop?.id ?? "";
		// The bar on the left of what has the focus, in the border of its panel.
		for (let y = stop?.from ?? 0; y < (stop?.to ?? 0); y++)
			page.lines[y] = [["accent", "▌"], ...after(page.lines[y] ?? [], 1)];
		return page;
	}

	/** Whether a stop being drawn has the focus. */
	#has(page: Page, id: string): boolean {
		return this.#focus ? this.#focus === id : page.stops.length === this.#index;
	}

	/** A box with a title, as the dashboard's panels. `content` adds lines through `put`. */
	#box(
		page: Page,
		width: number,
		title: string,
		about: string,
		content: (put: (line: Line) => void, inner: number) => void,
	): void {
		const inner = width - 6;
		const put = (line: Line) =>
			page.lines.push([
				["line", "│  "],
				...fitTo(line, inner),
				["line", "  │"],
			]);
		page.lines.push([], [["line", `┌${"─".repeat(Math.max(0, width - 2))}┐`]]);
		put([
			["accent", "> "],
			["title", title],
		]);
		for (const line of wrap(about, Math.min(inner, 76))) put([["dim", line]]);
		put([]);
		content(put, inner);
		page.lines.push([["line", `└${"─".repeat(Math.max(0, width - 2))}┘`]]);
	}

	#languagePanel(page: Page, width: number): void {
		this.#box(
			page,
			width,
			this.t("Language"),
			this.t("The language of this screen, on this machine."),
			(put, inner) => {
				const from = page.lines.length;
				put(
					columnsOf(
						[["text", this.t("Language")]],
						[["input", ` ${LANGUAGES[this.#language]} ▼ `]],
						inner,
					),
				);
				page.stops.push({
					id: "language",
					from,
					to: page.lines.length,
					act: () => {
						const codes = Object.keys(LANGUAGES) as Language[];
						this.#popup = {
							kind: "pick",
							title: this.t("Language"),
							choices: codes.map((code) => ({
								label: LANGUAGES[code],
								value: code,
							})),
							index: codes.indexOf(this.#language),
							pick: (code) => {
								this.#language = code as Language;
								try {
									this.#options.saveLanguage(this.#language);
								} catch (error) {
									this.#status = { ok: false, text: errorMessage(error) };
								}
							},
						};
					},
				});
			},
		);
	}

	#panel(page: Page, panel: Panel, width: number): void {
		const { name, file } = panel;
		const about = this.t(CONFIGS[name]?.[1] ?? "");
		this.#box(page, width, this.#title(name), about, (put, inner) => {
			if (panel.broken)
				for (const line of wrap(
					this.t(
						"This file is not valid JSON. Saving here replaces it: {file}",
						{ file: file.file },
					),
					inner,
				))
					put([["error", line]]);
			if (file.modelCores)
				put([
					[
						"text",
						this.t("Now: {count} core(s) for search by meaning.", {
							count: file.modelCores,
						}),
					],
				]);
			const rows = formRows({
				name,
				schema: file.schema as Schema,
				value: panel.draft,
				open: this.#open,
				shipped: file.shipped,
				t: this.t,
			});
			for (const row of rows) this.#row(page, panel, row, put, inner);

			if (file.defaultRules) {
				const id = "protect\0default";
				const open = this.#open.has(id);
				const stop = (key: string, line: Line, act?: () => void) => {
					const from = page.lines.length;
					put(line);
					const to = page.lines.length;
					page.stops.push({ id: key, from, to, ...(act ? { act } : {}) });
				};
				put([]);
				stop(
					id,
					[
						["accent", open ? "▼ " : "► "],
						["text", this.t("Default rules (always on, weakest level)")],
					],
					() => {
						if (!this.#open.delete(id)) this.#open.add(id);
					},
				);
				if (open)
					for (const rule of file.defaultRules)
						stop(`${id}\0${rule.id}`, [
							["bright", `  ${clean(rule.id)}`],
							["dim", `  ${rule.action}  ${clean(rule.message)}`],
						]);
			}

			space(page, put);
			put([["line", "- ".repeat(inner / 2)]]);
			const id = `${name}\0save`;
			const from = page.lines.length;
			const changed = isChanged(panel);
			const style: Style = this.#has(page, id)
				? "fill"
				: changed
					? "accent"
					: "dim";
			const button: Line = [
				[style, `[ ${this.t("Save")} ]`],
				["accent", changed ? " ● " : "   "],
			];
			const when = wrap(
				this.t("Takes effect: {when}", { when: this.t(file.appliesWhen) }),
				Math.max(10, inner - widthOf(button)),
			);
			when.forEach((line, i) => {
				put([
					...(i === 0
						? button
						: ([["text", " ".repeat(widthOf(button))]] as Line)),
					["dim", line],
				]);
			});
			page.stops.push({
				id,
				from,
				to: page.lines.length,
				panel,
				act: () => this.#save(panel),
			});
		});
	}

	#row(
		page: Page,
		panel: Panel,
		row: Row,
		put: (line: Line) => void,
		inner: number,
	): void {
		const indent = "  ".repeat(row.depth);
		const from = page.lines.length;
		const helpLines = (help: string | undefined) => {
			// Beside the values where there is room, as in the dashboard.
			const width = inner >= 90 ? Math.floor(inner / 2) - 2 : inner;
			if (help)
				for (const line of wrap(help, Math.max(10, width - indent.length)))
					put([["dim", indent + line]]);
		};
		if (row.kind === "heading") {
			space(page, put);
			put([["accent", indent + clean(row.label)]]);
			helpLines(row.help);
			return;
		}
		const focused = this.#has(page, row.id);
		const editing = focused ? this.#edit : undefined;
		if (row.kind === "entry")
			put([
				["accent", `${indent}${row.open ? "▼" : "►"} `],
				[focused ? "title" : "text", clean(row.label)],
				["accent", row.changed ? " ✎" : ""],
				["dim", `  ${clean(row.summary)}`],
			]);
		else if (
			row.kind === "add" ||
			row.kind === "remove" ||
			row.kind === "reset"
		)
			put([
				["text", indent],
				[
					focused
						? row.kind === "remove"
							? "fill-error"
							: "fill"
						: row.kind === "remove"
							? "error"
							: "accent",
					`[ ${row.label} ]`,
				],
			]);
		else {
			const start = valueColumn(inner);
			const room = inner - start - 1;
			let value: Line;
			if (editing) {
				// A long text slides so that the cursor stays in view.
				const skip = Math.max(0, editing.at - room + 2);
				const shown = editing.text.slice(skip, skip + room - 1).join("");
				value = [["input", ` ${shown.padEnd(room - 1)}`]];
				page.cursor = {
					x: 3 + start + 1 + editing.at - skip,
					y: page.lines.length,
				};
			} else value = this.#value(row, room);
			const names = wrap(clean(row.label), start - 1 - indent.length);
			names.forEach((name, i) => {
				put(
					columnsOf(
						[[focused ? "title" : "text", indent + name]],
						i === 0 ? value : [],
						inner,
					),
				);
			});
			if (row.kind === "field") helpLines(row.help);
		}
		page.stops.push({
			id: row.id,
			from,
			to: page.lines.length,
			panel,
			row,
			act: () => this.#act(panel, row),
		});
		// Some air between the fields, not between the lines of a table.
		if (row.kind === "field" && row.help) put([]);
	}

	#value(
		row: Extract<Row, { kind: "field" | "name" | "first" }>,
		room: number,
	): Line {
		if (row.kind === "name") return box(row.name, room);
		if (row.kind === "first") return box(row.names[0] ?? "", room, " ▼");
		const { schema, value } = row;
		if (schema.enum) return box(value ?? "—", room, " ▼");
		if (schema.type === "boolean")
			return value === undefined
				? [["dim", `[-] ${this.t("default")}`]]
				: value === true
					? [
							["accent", "[x] "],
							["bright", this.t("Yes")],
						]
					: [["text", `[ ] ${this.t("No")}`]];
		return value === undefined ? [["input", "  —  "]] : box(value, room);
	}

	#about(page: Page, width: number): void {
		const { info, server } = this.#options.source;
		const installation = info.standalone
			? this.t("Published binary")
			: info.builtFrom
				? this.t("Built from {source}", { source: info.builtFrom })
				: this.t("Run from the source code");
		const automatic = info.standalone && info.auto && info.channel !== "main";
		const facts: [string, string][] = [
			[this.t("Version"), info.version],
			[this.t("Installation"), installation],
			[
				this.t("Mode"),
				server
					? this.t("Light client of {server}", { server })
					: this.t("This machine only"),
			],
			[this.t("Update channel"), info.channel],
			[this.t("Automatic updates"), this.t(automatic ? "Yes" : "No")],
			[this.t("System"), info.system],
			["Node.js", info.node],
			[this.t("Program"), info.program],
			[this.t("Data"), info.dataDir],
		];
		this.#box(
			page,
			width,
			this.t("About"),
			this.t("The Free-Context of this machine."),
			(put, inner) => {
				const from = page.lines.length;
				const start = valueColumn(inner);
				for (const [label, value] of facts)
					wrap(clean(value), inner - start).forEach((line, i) => {
						put(
							columnsOf(
								[["text", i === 0 ? label : ""]],
								[["bright", line]],
								inner,
							),
						);
					});
				page.stops.push({ id: "about", from, to: page.lines.length });
			},
		);
	}

	/** A popup in the middle of the screen; what is behind fades. */
	#over(lines: Line[], popup: Popup, columns: number): Line[] {
		const width = Math.min(columns - 2, 64);
		const inner = width - 6;
		const title = wrap(popup.title, inner - 4);
		const content: Line[] = title.map(
			(line, i): Line => [
				["accent", i === 0 ? "> " : "  "],
				["title", line],
				["blink", i === title.length - 1 ? " _" : ""],
			],
		);
		content.push([]);
		if (popup.kind === "ask") {
			for (const line of wrap(popup.text, inner))
				content.push([["text", line]]);
			content.push(
				[],
				[
					[
						popup.onYes
							? popup.danger
								? "fill-error"
								: "fill"
							: popup.danger
								? "error"
								: "accent",
						`[ ${popup.yes} ]`,
					],
					["text", "  "],
					[popup.onYes ? "text" : "fill", `[ ${this.t("Cancel")} ]`],
				],
			);
		} else {
			// A long list scrolls around the choice.
			const height = Math.max(
				3,
				Math.min(popup.choices.length, lines.length - 8),
			);
			const from = Math.max(
				0,
				Math.min(
					popup.index - Math.floor(height / 2),
					popup.choices.length - height,
				),
			);
			popup.choices.slice(from, from + height).forEach(({ label }, i) => {
				const chosen = from + i === popup.index;
				content.push(
					chosen
						? [["fill", `> ${clean(label)} `]]
						: [["text", `  ${clean(label)}`]],
				);
			});
		}
		const framed: Line[] = [
			[["accent", `┌${"─".repeat(width - 2)}┐`]],
			...content.map(
				(line): Line => [
					["accent", "│  "],
					...fitTo(line, inner),
					["accent", "  │"],
				],
			),
			[["accent", `└${"─".repeat(width - 2)}┘`]],
		];
		const x = Math.floor((columns - width) / 2);
		const y = Math.max(0, Math.floor((lines.length - framed.length) / 2));
		return lines.map((line, i): Line => {
			const behind: Line = [["behind", plain(line)]];
			const over = framed[i - y];
			return over
				? [...fitTo(behind, x), ...over, ...after(behind, x + width)]
				: behind;
		});
	}
}

/** The help on the keys, cut between two of them (three spaces), not inside one. */
function wrapKeys(keys: string, width: number): string[] {
	const lines = [""];
	for (const key of keys.split("   ")) {
		const longer = `${lines.at(-1)}${lines.at(-1) ? "   " : ""}${key}`;
		if (longer.length <= width || !lines.at(-1))
			lines[lines.length - 1] = longer;
		else lines.push(key);
	}
	return lines;
}

/** A blank line, unless there is one already. */
function space(page: Page, put: (line: Line) => void): void {
	if (/[^\s│]/.test(plain(page.lines.at(-1) ?? []))) put([]);
}

const clamp = (index: number, count: number) =>
	Math.max(0, Math.min(index, count - 1));

function open(name: string, file: SettingsFile): Panel {
	let draft: unknown;
	let broken = false;
	try {
		if (file.content !== null) draft = JSON.parse(file.content);
	} catch {
		broken = true;
	}
	const saved = JSON.stringify(complete(file.schema as Schema, draft));
	return { name, file, draft, saved, broken };
}

const isChanged = (panel: Panel): boolean =>
	JSON.stringify(complete(panel.file.schema as Schema, panel.draft)) !==
	panel.saved;

function at(root: unknown, path: Path): unknown {
	let value = root;
	for (const key of path)
		value = Object.hasOwn(Object(value), key)
			? (value as Record<string | number, unknown>)[key]
			: undefined;
	return value;
}

/** Whether the entries of the table at this path are texts (Docker images), not groups of fields. */
function isText(panel: Panel, path: Path): boolean {
	let schema = panel.file.schema as Schema | undefined;
	for (const key of path)
		schema =
			schema?.properties?.[key] ??
			schema?.items ??
			schema?.additionalProperties;
	return schema?.type === "string";
}

/** Where the values start in a panel. */
const valueColumn = (inner: number) =>
	Math.min(Math.floor(inner / 2), Math.max(22, inner - 34), 46);

function columnsOf(label: Line, value: Line, inner: number): Line {
	return [...fitTo(label, valueColumn(inner) - 1), ["text", " "], ...value];
}

/** A value in its input, cut to the room there is. */
function box(value: unknown, room: number, end = ""): Line {
	const text = clean(value);
	const space = Math.max(4, room - 2 - end.length);
	const shown =
		[...text].length > space
			? `${[...text].slice(0, space - 1).join("")}…`
			: text;
	return [["input", ` ${shown}${end} `]];
}
