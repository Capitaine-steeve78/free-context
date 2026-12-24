// The repositories skills come from: the two lists (Free-Context's own and the person's, one
// "github:owner/repo" per line), and what is read from GitHub.
import { z } from "zod";
import { type RepoSkills, readRepoZip } from "../core/skill-zip.js";

export interface RepoLine {
	/** owner/repo, as written. */
	repo: string;
	/** GitHub's number of the repository: a new one that takes over the name has another. */
	id?: number | undefined;
	/** The person's own list only: they trust it. */
	verified: boolean;
}

const LINE =
	/^github:([A-Za-z0-9](?:[A-Za-z0-9_-]{0,38}))\/([A-Za-z0-9._-]{1,100})(?:\s+(\d{1,15}))?(\s+verified)?\s*$/;

/** One line of a list, or undefined for a comment, an empty line or a wrong one. */
export function parseLine(line: string): RepoLine | undefined {
	const [, owner, name = "", id, verified] = LINE.exec(line.trim()) ?? [];
	if (!owner || /^\.{1,2}$/.test(name)) return undefined;
	return {
		repo: `${owner}/${name}`,
		id: id ? Number(id) : undefined,
		verified: verified !== undefined,
	};
}

export const writeLine = ({ repo, id, verified }: RepoLine) =>
	`github:${repo}${id === undefined ? "" : ` ${id}`}${verified ? " verified" : ""}`;

/** What a person types or pastes: github:owner/repo, owner/repo, or the page's address. */
export function parseRepo(text: string): string | undefined {
	const name = text
		.trim()
		.replace(/^(?:github:|(?:https?:\/\/)?(?:www\.)?github\.com\/)/i, "")
		.replace(/(?:\.git)?\/?$/, "");
	return parseLine(`github:${name}`)?.repo;
}

/** GitHub does not tell Owner/Repo from owner/repo. */
export const repoKey = (repo: string) => repo.toLowerCase();

/**
 * The skills blocked everywhere, by "owner/repo/skill" in lowercase, with the reason. One per line:
 * github:owner/repo/skill then the reason.
 */
export function parseBlocks(text: string): Map<string, string> {
	const blocks = new Map<string, string>();
	for (const line of text.split("\n")) {
		const [, skill, reason] =
			/^github:([\w-]+\/[\w.-]+\/[\w-]+)(?:\s+(.*))?$/.exec(line.trim()) ?? [];
		if (skill) blocks.set(skill.toLowerCase(), reason ?? "");
	}
	return blocks;
}

const HEADERS = { "user-agent": "free-context" };
const MAX_LIST_BYTES = 1_000_000;
const MAX_ZIP_BYTES = 50_000_000;
const LISTS_URL =
	"https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/assets/";

type Fetch = typeof fetch;

/** One of the two official files, as it is now. */
export async function fetchList(name: string, fetchFn: Fetch): Promise<string> {
	const response = await get(LISTS_URL + name, fetchFn, 15_000);
	return (await readAll(response, MAX_LIST_BYTES)).toString("utf8");
}

/** The last commit of the main branch, read as git does: GitHub does not count these requests. */
export async function lastCommit(
	repo: string,
	fetchFn: Fetch,
): Promise<string> {
	const response = await get(
		`https://github.com/${repo}.git/info/refs?service=git-upload-pack`,
		fetchFn,
		15_000,
	);
	// HEAD comes first; the branches and tags after it can be long.
	let start = "";
	for await (const chunk of response.body ?? []) {
		start += Buffer.from(chunk).toString("latin1");
		if (start.length > 500) break; // closes the connection
	}
	const commit = /([0-9a-f]{40}) HEAD\0/.exec(start)?.[1];
	if (!commit) throw new Error(`${repo} is empty.`);
	return commit;
}

/** GitHub's number of the repository that has this name now. At most 60 requests an hour. */
export async function repoId(repo: string, fetchFn: Fetch): Promise<number> {
	const response = await get(
		`https://api.github.com/repos/${repo}`,
		fetchFn,
		15_000,
	);
	const { id } = z
		.object({ id: z.number().int().positive() })
		.parse(JSON.parse((await readAll(response, MAX_LIST_BYTES)).toString()));
	return id;
}

export async function fetchSkills(
	repo: string,
	commit: string,
	fetchFn: Fetch,
): Promise<RepoSkills> {
	const response = await get(
		`https://codeload.github.com/${repo}/zip/${commit}`,
		fetchFn,
		60_000,
	);
	const skills = readRepoZip(await readAll(response, MAX_ZIP_BYTES));
	if (skills.commit !== commit)
		throw new Error("GitHub sent another version than the one asked for.");
	return skills;
}

async function get(
	url: string,
	fetchFn: Fetch,
	timeoutMs: number,
): Promise<Response> {
	let response: Response;
	try {
		response = await fetchFn(url, {
			headers: HEADERS,
			signal: AbortSignal.timeout(timeoutMs),
		});
	} catch {
		throw new Error("GitHub cannot be reached.");
	}
	if (response.ok) return response;
	await response.body?.cancel();
	if (response.status === 404 || response.status === 401)
		throw new Error("GitHub has no public repository of that name.");
	if (response.status === 403 || response.status === 429)
		throw new Error("GitHub limits the number of requests: try again later.");
	throw new Error(`GitHub answered ${response.status}.`);
}

async function readAll(response: Response, maxBytes: number): Promise<Buffer> {
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of response.body ?? []) {
		size += chunk.length;
		if (size > maxBytes)
			throw new Error(`Too big: over ${maxBytes / 1_000_000} MB.`);
		chunks.push(chunk);
	}
	return Buffer.concat(chunks);
}
