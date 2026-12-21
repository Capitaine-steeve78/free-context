// The dashboard page: one self-contained HTML file, no build step and no external resource
// (it must work offline and load nothing from the internet).
export const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#000000">
<meta name="write-key" content="{{WRITE_KEY}}">
<title>Free-Context Insight</title>
<style>
	/* JetBrains Mono (SIL OFL 1.1, assets/JetBrains-Mono-OFL.txt), inlined at start: no request leaves the page. */
	@font-face { font-family: "JetBrains Mono"; src: url(data:font/woff2;base64,{{FONT}}) format("woff2"); font-weight: 100 800; font-display: swap; }
	:root {
		color-scheme: dark;
		--bg: #000000; --text: #d6d6d6; --bright: #ffffff; --dim: #7c7c7c; --line: #222222;
		--accent: #e3b341; --ok: #7bc47f; --error: #f0706a;
		font: 14px/1.6 "JetBrains Mono", ui-monospace, Consolas, monospace;
	}
	body { background: var(--bg); color: var(--text); max-width: 1040px; margin: 0 auto; padding: 2.5rem 1.5rem 4rem; }
	::selection { background: var(--accent); color: #000; }
	a, code { color: var(--bright); }
	h1 { font-size: 1rem; font-weight: 700; color: var(--bright); margin: 0; }
	h1::before { content: "$ "; color: var(--accent); }
	.subtitle { color: var(--dim); margin: .2rem 0 0; }
	h2 { font-size: .78rem; font-weight: 500; text-transform: uppercase; letter-spacing: .12em; color: var(--dim); margin: 2.5rem 0 .6rem; }
	h2::before { content: "# "; color: var(--accent); }

	nav { display: flex; gap: 1.5rem; margin: 1.8rem 0 0; border-bottom: 1px solid var(--line); }
	nav button { border: 0; border-bottom: 2px solid transparent; padding: .5rem 0; margin-bottom: -1px; color: var(--dim); }
	nav button:hover { color: var(--text); background: none; }
	nav button.active { color: var(--bright); border-bottom-color: var(--accent); }

	.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); margin: 2rem 0 0; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
	.card { padding: 1rem 1.2rem 1rem 0; }
	.card + .card { border-left: 1px solid var(--line); padding-left: 1.2rem; }
	.card .value { font-size: 1.6rem; font-weight: 600; color: var(--bright); font-variant-numeric: tabular-nums; }
	.card .label { color: var(--dim); font-size: .8rem; }

	table { width: 100%; border-collapse: collapse; font-size: .85rem; }
	th { font-weight: 500; color: var(--dim); text-align: left; padding: .35rem .8rem .35rem 0; border-bottom: 1px solid var(--line); }
	td { padding: .35rem .8rem .35rem 0; border-bottom: 1px solid #111; vertical-align: top; overflow-wrap: anywhere; }
	tbody tr:hover td { background: #0c0c0c; }
	td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
	td:has(> .bar) { width: 40%; }
	.bar { height: .5rem; background: var(--accent); min-width: 2px; margin-top: .45rem; }
	.empty, .hint { color: var(--dim); }
	.empty::before { content: "-- "; }

	button { font: inherit; color: var(--text); background: none; border: 1px solid #3a3a3a; padding: .2rem .8rem; cursor: pointer; }
	button:hover { border-color: var(--text); color: var(--bright); }
	button.danger { color: var(--error); border-color: transparent; padding: .2rem .4rem; }
	button.danger:hover { border-color: var(--error); }
	:focus-visible { outline: 1px solid var(--accent); outline-offset: 2px; }
	input, textarea, select { font: inherit; color: var(--bright); background: #0a0a0a; border: 1px solid #333; padding: .3rem .5rem; }
	input:focus, textarea:focus, select:focus { border-color: var(--accent); outline: none; }
	input[type="checkbox"] { accent-color: var(--accent); }
	form { display: flex; flex-wrap: wrap; align-items: center; gap: 1rem; margin: 1rem 0; }
	.fields { display: grid; gap: .35rem; margin: .4rem 0 .8rem; }
	.field { display: flex; gap: 1rem; align-items: center; flex-wrap: wrap; }
	.field > span { min-width: 15rem; color: var(--dim); }
	.field-help { margin: -.2rem 0 .2rem 16rem; font-size: .78rem; }
	.list { display: grid; gap: .5rem; flex: 1; }
	.list > button { justify-self: start; }
	.item { display: flex; gap: .8rem; align-items: flex-start; border-left: 2px solid var(--line); padding-left: .8rem; }
	.item > .fields { margin: 0; flex: 1; }
	.item.record > .fields { display: flex; flex-wrap: wrap; gap: .3rem 1rem; }
	.item.record .field > span { min-width: 0; }
	.item.record .field-help { display: none; }
	.item.record input[type="number"] { width: 5rem; }
	.config .error { color: var(--error); }
	textarea { display: block; width: 100%; min-height: 12rem; box-sizing: border-box; font-size: .82rem; margin: .5rem 0; resize: vertical; tab-size: 2; }
	details { margin: .8rem 0; color: var(--dim); }
	summary { cursor: pointer; }
	pre { font: inherit; font-size: .8rem; color: var(--text); border-left: 2px solid var(--line); padding-left: 1rem; overflow-x: auto; }

	.status { position: sticky; top: 0; z-index: 1; background: var(--bg); white-space: pre-wrap; margin: 0; padding: .4rem 0; }
	.status:empty { padding: 0; }
	.status.ok { color: var(--ok); }
	.status.error { color: var(--error); }
	.status:not(:empty)::before { content: "> "; }
	code.secret { user-select: all; color: var(--accent); border: 1px dashed var(--accent); padding: .1rem .4rem; }
</style>
</head>
<body>
<h1>Free-Context Insight</h1>
<p class="subtitle">Local activity. Nothing leaves this machine. <span id="data-dir"></span></p>
<nav>
	<button data-tab="activity" class="active">Activity</button>
	<button data-tab="team">Team</button>
	<button data-tab="memory">Memory</button>
	<button data-tab="code">Code</button>
	<button data-tab="skills">Skills</button>
	<button data-tab="settings">Settings</button>
</nav>
<div class="status" id="status" role="status"></div>

<section id="tab-activity">
	<div class="cards" id="cards"></div>
	<h2>Context saved per day</h2><div id="days"></div>
	<h2>By tool</h2><div id="tools"></div>
	<h2>Gateway: requests per day and model</h2><div id="gateway"></div>
	<h2>Indexed sources</h2><div id="sources"></div>
	<h2>Recent sessions</h2><div id="sessions"></div>
</section>

<section id="tab-team" hidden>
	<h2>Gateway accounts</h2>
	<p class="hint">Each developer sends their token in the <code>x-free-context-token</code> header. Accounts are only checked when <code>"auth": "required"</code> in the gateway settings.</p>
	<form id="add-member">
		<label>Name <input name="name" required pattern="[\\w.\\-]{1,64}"></label>
		<label><input type="checkbox" name="admin"> admin</label>
		<button>Add</button>
	</form>
	<div id="new-token"></div>
	<div id="members"></div>
</section>

<section id="tab-memory" hidden>
	<h2>Personal notes</h2>
	<p class="hint">Notes saved with <code>memory_save</code> on this machine, all projects. Team notes are in each project's <code>.free-context/memory.jsonl</code>, managed with git.</p>
	<div id="notes"></div>
</section>

<section id="tab-code" hidden>
	<h2>Indexed projects</h2>
	<p class="hint">Projects are indexed when the agent uses <code>code_context</code>, <code>code_impact</code>, <code>code_search</code> or <code>code_changes</code>: only changed files are read again.</p>
	<div id="code-projects"></div>
	<h2>Find a symbol</h2>
	<form id="code-search">
		<label>Project <select name="root" aria-label="Project"></select></label>
		<label>Words <input name="q" required placeholder="protect refusal"></label>
		<button>Search</button>
	</form>
	<div id="code-results"></div>
</section>

<section id="tab-skills" hidden>
	<h2>Team skills</h2>
	<p class="hint">Instructions for recurring tasks. Agents see the name and description of each enabled skill, and read the rest only when the task matches (<code>skill_list</code>, <code>skill_read</code>).</p>
	<div id="skills"></div>
	<h2 id="skill-title">New skill</h2>
	<form id="skill-form">
		<label>Name <input name="name" required pattern="[a-z0-9](?:[a-z0-9\\-]{0,62}[a-z0-9])?" placeholder="deploy-checklist"></label>
		<textarea name="content" spellcheck="false" aria-label="SKILL.md"></textarea>
		<button>Save</button>
	</form>
</section>

<section id="tab-settings" hidden>
	<h2>Version</h2>
	<p id="version" class="hint"></p>
	<button data-update="check">Check for updates</button> <button data-update="install">Update now</button>
	<p class="hint">Each file is checked before it is saved: an invalid file is refused and nothing changes.</p>
	<div id="configs"></div>
</section>
<script>
const kb = (bytes) => (bytes / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 }) + " KB";
const date = (ms) => ms ? new Date(ms).toLocaleString() : "never";
const escape = (text) => String(text ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function table(id, rows, columns) {
	const target = document.getElementById(id);
	if (rows.length === 0) { target.innerHTML = '<p class="empty">No data yet.</p>'; return; }
	const head = columns.map((c) => '<th class="' + (c.num ? "num" : "") + '">' + c.title + "</th>").join("");
	const body = rows.map((row) => "<tr>" + columns.map((c) =>
		'<td class="' + (c.num ? "num" : "") + '">' + (c.html ? c.html(row) : escape(c.value(row))) + "</td>").join("") + "</tr>").join("");
	target.innerHTML = "<table><thead><tr>" + head + "</tr></thead><tbody>" + body + "</tbody></table>";
}

function card(value, label) {
	return '<div class="card"><div class="value">' + escape(value) + '</div><div class="label">' + escape(label) + "</div></div>";
}

const writeKey = document.querySelector('meta[name="write-key"]').content;

/** Calls the dashboard API, keeping the ?token= of the page. Throws with the server's message. */
async function api(path, method = "GET", body) {
	const url = new URL(path, location.href);
	const token = new URLSearchParams(location.search).get("token");
	if (token) url.searchParams.set("token", token);
	const headers = method === "GET" ? {} : { "x-free-context-write-key": writeKey };
	if (body !== undefined) headers["content-type"] = "application/json";
	const response = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
	const data = await response.json().catch(() => ({}));
	if (!response.ok) throw new Error(data.error ?? "Error " + response.status);
	return data;
}

function status(message, ok) {
	const target = document.getElementById("status");
	target.textContent = message;
	target.className = "status " + (ok ? "ok" : "error");
}

/** Runs a change, shows its outcome, then reloads the tab. */
async function act(work, success) {
	try { await work(); status(success, true); } catch (error) { status(error.message, false); }
	await loadTab(currentTab);
}

const button = (label, attrs) => "<button " + attrs + ">" + escape(label) + "</button>";

async function loadActivity() {
	const data = await api("api/overview");
	if (data.errors.length) status("Could not read: " + data.errors.join("; "), false);
	document.getElementById("data-dir").textContent = "Data: " + data.dataDir;

	const raw = data.savingsByTool.reduce((sum, t) => sum + t.rawBytes, 0);
	const returned = data.savingsByTool.reduce((sum, t) => sum + t.returnedBytes, 0);
	const cost = data.gatewayByDay.reduce((sum, d) => sum + (d.costUsd ?? 0), 0);
	document.getElementById("cards").innerHTML =
		card(kb(raw - returned), "kept out of context") +
		card(raw ? Math.round((1 - returned / raw) * 100) + " %" : "–", "saved") +
		card(Math.round((raw - returned) / 4).toLocaleString(), "tokens saved (estimate)") +
		(data.priceReference
			? card("$" + (((raw - returned) / 4) * data.priceReference.inputPerMillion / 1e6).toFixed(2),
				"saved at " + data.priceReference.model + "'s input price (estimate)")
			: card("–", "$ saved: add prices.json in Settings")) +
		card("$" + cost.toFixed(2), "spent through the gateway (estimate)");

	const maxSaved = Math.max(1, ...data.savingsByDay.map((d) => d.rawBytes - d.returnedBytes));
	table("days", data.savingsByDay, [
		{ title: "Day", value: (r) => r.day },
		{ title: "Calls", num: true, value: (r) => r.calls },
		{ title: "Saved", num: true, value: (r) => kb(r.rawBytes - r.returnedBytes) },
		{ title: "", html: (r) => '<div class="bar" style="width:' + Math.round(100 * (r.rawBytes - r.returnedBytes) / maxSaved) + '%"></div>' },
	]);
	table("tools", data.savingsByTool, [
		{ title: "Tool", value: (r) => r.tool },
		{ title: "Calls", num: true, value: (r) => r.calls },
		{ title: "Produced", num: true, value: (r) => kb(r.rawBytes) },
		{ title: "Returned", num: true, value: (r) => kb(r.returnedBytes) },
	]);
	table("gateway", data.gatewayByDay, [
		{ title: "Day", value: (r) => r.day },
		{ title: "Model", value: (r) => r.model ?? "?" },
		{ title: "Requests", num: true, value: (r) => r.requests },
		{ title: "Input tokens", num: true, value: (r) => r.inputTokens.toLocaleString() },
		{ title: "Output tokens", num: true, value: (r) => r.outputTokens.toLocaleString() },
		{ title: "Cost", num: true, value: (r) => r.costUsd == null ? "no price" : "$" + r.costUsd.toFixed(3) },
	]);
	table("sources", data.indexedSources, [
		{ title: "Source", value: (r) => r.label },
		{ title: "Chunks", num: true, value: (r) => r.chunks },
		{ title: "Indexed", value: (r) => date(r.indexedAt) },
		{ title: "Expires", value: (r) => r.expiresAt ? date(r.expiresAt) : "never" },
		{ title: "", html: (r) => button("Delete", 'class="danger" data-delete-source="' + escape(r.label) + '"') },
	]);
	table("sessions", data.recentSessions, [
		{ title: "Session", value: (r) => r.sessionId },
		{ title: "Events", num: true, value: (r) => r.events },
		{ title: "Last activity", value: (r) => date(r.lastAt) },
	]);
}

async function loadTeam() {
	table("members", await api("api/team"), [
		{ title: "Name", value: (r) => r.name },
		{ title: "Role", value: (r) => r.role },
		{ title: "Created", value: (r) => date(r.createdAt) },
		{ title: "", html: (r) => button("Remove", 'class="danger" data-remove-member="' + escape(r.name) + '"') },
	]);
}

async function loadMemory() {
	table("notes", await api("api/memory"), [
		{ title: "Note", value: (r) => r.text },
		{ title: "Project", value: (r) => r.project },
		{ title: "Saved", value: (r) => date(Date.parse(r.createdAt)) },
		{ title: "", html: (r) => button("Delete", 'class="danger" data-delete-note="' + escape(r.id) + '"') },
	]);
}

const CONFIGS = {
	embeddings: "Semantic search",
	update: "Updates",
	sandbox: "Sandbox of ctx_execute",
	prices: "Model prices (dollars per million tokens)",
	protect: "Protect rules (personal)",
	gateway: "Gateway",
	remote: "Remote access (Claude.ai and mobile connectors)",
	web: "Web pages (team server)",
};

/** One line of help under some fields; the others are clear from their name. */
const HELP = {
	"embeddings.provider": "local: the model built into Free-Context. ollama: your own Ollama server. off: full-text search only.",
	"embeddings.model": "Empty: the default model of the provider.",
	"update.channel": "stable: releases. prerelease: the newest release of all. main: run the install script to update.",
	"update.auto": "Check once a day, when the MCP server starts, and install a newer version.",
	"sandbox.network": "Let the code run by ctx_execute reach the network.",
	"sandbox.isolation": "auto: the best available on this system. off: a plain process with your rights. docker: a container.",
	"sandbox.images": "Only with docker: a language (python, shell...) and the image to use for it.",
	"protect.mode": "audit: only record what would be blocked, to try rules out.",
	"protect.rules.kind": "Empty: every kind of action.",
	"protect.rules.command": "Regular expression tested against the shell command.",
	"protect.rules.path": "Glob pattern tested against the file path, e.g. **/.env",
	"protect.rules.outsideProject": "Only files outside the project folder.",
	"gateway.auth": "required: each request needs a developer token (Team tab).",
	"gateway.quota": "Leave the limit empty for no quota.",
	"gateway.quota.mode": "soft: warn only. hard: refuse beyond the limit plus the overage.",
	"gateway.compressToolResultsOver": "Bytes. Larger tool results are shortened before the model sees them. Empty: off.",
	"remote.enabled": "Let Claude.ai and the mobile apps reach this server.",
	"web.render": "browser: open HTML pages in the server's Chrome or Edge, so pages built by JavaScript are indexed too. Slower.",
};

/** "compressToolResultsOver" -> "Compress tool results over" */
const label = (name) => { const words = name.replace(/([A-Z])/g, " $1").toLowerCase(); return words[0].toUpperCase() + words.slice(1); };
const el = (tag, attributes = {}, ...children) => {
	const node = document.createElement(tag);
	for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
	node.append(...children);
	return node;
};

/**
 * Builds the input for a value from its JSON Schema (sent by the server, made from the same rules
 * that check the file when it is saved). Each input has a read() that gives the value back, or
 * undefined when left empty.
 */
function field(schema, value, path, required) {
	if (value === undefined) value = schema.default;
	const optional = !required && schema.default === undefined;
	if (schema.enum) {
		const select = el("select", { "aria-label": path });
		if (optional) select.append(el("option", { value: "" }, "—"));
		for (const choice of schema.enum) select.append(el("option", { value: choice }, choice));
		select.value = value ?? "";
		select.read = () => select.value || undefined;
		return select;
	}
	if (schema.type === "boolean") {
		const box = el("input", { type: "checkbox", "aria-label": path });
		box.checked = value === true;
		box.read = () => box.checked || (optional ? undefined : false);
		return box;
	}
	if (schema.type === "number" || schema.type === "integer") {
		const input = el("input", { type: "number", "aria-label": path, step: schema.type === "integer" ? "1" : "any" });
		if (schema.minimum !== undefined) input.min = schema.minimum;
		if (schema.exclusiveMinimum !== undefined) input.min = schema.exclusiveMinimum;
		input.value = value ?? "";
		input.read = () => input.value === "" ? undefined : Number(input.value);
		return input;
	}
	if (schema.type === "array") return list(schema.items, value ?? [], path);
	if (schema.type === "object" && schema.additionalProperties && !schema.properties)
		return record(schema.additionalProperties, value ?? {}, path);
	if (schema.type === "object") return form(schema, value ?? {}, path, optional);
	const input = el("input", { "aria-label": path, size: "40" });
	input.value = value ?? "";
	input.read = () => input.value === "" ? undefined : input.value;
	return input;
}

/** An object: one line per property. An optional one is left out while its required fields are empty. */
function form(schema, value, path, optional) {
	const box = el("div", { class: "fields" });
	const inputs = {};
	for (const [name, child] of Object.entries(schema.properties ?? {})) {
		const childPath = path + "." + name;
		const required = (schema.required ?? []).includes(name);
		const input = field(child, value[name], childPath, required);
		inputs[name] = { input, required };
		const help = HELP[childPath.replace(/\\.\\d+/g, "")];
		box.append(el("label", { class: "field" }, el("span", {}, label(name)), input),
			...(help ? [el("p", { class: "hint field-help" }, help)] : []));
	}
	box.read = () => {
		const result = {};
		for (const [name, { input }] of Object.entries(inputs)) {
			const read = input.read();
			if (read !== undefined) result[name] = read;
		}
		const requiredEmpty = Object.entries(inputs).some(([name, { required }]) => required && result[name] === undefined);
		return optional && requiredEmpty && Object.keys(inputs).some((n) => inputs[n].required) ? undefined : result;
	};
	return box;
}

/** A list (e.g. protect rules): one block per item, with Remove, and an Add button. */
function list(itemSchema, values, path) {
	const box = el("div", { class: "list" });
	const items = el("div");
	const add = (value) => {
		const input = field(itemSchema, value, path + "." + items.children.length, true);
		const remove = el("button", { type: "button", class: "danger" }, "Remove");
		const item = el("div", { class: "item" }, input, remove);
		remove.onclick = () => item.remove();
		item.read = input.read;
		items.append(item);
	};
	values.forEach(add);
	const more = el("button", { type: "button" }, "+ Add");
	more.onclick = () => add(undefined);
	box.append(items, more);
	box.read = () => [...items.children].map((item) => item.read());
	return box;
}

/**
 * A name -> value table (model prices, Docker images). For prices, the reference model of the
 * "$ saved" card is the first one: picked here, it is written first.
 */
function record(valueSchema, values, path) {
	const box = el("div", { class: "list" });
	const rows = el("div");
	const reference = path === "prices" ? el("select", { "aria-label": "Reference model" }) : null;
	const refreshReference = () => {
		if (!reference) return;
		const current = reference.value || Object.keys(values)[0] || "";
		reference.replaceChildren(...[...rows.children].map((row) => row.key.value).filter(Boolean)
			.map((key) => el("option", { value: key }, key)));
		reference.value = current;
	};
	const add = (key, value) => {
		const name = el("input", { "aria-label": "Name", placeholder: "name", size: "22" });
		name.value = key ?? "";
		name.onchange = refreshReference;
		const input = field(valueSchema, value, path + ".value", true);
		const remove = el("button", { type: "button", class: "danger" }, "Remove");
		const row = el("div", { class: "item record" }, name, input, remove);
		remove.onclick = () => { row.remove(); refreshReference(); };
		row.key = name;
		row.read = input.read;
		rows.append(row);
	};
	for (const [key, value] of Object.entries(values)) add(key, value);
	const more = el("button", { type: "button" }, "+ Add");
	more.onclick = () => add();
	if (reference) box.append(el("label", { class: "field" }, el("span", {}, "Reference model of the $ saved card"), reference));
	box.append(rows, more);
	refreshReference();
	box.read = () => {
		const entries = [...rows.children].filter((row) => row.key.value).map((row) => [row.key.value, row.read()]);
		if (reference) entries.sort((a, b) => (b[0] === reference.value) - (a[0] === reference.value));
		return Object.fromEntries(entries);
	};
	return box;
}

async function loadSettings() {
	const info = await api("api/version");
	document.getElementById("version").textContent =
		"Free-Context " + info.version + ", " + info.channel + " channel, daily check " + (info.auto ? "on" : "off") + ".";
	const target = document.getElementById("configs");
	target.innerHTML = "";
	for (const [name, title] of Object.entries(CONFIGS)) {
		const data = await api("api/config/" + name);
		const section = el("section", { class: "config" }, el("h2", {}, title));
		let value;
		try { value = data.content === null ? undefined : JSON.parse(data.content); }
		catch { section.append(el("p", { class: "error" }, "This file is not valid JSON: fix it in Advanced below.")); }
		const editor = field(data.schema, value, name, true);
		const save = el("button", { type: "button" }, "Save");
		save.onclick = () => saveConfig(name, editor.read());
		const raw = el("textarea", { spellcheck: "false", "aria-label": title + " (JSON)" });
		raw.value = data.content ?? "";
		const saveRaw = el("button", { type: "button" }, "Save JSON");
		saveRaw.onclick = () => {
			try { saveConfig(name, JSON.parse(raw.value)); }
			catch (error) { status("Not valid JSON: " + error.message, false); }
		};
		section.append(editor, save,
			el("p", { class: "hint" }, "Applies: " + data.appliesWhen),
			el("details", {}, el("summary", {}, "Advanced: " + data.file), raw, saveRaw));
		if (data.defaultRules) section.append(el("details", {}, el("summary", {}, "Default rules (always active, weakest level)"),
			el("pre", {}, JSON.stringify(data.defaultRules, null, 2))));
		target.append(section);
	}
}

function saveConfig(name, content) {
	api("api/config/" + name, "PUT", content)
		.then((r) => { status(CONFIGS[name] + ": saved. Applies: " + r.appliesWhen, true); loadSettings(); })
		.catch((error) => status(CONFIGS[name] + " not saved: " + error.message, false));
}

async function loadCode() {
	const projects = await api("api/code");
	table("code-projects", projects, [
		{ title: "Project", value: (r) => r.root },
		{ title: "Files", num: true, value: (r) => r.files },
		{ title: "Symbols", num: true, value: (r) => r.symbols.toLocaleString() },
		{ title: "Up to date at", value: (r) => date(r.indexedAt) },
	]);
	const select = document.querySelector("#code-search select");
	const chosen = select.value;
	select.innerHTML = projects.map((p) => "<option>" + escape(p.root) + "</option>").join("");
	if (chosen) select.value = chosen;
}

const SKILL_TEMPLATE = (name) => "---\\nname: " + name + "\\ndescription: When to use this skill, in one sentence.\\n---\\n\\n# Steps\\n\\n1. ...\\n";

async function loadSkills() {
	table("skills", await api("api/skills"), [
		{ title: "Skill", value: (r) => r.name },
		{ title: "Description", value: (r) => r.description },
		{ title: "", html: (r) => button(r.enabled ? "Enabled" : "Disabled", 'data-toggle-skill="' + escape(r.name) + '" data-enabled="' + r.enabled + '"') },
		{ title: "", html: (r) => button("Edit", 'data-edit-skill="' + escape(r.name) + '"') },
		{ title: "", html: (r) => button("Delete", 'class="danger" data-delete-skill="' + escape(r.name) + '"') },
	]);
	const form = document.getElementById("skill-form");
	if (!form.elements.content.value) form.elements.content.value = SKILL_TEMPLATE("my-skill");
}

// The numbers change while agents work: refresh them while the Activity tab is shown.
setInterval(() => {
	if (currentTab === "activity" && !document.hidden) loadActivity().catch((error) => status(error.message, false));
}, 15000);

const LOADERS = { activity: loadActivity, team: loadTeam, memory: loadMemory, code: loadCode, skills: loadSkills, settings: loadSettings };
let currentTab = "activity";

async function loadTab(tab) {
	currentTab = tab;
	for (const name of Object.keys(LOADERS)) document.getElementById("tab-" + name).hidden = name !== tab;
	for (const b of document.querySelectorAll("nav button")) b.classList.toggle("active", b.dataset.tab === tab);
	try { await LOADERS[tab](); } catch (error) { status(error.message, false); }
}

document.addEventListener("click", (event) => {
	const target = event.target.closest("button");
	if (!target) return;
	const d = target.dataset;
	if (d.tab) { status("", true); document.getElementById("new-token").innerHTML = ""; loadTab(d.tab); }
	else if (d.deleteSource && confirm("Delete the indexed source " + d.deleteSource + "?"))
		act(() => api("api/sources?label=" + encodeURIComponent(d.deleteSource), "DELETE"), "Source deleted.");
	else if (d.removeMember && confirm("Remove " + d.removeMember + "? Their token stops working at once."))
		act(() => api("api/team/" + encodeURIComponent(d.removeMember), "DELETE"), "Account removed.");
	else if (d.deleteNote && confirm("Delete this note?"))
		act(() => api("api/memory/" + encodeURIComponent(d.deleteNote), "DELETE"), "Note deleted.");
	else if (d.update) {
		status(d.update === "check" ? "Checking..." : "Updating...", true);
		api("api/update", "POST", { checkOnly: d.update === "check" })
			.then((result) => status(result.message, true), (error) => status(error.message, false));
	}
	else if (d.toggleSkill)
		act(() => api("api/skills/" + encodeURIComponent(d.toggleSkill), "PUT", { enabled: d.enabled !== "true" }), "Skill updated.");
	else if (d.deleteSkill && confirm("Delete the skill " + d.deleteSkill + "?"))
		act(() => api("api/skills/" + encodeURIComponent(d.deleteSkill), "DELETE"), "Skill deleted.");
	else if (d.editSkill)
		api("api/skills/" + encodeURIComponent(d.editSkill)).then((skill) => {
			const form = document.getElementById("skill-form");
			form.elements.name.value = skill.name;
			form.elements.content.value = skill.content;
			document.getElementById("skill-title").textContent = "Edit " + skill.name;
			form.scrollIntoView();
		}).catch((error) => status(error.message, false));
});

document.getElementById("add-member").addEventListener("submit", async (event) => {
	event.preventDefault();
	const form = event.target;
	try {
		const { name, token } = await api("api/team", "POST", { name: form.elements.name.value, admin: form.elements.admin.checked });
		document.getElementById("new-token").innerHTML = "<p>Token for " + escape(name) +
			' (shown only once, copy it now): <code class="secret">' + escape(token) + "</code></p>";
		form.reset();
		status("Account created.", true);
	} catch (error) { status(error.message, false); }
	await loadTeam();
});

document.getElementById("code-search").addEventListener("submit", async (event) => {
	event.preventDefault();
	const form = event.target;
	try {
		const rows = await api("api/code/search?root=" + encodeURIComponent(form.elements.root.value) +
			"&q=" + encodeURIComponent(form.elements.q.value));
		table("code-results", rows, [
			{ title: "Kind", value: (r) => r.kind },
			{ title: "Symbol", value: (r) => (r.container ? r.container + "." : "") + r.name },
			{ title: "Where", value: (r) => r.path + ":" + r.start_line },
		]);
		status(rows.length === 50 ? "First 50 matches: add a word to narrow." : "", true);
	} catch (error) { status(error.message, false); }
});

document.getElementById("skill-form").addEventListener("submit", async (event) => {
	event.preventDefault();
	const form = event.target;
	const name = form.elements.name.value;
	await act(() => api("api/skills/" + encodeURIComponent(name), "PUT", { content: form.elements.content.value }), "Skill " + name + " saved.");
});

loadTab("activity");
</script>
</body>
</html>
`;
