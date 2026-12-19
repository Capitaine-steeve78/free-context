// The dashboard page: one self-contained HTML file, no build step and no external resource
// (it must work offline and load nothing from the internet).
export const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="write-key" content="{{WRITE_KEY}}">
<title>Free-Context Insight</title>
<style>
	:root { color-scheme: light dark; --accent: #2f6fdf; --muted: #888; font-family: system-ui, sans-serif; }
	body { max-width: 1000px; margin: 2rem auto; padding: 0 1rem; line-height: 1.5; }
	h1 { margin-bottom: 0; }
	.subtitle { color: var(--muted); margin-top: .25rem; }
	.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 1rem; margin: 1.5rem 0; }
	.card { border: 1px solid #8884; border-radius: 8px; padding: 1rem; }
	.card .value { font-size: 1.6rem; font-weight: 600; }
	.card .label { color: var(--muted); font-size: .9rem; }
	table { width: 100%; border-collapse: collapse; margin-bottom: 2rem; font-size: .95rem; }
	th, td { text-align: left; padding: .4rem .6rem; border-bottom: 1px solid #8883; }
	td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
	.bar { height: .6rem; background: var(--accent); border-radius: 3px; min-width: 2px; }
	.empty { color: var(--muted); font-style: italic; }
	nav { display: flex; gap: .5rem; margin: 1rem 0; }
	nav button.active { background: var(--accent); color: white; }
	button { font: inherit; padding: .3rem .8rem; border: 1px solid #8886; border-radius: 6px; background: transparent; color: inherit; cursor: pointer; }
	button.danger { color: #d33; }
	input, textarea { font: inherit; padding: .3rem .5rem; border: 1px solid #8886; border-radius: 6px; background: transparent; color: inherit; }
	textarea { width: 100%; min-height: 12rem; font-family: ui-monospace, monospace; font-size: .85rem; box-sizing: border-box; }
	.status { margin: .5rem 0; white-space: pre-wrap; position: sticky; top: 0; background: Canvas; }
	.status.error { color: #d33; }
	.status.ok { color: #2a2; }
	.hint { color: var(--muted); font-size: .9rem; }
	code.secret { user-select: all; padding: .2rem .4rem; border: 1px dashed var(--accent); }
</style>
</head>
<body>
<h1>Free-Context Insight</h1>
<p class="subtitle">Local activity. Nothing leaves this machine.</p>
<nav>
	<button data-tab="activity" class="active">Activity</button>
	<button data-tab="team">Team</button>
	<button data-tab="memory">Memory</button>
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

<section id="tab-settings" hidden>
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

	const raw = data.savingsByTool.reduce((sum, t) => sum + t.rawBytes, 0);
	const returned = data.savingsByTool.reduce((sum, t) => sum + t.returnedBytes, 0);
	const cost = data.gatewayByDay.reduce((sum, d) => sum + (d.costUsd ?? 0), 0);
	document.getElementById("cards").innerHTML =
		card(kb(raw - returned), "kept out of context") +
		card(raw ? Math.round((1 - returned / raw) * 100) + " %" : "–", "saved") +
		card(Math.round((raw - returned) / 4).toLocaleString(), "tokens saved (estimate)") +
		card("$" + cost.toFixed(2), "gateway cost (estimate)");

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
	protect: { title: "Protect rules (personal)", example: { mode: "enforce", rules: [] } },
	gateway: { title: "Gateway", example: { auth: "off", retentionDays: 30 } },
	prices: { title: "Model prices (dollars per million tokens)", example: {} },
	embeddings: { title: "Semantic search", example: { provider: "off", url: "http://127.0.0.1:11434", model: "nomic-embed-text" } },
};

async function loadSettings() {
	const target = document.getElementById("configs");
	target.innerHTML = "";
	for (const [name, info] of Object.entries(CONFIGS)) {
		const data = await api("api/config/" + name);
		const section = document.createElement("div");
		section.innerHTML = "<h2>" + escape(info.title) + "</h2>" +
			'<p class="hint">' + escape(data.file) + (data.content === null ? " (does not exist yet: example below)" : "") +
			". Applies: " + escape(data.appliesWhen) + "</p>" +
			'<textarea spellcheck="false" aria-label="' + escape(info.title) + '"></textarea>' +
			button("Save", 'data-save-config="' + name + '"') +
			(data.defaultRules ? "<details><summary>Default rules (always active, weakest level)</summary><pre>" +
				escape(JSON.stringify(data.defaultRules, null, 2)) + "</pre></details>" : "");
		section.querySelector("textarea").value = data.content ?? JSON.stringify(info.example, null, "\t");
		target.append(section);
	}
}

const LOADERS = { activity: loadActivity, team: loadTeam, memory: loadMemory, settings: loadSettings };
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
	else if (d.saveConfig) {
		let content;
		try { content = JSON.parse(target.previousElementSibling.value); }
		catch (error) { status("Not valid JSON: " + error.message, false); return; }
		api("api/config/" + d.saveConfig, "PUT", content)
			.then((r) => status("Saved to " + r.saved + ". Applies: " + r.appliesWhen, true))
			.catch((error) => status(error.message, false));
	}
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

loadTab("activity");
</script>
</body>
</html>
`;
