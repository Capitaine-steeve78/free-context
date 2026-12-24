// The skills that come from repositories: which are followed, what they offer, what is installed from
// them, and their updates. Everything stays in the data folder:
//   skill-repos.txt        the repositories the person added, one per line;
//   skill-market.json      what is installed and from where, the choices made, the official lists;
//   skill-cache/           the skills of each repository, as last read;
//   skill-versions/        the versions replaced, to go back to.
// Rules an update follows: a skill is what one commit held, nothing moves on its own; an automatic
// update waits three days, never touches a skill the person changed, and stops for their agreement
// when it brings a script, a new site or package, or hidden characters (changes.ts).
import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { readAsset } from "../assets.js";
import { errorMessage } from "../core/errors.js";
import type { RepoSkills } from "../core/skill-zip.js";
import { SKILL_NAME, Skills, type WholeSkill } from "../core/skills.js";
import { VERSION } from "../version.js";
import {
	diffSkills,
	type FileChange,
	findRisks,
	isRisky,
	type Risks,
	skillHash,
} from "./changes.js";
import {
	fetchList,
	fetchSkills,
	lastCommit,
	parseBlocks,
	parseLine,
	parseRepo,
	type RepoLine,
	repoId,
	repoKey,
	writeLine,
} from "./repos.js";

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
/** How often a running Free-Context wonders whether it is time to look. */
const LOOK_EVERY_MS = 10 * 60_000;
const LISTS_EVERY_MS = HOUR_MS - LOOK_EVERY_MS / 2;
const REPOS_EVERY_MS = 6 * HOUR_MS - LOOK_EVERY_MS / 2;
/** Time for a hacked repository to be noticed before its new version installs itself. */
export const WAIT_MS = 3 * DAY_MS;
const KEPT_VERSIONS = 3;

/** The official lists, in assets/ and read again on the main branch. */
const REPOS_LIST = "skill-repos.txt";
const BLOCKS_LIST = "skill-blocks.txt";
/** The skills given with Free-Context, in assets/skills/. */
export const GIVEN = ["review-changes", "find-the-cause", "write-a-skill"];

const originSchema = z.object({
	repo: z.string(),
	id: z.number().optional(),
	/** The commit, or Free-Context's version for a skill given with it. */
	commit: z.string(),
	/** Of the texts as installed: other texts on the disk are the person's changes. */
	hash: z.string(),
	at: z.number(),
	/** A version refused or left: only a newer one is offered. */
	left: z.string().optional(),
	/** The new version seen, and since when. */
	waiting: z.object({ hash: z.string(), since: z.number() }).optional(),
});
type Origin = z.infer<typeof originSchema>;

const stateSchema = z.object({
	listsAt: z.number().default(0),
	reposAt: z.number().default(0),
	/** The official lists, as last read. */
	lists: z.object({ repos: z.string(), blocks: z.string() }).optional(),
	/** The person's choice for a repository, in place of what its verification gives. */
	auto: z.record(z.string(), z.boolean()).default({}),
	errors: z.record(z.string(), z.string()).default({}),
	installed: z.record(z.string(), originSchema).default({}),
	/** The given skills already put in place once: a deleted one does not come back. */
	given: z.array(z.string()).default([]),
});
type State = z.infer<typeof stateSchema>;

interface Cache extends RepoSkills {
	id: number;
	at: number;
}

interface Version extends WholeSkill {
	hash: string;
	/** When it was replaced. */
	at: number;
	/** Undefined: written here. */
	origin?: Origin | undefined;
}

export type Verified = "official" | "user" | null;

export interface RepoView {
	repo: string;
	verified: Verified;
	auto: boolean;
	/** In the person's own list: they can remove it. */
	own: boolean;
	/** Read at least once. */
	read: boolean;
	error?: string | undefined;
	skills: {
		name: string;
		description: string;
		/** Read by the agent at each session, whether it uses the skill or not (estimate). */
		tokens: number;
		installed: boolean;
		blocked?: string | undefined;
	}[];
	refused: { path: string; reason: string }[];
	elsewhere: string[];
}

export interface OriginView {
	repo: string;
	given: boolean;
	verified: Verified;
	auto: boolean;
	at: number;
	modified: boolean;
	blocked?: string | undefined;
	/** A newer version: when it installs itself, or null when it waits for the person. */
	update?: { due: number | null } | undefined;
	versions: number;
}

