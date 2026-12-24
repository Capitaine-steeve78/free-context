import type { DownloadProgress } from "./embeddings/local.js";

const WIDTH = 50;

/** A progress bar redrawn on one line of a terminal; `end` leaves the line, if a bar is on it. */
export function downloadBar(write: (text: string) => void) {
	let shown = "";
	return {
		show({ file, files, received, total }: DownloadProgress) {
			const part = Math.min(1, received / total);
			const line = total
				? `${"#".repeat(part * WIDTH).padEnd(WIDTH)} ${String(Math.floor(part * 100)).padStart(3)} %`
				: `${Math.floor(received / 1e6)} MB`;
			const text = `File ${file}/${files}  ${line}`;
			if (text === shown) return; // a download comes in thousands of small parts
			shown = text;
			write(`\r\x1b[K${text}`);
		},
		end() {
			if (shown) write("\n");
			shown = "";
		},
	};
}
