// Lines of styled text, and their colors on the terminal: those of the dashboard (page.ts), or
// the nearest ones the terminal has.
import { withoutInvisible } from "../core/secrets.js";

/** Each style: its text color for 24-bit, 256-color and 16-color terminals. */
const COLORS = {
	text: [[214, 214, 214], 252, 37],
	bright: [[255, 255, 255], 231, 97],
	dim: [[124, 124, 124], 244, 90],
	line: [[51, 51, 51], 236, 90],
	accent: [[45, 212, 191], 43, 36],
	error: [[240, 112, 106], 203, 91],
	/** What is behind a popup. */
	behind: [[56, 56, 56], 237, 90],
} as const satisfies Record<string, [number[], number, number]>;
type Color = keyof typeof COLORS;

export type Style =
	| Color
	| "title"
	/** An input. */
	| "input"
	/** A chosen tab, or the button that has the focus. */
	| "fill"
	| "fill-error"
	/** The cursor at the end of a popup's title. */
	| "blink";
export type Line = [Style, string][];

export const plain = (line: Line): string =>
	line.map(([, text]) => text).join("");
const length = (text: string) => [...text].length;
export const widthOf = (line: Line): number => length(plain(line));

/** A text from a file or a server, on one line and without what a terminal would obey. */
export const clean = (text: unknown): string =>
	withoutInvisible(String(text ?? "")).replace(/\s+/g, " ");

/** The line cut or filled to exactly `width` columns. */
export function fitTo(line: Line, width: number): Line {
	// shortcut: one column per character, wrong for Chinese or emoji in a value; upgrade when
	// someone writes rules or file names with them.
	const result: Line = [];
	let left = Math.max(0, width);
	for (const [style, text] of line) {
		const cut = [...text].slice(0, left).join("");
		if (cut) result.push([style, cut]);
		left -= length(cut);
	}
	if (left > 0) result.push(["text", " ".repeat(left)]);
	return result;
}

/** The part of a line from column `from` on. */
export function after(line: Line, from: number): Line {
	const result: Line = [];
	for (const [style, text] of line) {
		const characters = [...text];
		const rest = characters.slice(from).join("");
		if (rest) result.push([style, rest]);
		from = Math.max(0, from - characters.length);
	}
	return result;
}

/** The text on lines of at most `width` columns, cut between words where possible. */
export function wrap(text: string, width: number): string[] {
	const lines: string[] = [];
	let line = "";
	for (let word of text.split(" ")) {
		if (line && length(line) + 1 + length(word) > width) {
			lines.push(line);
			line = "";
		}
		while (length(word) > width) {
			lines.push([...word].slice(0, width).join(""));
			word = [...word].slice(width).join("");
		}
		line = line ? `${line} ${word}` : word;
	}
	lines.push(line);
	return lines;
}

/** The line with its colors. `depth`: the bits of color of the terminal (getColorDepth). */
export function paint(line: Line, depth: number): string {
	return `${line.map(([style, text]) => `\x1b[${codes(style, depth)}m${text}`).join("")}\x1b[0m`;
}

function codes(style: Style, depth: number): string {
	const filled = style === "fill" || style === "fill-error";
	if (depth < 4) return filled ? "0;7" : style === "title" ? "0;1" : "0";
	const color = (name: Color, background: boolean): string => {
		const [rgb, of256, of16] = COLORS[name];
		const plane = background ? 48 : 38;
		if (depth >= 24) return `${plane};2;${rgb.join(";")}`;
		if (depth >= 8) return `${plane};5;${of256}`;
		return String(of16 + (background ? 10 : 0));
	};
	const black = depth >= 24 ? "2;0;0;0" : "5;16";
	const blackText = depth >= 8 ? `38;${black}` : "30";
	const blackBehind = depth >= 8 ? `48;${black}` : "40";
	if (filled)
		return `0;1;${blackText};${color(style === "fill" ? "accent" : "error", true)}`;
	if (style === "title") return `0;1;${color("bright", false)};${blackBehind}`;
	if (style === "blink") return `0;5;${color("accent", false)};${blackBehind}`;
	if (style === "input")
		return `0;${color("bright", false)};${depth >= 24 ? "48;2;24;24;24" : depth >= 8 ? "48;5;234" : "40"}`;
	return `0;${color(style, false)};${blackBehind}`;
}