export interface Review {
	name: string;
	repo: string;
	verified: Verified;
	/** To send back with the agreement: what is installed is what was shown. */
	hash: string;
	commit: string;
	from?: { commit: string; at: number } | undefined;
	installed: boolean;
	/** The skill in place was changed here, or comes from elsewhere. */
	replaces: "modified" | "other" | null;
	blocked?: string | undefined;
	risks: Risks;
	files: FileChange[];
}

export class Market {
	readonly #dir: string;
	readonly #skills: Skills;
	readonly #fetch: typeof fetch;
	readonly #now: () => number;
	/** Read once: a repository's file can hold 30 MB. */
	readonly #caches = new Map<string, Cache>();

	constructor(
		dataDir: string,
		options: { fetchFn?: typeof fetch; now?: () => number } = {},
	) {
		this.#dir = dataDir;
		this.#skills = new Skills(dataDir);
		this.#fetch = options.fetchFn ?? fetch;
		this.#now = options.now ?? Date.now;
	}

	// --- What is shown ---

	repos(): RepoView[] {
		const state = this.#read();
		const lists = this.#lists(state);
		return this.#followed(lists).map((line) => {
			const cache = this.#cache(line);
			return {
				repo: line.repo,
				verified: line.by,
				auto: isAuto(state, line),
				own: line.own,
				read: cache !== undefined,
				error: state.errors[repoKey(line.repo)],
				skills: (cache?.skills ?? []).map(({ name, description }) => ({
					name,
					description,
					tokens: Math.round((name.length + description.length + 5) / 4),
					installed:
						isFrom(state.installed[name], line.repo) &&
						this.#skills.read(name) !== undefined,
					blocked: lists.blocks.get(blockKey(line.repo, name)),
				})),
				refused: cache?.refused ?? [],
				elsewhere: cache?.elsewhere ?? [],
			};
		});
	}

	/** Where each installed skill comes from, by name; nothing for one written here. */
	origins(): Record<string, OriginView> {
		const state = this.#read();
		const lists = this.#lists(state);
		const followed = this.#followed(lists);
		const views = byName<OriginView>({});
		for (const [name, origin] of Object.entries(state.installed)) {
			const whole = this.#skills.whole(name);
			if (!whole) continue;
			const line = followed.find((l) => isFrom(origin, l.repo));
			const modified = skillHash(whole) !== origin.hash;
			const update = line && this.#newer(line, name, origin);
			views[name] = {
				repo: origin.repo,
				given: isFrom(origin, OWN.repo) && GIVEN.includes(name),
				verified: line?.by ?? null,
				auto: line !== undefined && isAuto(state, line),
				at: origin.at,
				modified,
				blocked: lists.blocks.get(blockKey(origin.repo, name)),
				update: update && {
					due:
						line &&
						isAuto(state, line) &&
						!modified &&
						origin.waiting &&
						update.id === origin.id &&
						!isRisky(findRisks(whole, update.skill))
							? origin.waiting.since + WAIT_MS
							: null,
				},
				versions: this.#versions(name).length,
			};
		}
		return views;
	}

	/** Why this skill must stay off, or undefined. */
	blocked(name: string): string | undefined {
		const state = this.#read();
		const origin = state.installed[name];
		return origin && this.#lists(state).blocks.get(blockKey(origin.repo, name));
	}

	/** A skill of a repository, compared with the one in place. */
	review(repo: string, name: string): Review {
		const state = this.#read();
		const { line, skill, commit } = this.#offered(state, repo, name);
		const origin = state.installed[name];
		const same = isFrom(origin, line.repo);
		const now = this.#skills.whole(name);
		return {
			name,
			repo: line.repo,
			verified: line.by,
			hash: skillHash(skill),
			commit,
			from: now && origin && { commit: origin.commit, at: origin.at },
			installed: now !== undefined && same,
			replaces: !now
				? null
				: !same
					? "other"
					: skillHash(now) !== origin?.hash
						? "modified"
						: null,
			blocked: this.#lists(state).blocks.get(blockKey(line.repo, name)),
			risks: findRisks(now, skill),
			files: diffSkills(now, skill),
		};
	}

	/** The versions replaced, the last one first, each with what has changed since. */
	versions(
		name: string,
	): { hash: string; at: number; from: string; files: FileChange[] }[] {
		const now = this.#skills.whole(name);
		if (!now) return [];
		return this.#versions(name).map((version) => ({
			hash: version.hash,
			at: version.at,
			from: version.origin
				? `${version.origin.repo} ${version.origin.commit.slice(0, 7)}`
				: "",
			files: diffSkills(version, now),
		}));
	}

	// --- What the person decides ---

	/** Adds a repository to the person's list, and reads it. */
	async add(text: string): Promise<string> {
		const repo = parseRepo(text);
		if (!repo)
			throw new Error(
				"Write the repository as github:owner/repo, e.g. github:Capitaine-steeve78/free-context.",
			);
		const known = this.#followed(this.#lists()).find((l) =>
			isSame(l.repo, repo),
		);
		if (known) throw new Error(`${known.repo} is already in the list.`);
		const id = await repoId(repo, this.#fetch);
		const line: RepoLine = { repo, id, verified: false };
		// Read before it is added: a wrong one is not kept.
		await this.#fetchInto(line, await lastCommit(repo, this.#fetch));
		this.#editList((lines) => [...lines, writeLine(line)]);
		return repo;
	}

	/** Out of the list. Its skills stay, and no longer get updates. */
	remove(repo: string): void {
		this.#own(repo);
		this.#editList((lines) => lines.filter((l) => !isLineOf(l, repo)));
		this.#update((state) => {
			delete state.auto[repoKey(repo)];
			delete state.errors[repoKey(repo)];
		});
		if (!this.#followed(this.#lists()).some((l) => isSame(l.repo, repo)))
			this.#dropCache(repo);
	}

	verify(repo: string, verified: boolean): void {
		const line = this.#own(repo);
		if (verified && line.id === undefined)
			throw new Error(`${repo} has not been read yet: try again later.`);
		this.#editList((lines) =>
			lines.map((l) =>
				isLineOf(l, repo) ? writeLine({ ...line, verified }) : l,
			),
		);
		// Back to what the verification gives.
		this.#update((state) => {
			delete state.auto[repoKey(repo)];
		});
	}

	setAuto(repo: string, auto: boolean): void {
		const line = this.#line(this.#lists(), repo);
		this.#update((state) => {
			state.auto[repoKey(line.repo)] = auto;
		});
	}

	/**
	 * Installs the version of a skill the person has read (`hash`), new or in place of the one there.
	 * `replace`: they agreed to replace a skill changed here, or from elsewhere.
	 */
	install(repo: string, name: string, hash: string, replace = false): void {
		const review = this.review(repo, name);
		if (review.hash !== hash)
			throw new Error("This skill has just changed: read it again.");
		if (review.blocked !== undefined)
			throw new Error(`The skill ${name} is blocked: ${review.blocked}`);
		if (review.replaces && !replace)
			throw new Error(`The skill ${name} already exists.`);
		const { line, skill, commit, id } = this.#offered(this.#read(), repo, name);
		this.#put(name, skill, {
			repo: line.repo,
			id,
			commit,
			hash,
			at: this.#now(),
		});
	}

	/** No longer offers this version, only a newer one. */
	skip(name: string, hash: string): void {
		this.#update((state) => {
			const origin = state.installed[name];
			if (origin) origin.left = hash;
		});
	}

	/** Back to a version replaced. The one left is not offered again. */
	restore(name: string, hash: string): void {
		const version = this.#versions(name).find((v) => v.hash === hash);
		if (!version) throw new Error("This version is no longer kept.");
		const state = this.#read();
		const left = state.installed[name]?.hash;
		const { origin } = version;
		const blocked =
			origin && this.#lists(state).blocks.get(blockKey(origin.repo, name));
		if (blocked !== undefined)
			throw new Error(`The skill ${name} is blocked: ${blocked}`);
		this.#put(
			name,
			version,
			origin && { ...origin, at: this.#now(), left, waiting: undefined },
		);
	}

	/** After a skill was deleted. */
	forget(name: string): void {
		this.#update((state) => {
			delete state.installed[name];
		});
		rmSync(this.#versionsFile(name), { force: true });
	}

	// --- What happens on its own ---

	/**
	 * Puts the given skills in place, once each. Active on a new installation only: an update does
	 * not change what an agent already set up reads.
	 */
	give(newInstallation: boolean): void {
		const state = this.#read();
		for (const name of GIVEN.filter((n) => !state.given.includes(n))) {
			if (this.#skills.read(name) === undefined) {
				const content = readAsset(`skills/${name}/SKILL.md`)
					.toString("utf8")
					.replaceAll("\r\n", "\n");
				this.#skills.saveWhole(name, content, [], newInstallation);
				state.installed[name] = {
					repo: OWN.repo,
					id: OWN.id,
					commit: `v${VERSION}`,
					hash: skillHash({ content, files: [] }),
					at: this.#now(),
				};
			}
			state.given.push(name);
			this.#write(state);
		}
	}

	/**
	 * One look, when it is time for it or `now` when the person asks: the official lists every hour,
	 * the repositories every six hours, then the updates due.
	 */
	async look(now = false): Promise<void> {
		const time = this.#now();
		// Math.abs: a clock set back must not stop the updates.
		const due = (at: number, every: number) =>
			now || Math.abs(time - at) > every;
		const { listsAt, reposAt } = this.#read();
		if (due(listsAt, LISTS_EVERY_MS)) {
			// First, so that another process does not ask too.
			this.#update((state) => {
				state.listsAt = time;
			});
			try {
				const [repos, blocks] = await Promise.all([
					fetchList(REPOS_LIST, this.#fetch),
					fetchList(BLOCKS_LIST, this.#fetch),
				]);
				this.#update((state) => {
					state.lists = { repos, blocks };
				});
			} catch {} // offline: the last lists still hold
		}
		this.#applyBlocks();
		if (due(reposAt, REPOS_EVERY_MS)) {
			this.#update((state) => {
				state.reposAt = time;
			});
			for (const line of this.#followed(this.#lists()))
				await this.#refresh(line);
		}
		this.#updateSkills();
	}

	#applyBlocks(): void {
		for (const { name, enabled } of this.#skills.list())
			if (enabled && this.blocked(name) !== undefined) {
				this.#skills.setEnabled(name, false);
				console.error(`free-context: the skill ${name} is blocked, now off.`);
			}
	}

	/** Reads a repository again if it has a new commit. */
	async #refresh(line: Followed): Promise<void> {
		let error: string | undefined;
		try {
			const commit = await lastCommit(line.repo, this.#fetch);
			if (this.#cache(line)?.commit !== commit) {
				const id = await repoId(line.repo, this.#fetch);
				// A list edited by hand has no number yet.
				if (line.id === undefined)
					this.#editList((lines) =>
						lines.map((l) => {
							const own = parseLine(l);
							return own && isSame(own.repo, line.repo)
								? writeLine({ ...own, id })
								: l;
						}),
					);
				else if (id !== line.id) {
					this.#dropCache(line.repo);
					throw new Error(
						"Another repository has taken this name: nothing more is read from it. Remove it, then add it again if you trust the new one.",
					);
				}
				await this.#fetchInto({ ...line, id }, commit);
			}
		} catch (e) {
			error = errorMessage(e);
		}
		this.#update((state) => {
			if (error) state.errors[repoKey(line.repo)] = error;
			else delete state.errors[repoKey(line.repo)];
		});
	}

	async #fetchInto(line: RepoLine, commit: string): Promise<void> {
		const found = await fetchSkills(line.repo, commit, this.#fetch);
		const cache = { ...found, id: line.id, at: this.#now() };
		this.#caches.delete(this.#cacheFile(line.repo));
		writeWhole(this.#cacheFile(line.repo), JSON.stringify(cache));
	}

	/** Notes the new versions, and installs those that may be. */
	#updateSkills(): void {
		const time = this.#now();
		const state = this.#read();
		const lists = this.#lists(state);
		const followed = this.#followed(lists);
		for (const [name, origin] of Object.entries(state.installed)) {
			const line = followed.find((l) => isFrom(origin, l.repo));
			const newer = line && this.#newer(line, name, origin);
			const hash = newer && skillHash(newer.skill);
			if (hash !== origin.waiting?.hash)
				this.#update((s) => {
					const entry = s.installed[name];
					if (entry) entry.waiting = hash ? { hash, since: time } : undefined;
				});
			if (!newer || !hash || !isAuto(state, line)) continue;
			const now = this.#skills.whole(name);
			if (
				!now ||
				origin.waiting?.hash !== hash ||
				time - origin.waiting.since < WAIT_MS ||
				newer.id !== origin.id ||
				skillHash(now) !== origin.hash ||
				lists.blocks.has(blockKey(line.repo, name)) ||
				isRisky(findRisks(now, newer.skill))
			)
				continue;
			try {
				const { skill, commit, id } = newer;
				this.#put(name, skill, {
					repo: line.repo,
					id,
					commit,
					hash,
					at: time,
				});
				console.error(`free-context: the skill ${name} was updated.`);
			} catch (error) {
				console.error(
					`free-context: the skill ${name} was not updated: ${errorMessage(error)}`,
				);
			}
		}
	}

	/** Writes a skill, keeps the one it replaces, and notes where the new one comes from. */
	#put(name: string, skill: WholeSkill, origin: Origin | undefined): void {
		const before = this.#skills.whole(name);
		const enabled = this.#skills.list().find((s) => s.name === name)?.enabled;
		if (before) {
			const version: Version = {
				...before,
				hash: skillHash(before),
				at: this.#now(),
				origin: this.#read().installed[name],
			};
			const others = this.#versions(name).filter(
				(v) => v.hash !== version.hash && v.hash !== skillHash(skill),
			);
			writeWhole(
				this.#versionsFile(name),
				JSON.stringify([version, ...others].slice(0, KEPT_VERSIONS)),
			);
		}
		this.#skills.saveWhole(name, skill.content, skill.files, enabled ?? true);
		this.#update((state) => {
			if (origin) state.installed[name] = origin;
			else delete state.installed[name];
		});
	}

	// --- Reading ---

	/** The version a repository offers, if it is not the one installed or one left. */
	#newer(line: Followed, name: string, origin: Origin) {
		const cache = this.#cache(line);
		const skill = cache?.skills.find((s) => s.name === name);
		if (!cache || !skill) return undefined;
		const hash = skillHash(skill);
		return hash === origin.hash || hash === origin.left
			? undefined
			: { skill, commit: cache.commit, id: cache.id };
	}

	#offered(state: State, repo: string, name: string) {
		const line = this.#line(this.#lists(state), repo);
		const cache = this.#cache(line);
		const skill = cache?.skills.find((s) => s.name === name);
		if (!cache || !skill)
			throw new Error(`${line.repo} has no skill named "${name}".`);
		return { line, skill, commit: cache.commit, id: cache.id };
	}

	#lists(state = this.#read()): Lists {
		const official = (name: string) => readAsset(name).toString("utf8");
		const { repos, blocks } = state.lists ?? {
			repos: official(REPOS_LIST),
			blocks: official(BLOCKS_LIST),
		};
		return {
			// Without its number, a line would trust whoever has the name.
			official: lines(repos).filter((l) => l.id !== undefined),
			own: lines(this.#ownList()),
			blocks: parseBlocks(blocks),
		};
	}

	/** Every repository followed: the official ones, then the person's. */
	#followed({ official, own }: Lists): Followed[] {
		const isOwn = (repo: string) => own.some((l) => isSame(l.repo, repo));
		return [
			...official.map((l) => ({
				...l,
				by: "official" as const,
				own: isOwn(l.repo),
			})),
			...own
				.filter((l) => !official.some((o) => isSame(o.repo, l.repo)))
				.map((l) => ({
					...l,
					by: l.verified ? ("user" as const) : null,
					own: true,
				})),
		];
	}

	#line(lists: Lists, repo: string): Followed {
		const line = this.#followed(lists).find((l) => isSame(l.repo, repo));
		if (!line) throw new Error(`${repo} is not in the list.`);
		return line;
	}

	#own(repo: string): RepoLine {
		const line = this.#lists().own.find((l) => isSame(l.repo, repo));
		if (!line) throw new Error(`${repo} is not in your list.`);
		return line;
	}

	/** What was read from this very repository, not from one that had its name. */
	#cache(line: RepoLine): Cache | undefined {
		const file = this.#cacheFile(line.repo);
		try {
			const cache: Cache =
				this.#caches.get(file) ?? JSON.parse(readFileSync(file, "utf8"));
			this.#caches.set(file, cache);
			return line.id === undefined || cache.id === line.id ? cache : undefined;
		} catch {
			return undefined; // not read yet
		}
	}

	#dropCache(repo: string): void {
		this.#caches.delete(this.#cacheFile(repo));
		rmSync(this.#cacheFile(repo), { force: true });
	}

	#versions(name: string): Version[] {
		try {
			return JSON.parse(readFileSync(this.#versionsFile(name), "utf8"));
		} catch {
			return [];
		}
	}

	// An owner has no "__" in its name: two repositories never share a file.
	#cacheFile = (repo: string) =>
		join(this.#dir, "skill-cache", `${repoKey(repo).replace("/", "__")}.json`);
	#versionsFile = (name: string) => {
		if (!SKILL_NAME.test(name)) throw new Error(`No skill named "${name}".`);
		return join(this.#dir, "skill-versions", `${name}.json`);
	};

	#ownList(): string {
		try {
			return readFileSync(join(this.#dir, REPOS_LIST), "utf8");
		} catch {
			return "";
		}
	}

	/** Changes the person's list and leaves its other lines, comments included, as they are. */
	#editList(edit: (lines: string[]) => string[]): void {
		const text = edit(this.#ownList().split(/\r?\n/).filter(Boolean));
		writeWhole(join(this.#dir, REPOS_LIST), `${text.join("\n")}\n`);
	}

	#read(): State {
		const file = join(this.#dir, "skill-market.json");
		// A damaged file stops here: written over, it would forget where each skill comes from.
		const state = stateSchema.parse(
			existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {},
		);
		// A skill may be named "constructor".
		state.installed = byName(state.installed);
		return state;
	}

	#write(state: State): void {
		writeWhole(
			join(this.#dir, "skill-market.json"),
			`${JSON.stringify(state, null, "\t")}\n`,
		);
	}

	/** Reads, changes and writes at once: other programs of this machine use the same file. */
	#update(change: (state: State) => void): void {
		const state = this.#read();
		change(state);
		this.#write(state);
	}
}

interface Followed extends RepoLine {
	by: Verified;
	own: boolean;
}
interface Lists {
	official: RepoLine[];
	own: RepoLine[];
	blocks: Map<string, string>;
}

const lines = (text: string) =>
	text.split("\n").flatMap((line) => parseLine(line) ?? []);
/** Free-Context's own repository: the first line of the official list. */
const OWN = lines(readAsset(REPOS_LIST).toString("utf8"))[0] as RepoLine;

const byName = <T>(entries: Record<string, T>): Record<string, T> =>
	Object.assign(Object.create(null), entries);
const isSame = (a: string, b: string) => repoKey(a) === repoKey(b);
const isFrom = (origin: Origin | undefined, repo: string) =>
	origin !== undefined && isSame(origin.repo, repo);
const isLineOf = (line: string, repo: string) => {
	const parsed = parseLine(line);
	return parsed !== undefined && isSame(parsed.repo, repo);
};
const isAuto = (state: State, line: Followed) =>
	state.auto[repoKey(line.repo)] ?? line.by !== null;
const blockKey = (repo: string, name: string) => `${repoKey(repo)}/${name}`;

/** Written aside then put in place: another process never reads half of it. */
function writeWhole(file: string, text: string): void {
	mkdirSync(dirname(file), { recursive: true });
	const aside = `${file}.${process.pid}.tmp`;
	writeFileSync(aside, text);
	renameSync(aside, file);
}

/** Before anything else is written in the data folder: the given skills, active if it is new. */
export function giveSkills(dataDir: string): void {
	try {
		new Market(dataDir).give(
			![
				"index.sqlite",
				"stats.sqlite",
				"gateway.sqlite",
				"shared-index.sqlite",
				"skills.json",
			].some((name) => existsSync(join(dataDir, name))),
		);
	} catch (error) {
		console.error(
			`free-context: the skills given with it are not in place: ${errorMessage(error)}`,
		);
	}
}

/** Looks now, then from time to time, until the function returned is called. */
export function watchSkills(dataDir: string): () => void {
	if (process.env.CI) return () => {}; // no network in CI
	const look = () =>
		new Market(dataDir)
			.look()
			.catch((error) =>
				console.error(
					`free-context: looking for skill updates failed: ${errorMessage(error)}`,
				),
			);
	void look();
	const timer = setInterval(look, LOOK_EVERY_MS).unref();
	return () => clearInterval(timer);
}
