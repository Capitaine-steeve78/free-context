// The names and explanations of the settings, in English: shown by the dashboard (page.ts) and by
// `free-context config` (src/config-screen/). The French ones are in i18n/fr.ts.

/** The groups of settings, and which panels each one shows ("language" is the screen's own). */
export const SETTING_GROUPS: Record<string, string[]> = {
	General: ["language", "update", "session", "resources", "dev"],
	"Search and web": ["embeddings", "web"],
	Security: ["sandbox", "protect", "remote"],
	Gateway: ["gateway", "prices"],
};

/** The settings files, in the order shown: title, and one sentence on what they are for. */
export const CONFIGS: Record<string, [title: string, about: string]> = {
	update: ["Updates", "How Free-Context keeps itself up to date."],
	session: [
		"Heavy sessions",
		"Tells you, not the agent, when a session has become so large that compacting it would save a lot.",
	],
	embeddings: [
		"Search by meaning",
		"Lets a search find text that says the same thing with other words, or in another language.",
	],
	sandbox: [
		"Sandbox",
		"What the code the agent runs with ctx_execute may reach on this machine.",
	],
	protect: [
		"Protect rules",
		"Your own rules to block, or ask before, risky actions of the agent. The project's team rules come on top.",
	],
	gateway: [
		"Gateway",
		"The proxy between your agents and the model's API: accounts, limits, and shorter tool results.",
	],
	prices: [
		"Model prices",
		'Dollars per million tokens, to show what was saved and spent. The first model is used for the "$ saved" card.',
	],
	remote: [
		"Remote access",
		"Whether Claude.ai and the mobile apps may use this server, through a connector, and what may be done from afar.",
	],
	web: [
		"Web pages (team server)",
		"How the team server reads the web pages the agent asks for.",
	],
	resources: ["Resources", "How much of this machine Free-Context may use."],
	dev: [
		"Dev mode",
		"To find a bug in Free-Context: writes everything it does in the file debug.log of its data folder. This file is never sent to anyone.",
	],
};

/** Plain names of the fields; the others are named from their key. */
export const LABELS: Record<string, string> = {
	"update.channel": "Channel",
	"update.auto": "Update automatically",
	"update.agent": "Let the agent update",
	"session.alertTokens": "Advise to compact from (tokens)",
	"embeddings.provider": "Engine",
	"embeddings.url": "Ollama address",
	"embeddings.model": "Model",
	"embeddings.makeHere": "Make the model on this machine",
	"sandbox.network": "Network access",
	"sandbox.isolation": "Isolation",
	"sandbox.images": "Docker images",
	"protect.mode": "Mode",
	"protect.rules": "Rules",
	"protect.journal": "Copy the journal to this folder",
	"protect.rules.id": "Rule name",
	"protect.rules.kind": "Applies to",
	"protect.rules.command": "Command matches",
	"protect.rules.path": "File matches",
	"protect.rules.outsideProject": "Only outside the project",
	"protect.rules.action": "Action",
	"protect.rules.message": "Message for the agent",
	"gateway.auth": "Accounts",
	"gateway.quota": "Monthly quota",
	"gateway.quota.monthlyRequests": "Requests per month",
	"gateway.quota.mode": "When reached",
	"gateway.quota.overage": "Extra requests allowed",
	"gateway.requestsPerMinute": "Requests per minute",
	"gateway.compressToolResultsOver": "Shorten tool results over",
	"gateway.retentionDays": "Keep the activity for (days)",
	"remote.enabled": "Allow remote access",
	"remote.dashboard": "Dashboard on the server",
	"remote.adminLocalOnly": "Administration from the local network only",
	"remote.noWebTools": "No web tools for connectors",
	"remote.accountMegabytes": "Indexed text per account (MB)",
	"web.render": "Read pages",
	"resources.modelCores": "Cores for search by meaning",
	"dev.enabled": "Turn on dev mode",
};

