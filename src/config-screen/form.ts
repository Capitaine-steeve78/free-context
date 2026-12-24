// The rows of a settings form, built from a JSON Schema and the value being edited, and the
// changes a row makes to that value. Same rules as the dashboard's own form (dashboard/page.ts).
import { isDeepStrictEqual } from "node:util";
import { HELP, LABELS, PRICE_COLUMNS } from "../dashboard/settings-text.js";

/** The groups of the model prices; the other models come under "Other". */
const PRICE_PROVIDERS: [string, RegExp][] = [
	["Anthropic", /^claude/],
	["OpenAI", /^(gpt|o\d|chatgpt)/],
];

export interface Schema {
	type?: string;
	enum?: string[];
	default?: unknown;
	items?: Schema;
	properties?: Record<string, Schema>;
	required?: string[];
	additionalProperties?: Schema;
}

export type Path = (string | number)[];
export type Translate = (
	text: string,
	values?: Record<string, unknown>,
) => string;

export type Row = { id: string; depth: number } & (
	| {
			kind: "field";
			path: Path;
			schema: Schema;
			value: unknown;
			/** May be left empty. */
			optional: boolean;
			label: string;
			help?: string | undefined;
	  }
	/** The name of an entry of a table, such as a model of the prices. */
	| { kind: "name"; path: Path; name: string; label: string }
	/** The model used for the "$ saved" card: the first of the table. */
	| { kind: "first"; path: Path; names: string[]; label: string }
	/** An item of a list or a table, whose fields are shown once it is open. */
	| {
			kind: "entry";
			label: string;
			summary: string;
			open: boolean;
			changed: boolean;
	  }
	| { kind: "heading"; label: string; help?: string | undefined }
	| { kind: "add"; path: Path; label: string }
	| { kind: "remove"; path: Path; label: string }
	| { kind: "reset"; path: Path; value: unknown; label: string }
);

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** What is saved for a value: defaults filled in, and what is left empty taken out. */
export function complete(
	schema: Schema,
	value: unknown,
	required = true,
): unknown {
	if (value === undefined) value = schema.default;
	const optional = !required && schema.default === undefined;
	if (schema.type === "boolean")
		return value === undefined && optional ? undefined : value === true;
	if (schema.type === "array")
		return (Array.isArray(value) ? value : []).map((item) =>
			complete(schema.items ?? {}, item),
		);
	if (schema.type !== "object") return value;
	const given = isObject(value) ? value : {};
	if (!schema.properties)
		return Object.fromEntries(
			Object.entries(given)
				.filter(([key]) => key)
				.map(([key, item]) => [
					key,
					complete(schema.additionalProperties ?? {}, item),
				]),
		);
	const result: Record<string, unknown> = {};
	const needed = schema.required ?? [];
	for (const [name, child] of Object.entries(schema.properties)) {
		const read = complete(child, own(given, name), needed.includes(name));
		if (read !== undefined) result[name] = read;
	}
	// An optional group whose required fields are empty, such as the quota: left out.
	return optional && needed.some((name) => result[name] === undefined)
		? undefined
		: result;
}

const own = (value: unknown, key: string | number): unknown =>
	typeof value === "object" && value !== null && Object.hasOwn(value, key)
		? (value as Record<string | number, unknown>)[key]
		: undefined;

/** A copy of `root` with another value at `path`; undefined takes it out. */
export function withValue(root: unknown, path: Path, value: unknown): unknown {
	const [key, ...rest] = path;
	if (key === undefined) return value;
	const next = withValue(own(root, key), rest, value);
	if (typeof key === "number") {
		const items = Array.isArray(root) ? [...root] : [];
		if (next === undefined) items.splice(key, 1);
		else items[key] = next;
		return items;
	}
	const entries = Object.entries(isObject(root) ? root : {});
	const at = entries.findIndex(([name]) => name === key);
	if (next === undefined)
		return Object.fromEntries(entries.toSpliced(at, at < 0 ? 0 : 1));
	if (at < 0) entries.push([key, next]);
	else entries[at] = [key, next];
	return Object.fromEntries(entries);
}

/** The same table with an entry renamed, at the same place. */
export const renamed = (table: unknown, from: string, to: string): unknown =>
	Object.fromEntries(
		Object.entries(isObject(table) ? table : {}).map(([key, value]) => [
			key === from ? to : key,
			value,
		]),
	);

/** The same table with an entry put first. */
export const putFirst = (table: unknown, name: string): unknown => {
	const entries = Object.entries(isObject(table) ? table : {});
	return Object.fromEntries([
		...entries.filter(([key]) => key === name),
		...entries.filter(([key]) => key !== name),
	]);
};

/** "monthlyRequests" -> "Monthly requests" */
function nameOf(key: string): string {
	const words = key.replace(/([A-Z])/g, " $1").toLowerCase();
	return words.slice(0, 1).toUpperCase() + words.slice(1);
}

export interface FormOptions {
	/** The settings file: "protect", "prices"… */
	name: string;
	schema: Schema;
	value: unknown;
	/** The ids of the entries shown open. */
	open: ReadonlySet<string>;
	/** The prices that come with Free-Context. */
	shipped?: Record<string, unknown> | undefined;
	t: Translate;
}

