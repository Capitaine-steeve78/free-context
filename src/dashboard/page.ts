// The dashboard page: one self-contained HTML file, no build step and no external resource
// (it must work offline and load nothing from the internet).
export const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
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
</style>
</head>
<body>
<h1>Free-Context Insight</h1>
<p class="subtitle">Local activity. Nothing leaves this machine.</p>
<div class="cards" id="cards"></div>
<h2>Context saved per day</h2><div id="days"></div>
<h2>By tool</h2><div id="tools"></div>
<h2>Gateway: requests per day and model</h2><div id="gateway"></div>
<h2>Indexed sources</h2><div id="sources"></div>
<h2>Recent sessions</h2><div id="sessions"></div>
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

async function load() {
	const response = await fetch("api/overview" + location.search);
	if (!response.ok) { document.body.innerHTML = "<p>Access refused (" + response.status + ").</p>"; return; }
	const data = await response.json();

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
	]);
	table("sessions", data.recentSessions, [
		{ title: "Session", value: (r) => r.sessionId },
		{ title: "Events", num: true, value: (r) => r.events },
		{ title: "Last activity", value: (r) => date(r.lastAt) },
	]);
}
load();
</script>
</body>
</html>
`;