/** Help under a field's name, in plain words. */
export const HELP: Record<string, string> = {
	"prices.value.longPrompt":
		"Other prices for a request whose prompt, input and cache together, is over this many tokens: the whole request takes them. Empty: one price for every request.",
	"update.channel":
		"stable: finished versions. prerelease: also test versions. main: the code in progress (update it with the install script).",
	"update.auto":
		"While Free-Context runs: a critical security update within 15 minutes, another version about an hour after its release. Off, critical updates are only announced.",
	"update.agent":
		"The agent can install the newest version with ctx_update, when you ask it to. It then asks you before restarting.",
	"session.alertTokens":
		"Said once past this size, then once for each time this size again. 0: never.",
	"embeddings.provider":
		"local: the model built into Free-Context. ollama: your own Ollama server. off: words only.",
	"embeddings.url": "Only for ollama.",
	"embeddings.model": "Empty: the engine's default model.",
	"embeddings.makeHere":
		"Not ticked: the option is not enabled. The model comes ready from the Free-Context CDN; when the CDN does not have it, it can be made here instead (135 MB from Hugging Face, about a minute), or else searches use words only.",
	"resources.modelCores":
		"Each core runs the model in a process of its own, below the priority of your programs, with about 500 MB while it computes. Empty: 1, or 2 on a machine with at least 4 cores and 2 GB free. They stop after 5 idle minutes.",
	"dev.enabled":
		"The log holds what agents ask and part of what they get. Tokens, keys and passwords of known shapes are masked, but read it before you share it. 10 MB at most: the oldest lines go first. Turning it off keeps the file.",
	"sandbox.network": "Let that code use the internet and local servers.",
	"sandbox.isolation":
		"auto: the best this system offers. off: a plain process, with your rights. docker: a throwaway container.",
	"sandbox.images":
		"Only with docker: a language (python, shell…) and the image to run it in.",
	"protect.mode":
		"enforce: rules apply. audit: nothing is blocked, what would have been is only recorded, to try rules out.",
	"protect.journal":
		"For a machine that does not last, such as a cloud thread: one file per session, without the text of the commands. Empty: no copy.",
	"protect.rules.id": "Shown when the rule blocks something.",
	"protect.rules.kind":
		"shell: commands. read_file, write_file: files. Empty: all of them.",
	"protect.rules.command": "A regular expression, e.g. git push .*--force",
	"protect.rules.path": "A glob pattern, e.g. **/.env",
	"protect.rules.outsideProject":
		"The rule only counts for files outside the project.",
	"protect.rules.action":
		"deny: block. ask: the agent asks you first. allow: let it through, even if a weaker rule would block.",
	"gateway.auth":
		"required: each request needs a developer token (Team tab). off: anyone who can reach the gateway.",
	"gateway.quota": "Empty: no quota.",
	"gateway.quota.mode":
		"soft: only warn. hard: refuse beyond the quota plus the extra requests.",
	"gateway.requestsPerMinute": "Per developer. Empty: no limit.",
	"gateway.compressToolResultsOver":
		"In bytes: longer tool results are shortened before the model reads them. Empty: never.",
	"remote.enabled":
		"Needs HTTPS and a team token: see docs/claude-ai-connector.md.",
	"remote.dashboard":
		"The team server's own dashboard (port 8788), where everyone signs in with their own team token. Off by default; applies at the next start.",
	"remote.adminLocalOnly":
		"From elsewhere, an admin's token only gives the rights of a member. A proxy or a tunnel must say who it speaks for: see docs/team-server.md.",
	"remote.noWebTools":
		"Claude.ai and the other connectors no longer get ctx_fetch_and_index and ctx_crawl. The light client keeps them.",
	"remote.accountMegabytes":
		"Beyond it, nothing more is indexed for that account. It takes about ten times as much on the disk. Empty: 200.",
	"web.render":
		"plain: the page as the site sends it. browser: opened in the server's Chrome or Edge, so pages built by JavaScript are read too (slower).",
};

/** Short titles: in the dashboard, the table must fit beside the menu, and on a phone. */
export const PRICE_COLUMNS: Record<string, string> = {
	input: "Input",
	output: "Output",
	cacheRead: "Cache read",
	cacheWrite: "Cache write 5 min",
	cacheWrite1h: "Cache write 1 h",
};