/** Every row of a settings file, in the order shown. */
export function formRows(options: FormOptions): Row[] {
	const { name, open, shipped, t } = options;
	const rows: Row[] = [];
	const idOf = (path: Path) => [name, ...path].join("\0");

	/** `key`: the field in settings-text.ts, such as "protect.rules.kind". */
	const label = (key: string): string => {
		const last = key.split(".").pop() ?? "";
		if (LABELS[key]) return t(LABELS[key]);
		if (key === "sandbox.images.value") return t("Image");
		if (key === "prices.value.longPrompt") return t("Long prompts");
		if (key === "prices.value.longPrompt.over") return t("Over (tokens)");
		if (name === "prices" && PRICE_COLUMNS[last]) return t(PRICE_COLUMNS[last]);
		return nameOf(last);
	};
	const help = (key: string) => (HELP[key] ? t(HELP[key]) : undefined);

	const walk = (
		schema: Schema,
		value: unknown,
		path: Path,
		key: string,
		depth: number,
		required: boolean,
	): void => {
		const at = { id: idOf(path), depth };
		const isTable = schema.type === "object" && !schema.properties;
		if (schema.type !== "object" && schema.type !== "array") {
			rows.push({
				...at,
				kind: "field",
				path,
				schema,
				value: value ?? schema.default,
				optional: !required && schema.default === undefined,
				label: label(key),
				help: help(key),
			});
			return;
		}
		if (
			path.length > 0 &&
			typeof path.at(-1) === "string" &&
			!key.endsWith(".value")
		) {
			rows.push({ ...at, kind: "heading", label: label(key), help: help(key) });
			depth++;
		}
		if (schema.properties) {
			for (const [child, childSchema] of Object.entries(schema.properties))
				walk(
					childSchema,
					own(value, child),
					[...path, child],
					`${key}.${child}`,
					depth,
					(schema.required ?? []).includes(child),
				);
			return;
		}
		if (isTable) table(schema, value, path, key, depth);
		else list(schema, value, path, key, depth);
	};

	const entry = (
		path: Path,
		depth: number,
		title: string,
		summary: unknown[],
		changed = false,
	) => {
		const id = `${idOf(path)}\0entry`;
		rows.push({
			id,
			depth,
			kind: "entry",
			label: title,
			summary: summary
				.filter((part) => part !== undefined && part !== "")
				.join(" · "),
			open: open.has(id),
			changed,
		});
		return open.has(id);
	};
	const button = (
		kind: "add" | "remove",
		path: Path,
		depth: number,
		text: string,
	) =>
		rows.push({ id: `${idOf(path)}\0${kind}`, depth, kind, path, label: text });

	const list = (
		schema: Schema,
		value: unknown,
		path: Path,
		key: string,
		depth: number,
	) => {
		const items = Array.isArray(value) ? value : [];
		items.forEach((item, i) => {
			const at = [...path, i];
			const title = String(own(item, "id") || `#${i + 1}`);
			if (!entry(at, depth, title, [own(item, "action"), own(item, "kind")]))
				return;
			walk(schema.items ?? {}, item, at, key, depth + 1, true);
			button("remove", at, depth + 1, t("Remove"));
		});
		button("add", [...path, items.length], depth, t("+ Add"));
	};

	const table = (
		schema: Schema,
		value: unknown,
		path: Path,
		key: string,
		depth: number,
	) => {
		const values = Object.entries(isObject(value) ? value : {});
		const names = values.map(([each]) => each);
		const prices = name === "prices";
		if (prices)
			rows.push({
				id: `${idOf(path)}\0first`,
				depth,
				kind: "first",
				path,
				names: names.filter(Boolean),
				label: t('Model of the "$ saved" card'),
			});
		const provider = (model: string) =>
			PRICE_PROVIDERS.find(([, pattern]) => pattern.test(model))?.[0] ??
			t("Other");
		const groups = prices ? [...new Set(names.map(provider))] : [undefined];
		for (const group of groups) {
			if (group)
				rows.push({
					id: `${idOf(path)}\0group ${group}`,
					depth,
					kind: "heading",
					label: group,
				});
			for (const [each, item] of values) {
				if (group && provider(each) !== group) continue;
				const at = [...path, each];
				const original = own(shipped, each);
				const changed =
					original !== undefined && !isDeepStrictEqual(item, original);
				const summary = prices
					? (["input", "output"] as const).map((each) =>
							own(item, each) === undefined
								? undefined
								: `${label(`prices.value.${each}`)} ${own(item, each)}`,
						)
					: [item];
				if (!entry(at, depth, each || t("name"), summary, changed)) continue;
				// A shipped model keeps its name, and would come back if it was removed.
				if (original === undefined)
					rows.push({
						id: `${idOf(at)}\0name`,
						depth: depth + 1,
						kind: "name",
						path,
						name: each,
						label: t(prices ? "Model" : "Name"),
					});
				walk(
					schema.additionalProperties ?? {},
					item,
					at,
					`${key}.value`,
					depth + 1,
					true,
				);
				if (original === undefined)
					button("remove", at, depth + 1, t("Remove"));
				else if (changed)
					rows.push({
						id: `${idOf(at)}\0reset`,
						depth: depth + 1,
						kind: "reset",
						path: at,
						value: original,
						label: t("Back to the shipped price"),
					});
			}
		}
		button("add", [...path, ""], depth, t(prices ? "+ Add a model" : "+ Add"));
	};

	walk(options.schema, options.value, [], name, 0, true);
	return rows;
}
