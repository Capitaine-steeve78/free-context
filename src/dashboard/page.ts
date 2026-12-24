// The dashboard page: one self-contained HTML file, no build step and no external resource
// (it must work offline and load nothing from the internet).
import { VERSION } from "../version.js";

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
		/* One accent, turquoise; red only for errors and deletions. */
		--accent: #2dd4bf; --accent-soft: rgba(45, 212, 191, .12); --error: #f0706a;
		font: 16px/1.6 "JetBrains Mono", ui-monospace, Consolas, monospace;
	}
	/* The tabs in a band on the left, the content over the rest of the screen. */
	body { background: var(--bg); color: var(--text); margin: 0; display: grid; grid-template-columns: 16rem minmax(0, 1fr); min-height: 100vh; }
	aside { border-right: 1px solid var(--line); padding: 2rem 1.4rem; position: sticky; top: 0; height: 100vh; box-sizing: border-box; overflow-y: auto; display: flex; flex-direction: column; }
	/* The update, at the bottom of the band on every tab. */
	/* What a member of a team server does not get (the server refuses it anyway). */
	body[data-role="member"] .admin-only, body:not([data-place="client"]):not([data-place="server"]) .team-only,
	body[data-place="client"] .local-only, body[data-place="server"] .local-only { display: none !important; }
	#sign-out { margin: .3rem 0 .8rem; }
	#update-box { margin-top: auto; padding-top: 1rem; border-top: 1px solid var(--line); font-size: .9rem; }
	#update-box .progress { height: .4rem; background: var(--line); margin: .5rem 0 .2rem; }
	#update-box .progress div { height: 100%; background: var(--accent); }
	#update-box button { margin-top: .5rem; }
	#update-box .error { color: var(--error); }
	main { padding: 2rem 2.5rem 4rem; min-width: 0; }
	::selection { background: var(--accent); color: #000; }
	a, code { color: var(--bright); }
	h1 { font-size: 1.1rem; font-weight: 700; color: var(--bright); margin: 0; }
	h1::before { content: "$ "; color: var(--accent); }
	.subtitle { color: var(--dim); margin: .4rem 0 0; font-size: .85rem; overflow-wrap: anywhere; }
	h2 { font-size: .9rem; font-weight: 500; text-transform: uppercase; letter-spacing: .12em; color: var(--dim); margin: 2.5rem 0 .6rem; }
	h2::before { content: "# "; color: var(--accent); }

	nav { display: flex; flex-direction: column; gap: .2rem; margin: 2rem 0 0; }
	nav button { border: 0; border-left: 2px solid transparent; padding: .5rem .8rem; text-align: left; color: var(--dim); }
	nav button:hover { color: var(--text); background: #0c0c0c; }
	nav button.active { position: relative; color: var(--bright); background: #0c0c0c; }
	/* The bar slides from the tab just left: loadTab() gives how far it was. */
	nav button.active::before { content: ""; position: absolute; top: 0; bottom: 0; left: -2px; width: 2px; background: var(--accent); animation: slide .2s ease-out; }
	@keyframes slide { from { transform: translateY(var(--from, 0)); } }

	.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); margin: 2rem 0 0; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
	.cards[hidden] { display: none; }
	.card { padding: 1rem 1.2rem 1rem 0; }
	.card + .card { border-left: 1px solid var(--line); padding-left: 1.2rem; }
	.card .value { font-size: 1.8rem; font-weight: 600; color: var(--bright); font-variant-numeric: tabular-nums; }
	.card .label { color: var(--dim); font-size: .9rem; }

	table { width: 100%; border-collapse: collapse; font-size: .95rem; }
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
	/* Going back to an earlier version. */
	button.go-back { color: #ff2d2d; border-color: #ff2d2d; }
	button.go-back:hover { color: #000; background: #ff2d2d; border-color: #ff2d2d; }
	:focus-visible { outline: 1px solid var(--accent); outline-offset: 2px; }
	input, textarea, select { font: inherit; color: var(--bright); background: #0a0a0a; border: 1px solid #333; padding: .3rem .5rem; }
	input:focus, textarea:focus, select:focus { border-color: var(--accent); outline: none; }
	/* Dropdowns in the page's own style; a browser without base-select keeps its native list. */
	select { max-width: 100%; box-sizing: border-box; cursor: pointer; }
	@supports (appearance: base-select) {
		select, ::picker(select) { appearance: base-select; }
		select { align-items: center; gap: .8rem; border-radius: 0; }
		select:hover { border-color: var(--accent); }
		select::picker-icon { content: "▾"; color: var(--accent); }
		select:open::picker-icon { rotate: 180deg; }
		::picker(select) { background: #0a0a0a; border: 1px solid var(--accent); margin-block: .3rem; padding: 0; position-try-order: normal; }
		option { padding: .4rem .7rem; color: var(--text); overflow-wrap: anywhere; }
		option:hover, option:focus-visible { background: var(--accent-soft); color: var(--bright); outline: none; }
		option:checked { color: var(--accent); }
		option::checkmark { content: ">"; }
	}
	input[type="checkbox"] { accent-color: var(--accent); }
	form { display: flex; flex-wrap: wrap; align-items: center; gap: 1rem; margin: 1rem 0; }

	/* Settings: one panel per file, a label column with its help, then the input. */
	input[type="radio"] { accent-color: var(--accent); }
	#chat-messages td:not(:nth-child(4), :nth-child(5)) { white-space: nowrap; }
	/* A tab that is not turned on, or still empty (.waiting): made-up data, blurred, behind a popup. Only this area: the menu stays usable. */
	.blurred:not([hidden]) { position: relative; display: grid; place-items: center; min-height: 28rem; box-sizing: border-box; padding: 2rem 1rem; overflow: hidden; border: 1px solid var(--line); }
	:not(.blurred) > .example, :not(.blurred) > .popup > h3 { display: none; }
	.example { position: absolute; inset: 0; padding: 1rem; filter: blur(5px); }
	.example td:not(:last-child) { white-space: nowrap; }
	.blurred > .popup { position: relative; box-sizing: border-box; width: 100%; max-width: 44rem; margin: 0; background: var(--bg); border-color: var(--accent); }
	.popup form { margin-bottom: 0; }
	.popup h2 { margin-top: 1rem; }
	#chat-empty { margin-top: 1.5rem; }
	.subtabs { display: flex; flex-wrap: wrap; gap: .5rem; margin: 1.2rem 0 0; }
	.subtabs button[aria-selected="true"] { color: #000; background: var(--accent); border-color: var(--accent); }
	/* Charts: bars drawn with CSS, nothing loaded. */
	.columns { display: flex; align-items: flex-end; gap: 3px; height: 12rem; border-bottom: 1px solid var(--line); margin-top: .6rem; }
	.columns div { flex: 1; background: var(--accent); min-height: 1px; }
	.columns div:hover { background: var(--bright); }
	.axis { display: flex; justify-content: space-between; color: var(--dim); font-size: .85rem; margin-top: .3rem; }
	.rows { display: grid; grid-template-columns: minmax(6rem, max-content) minmax(0, 1fr) max-content; gap: .45rem 1rem; align-items: center; margin-top: .6rem; }
	.rows .row { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; align-items: center; gap: .3rem 1rem; }
	.rows .row > span:first-child { overflow-wrap: anywhere; }
	.rows .bar { margin-top: 0; grid-row: 1; grid-column: 2; }
	.rows .num { text-align: right; color: var(--bright); grid-row: 1; grid-column: 3; }
	.panel { border: 1px solid var(--line); padding: 1.4rem 1.6rem 1.2rem; margin: 1.6rem 0; }
	.panel h3 { font-size: 1.1rem; font-weight: 600; color: var(--bright); margin: 0 0 .3rem; }
	.panel h3::before { content: "> "; color: var(--accent); }
	.panel .about { color: var(--dim); margin: 0 0 1.4rem; max-width: 72ch; }
	.fields { display: grid; gap: 1.2rem; }
	.field { display: grid; grid-template-columns: minmax(14rem, 22rem) 1fr; gap: .5rem 2rem; align-items: start; }
	.field-label { color: var(--text); padding-top: .3rem; }
	.field-label small { display: block; color: var(--dim); font-size: .88rem; line-height: 1.5; margin-top: .25rem; }
	.field > :last-child { justify-self: start; max-width: 100%; }
	.field input[type="checkbox"] { margin-top: .55rem; width: 1rem; height: 1rem; }
	.field .fields { border-left: 2px solid var(--line); padding-left: 1.2rem; }
	.fields.about-rows { gap: .5rem; }
	.about-rows .field { row-gap: 0; }
	.about-rows .field > :last-child { padding-top: .3rem; overflow-wrap: anywhere; color: var(--bright); }
	.list { display: grid; gap: .8rem; }
	.list > button { justify-self: start; }
	.item { display: flex; gap: 1rem; align-items: flex-start; border: 1px solid var(--line); padding: 1rem; }
	.item > .fields { flex: 1; border-left: 0; padding-left: 0; }
	.item .field { grid-template-columns: minmax(10rem, 14rem) 1fr; }
	/* Model prices: a table with its head kept on top while scrolling. */
	.prices-tools { display: flex; flex-wrap: wrap; gap: .8rem 1.4rem; align-items: center; margin: .6rem 0; }
	.prices-tools label { display: flex; gap: .6rem; align-items: center; }
	.prices-scroll { max-height: 34rem; overflow: auto; border: 1px solid var(--line); }
	.prices table { margin: 0; }
	.prices thead th { position: sticky; top: 0; background: var(--bg); z-index: 1; border-bottom: 1px solid var(--line); padding: .5rem .6rem; }
	.prices td { padding: .25rem .6rem; vertical-align: middle; }
	.prices td input[type="number"] { width: 5rem; text-align: right; }
	.prices thead th.num { white-space: normal; max-width: 6.5rem; }
	.prices td.model { white-space: nowrap; color: var(--bright); }
	.prices tr.group th { text-align: left; color: var(--accent); padding: .9rem .6rem .3rem; }
	/* A changed price: a turquoise mark, tint and bold figure, so it does not rest on color alone. */
	.prices tr.changed td.model::before { content: "✎ "; color: var(--accent); }
	.prices tr.changed { background: var(--accent-soft); }
	.prices tr.changed input { border-color: var(--accent); font-weight: bold; }
	.prices .actions-cell { white-space: nowrap; }
	.prices .actions-cell button + button { margin-left: .4rem; }
	.long-fields { display: flex; flex-wrap: wrap; gap: .6rem 1.2rem; }
	.long-fields label { display: flex; flex-direction: column; gap: .2rem; color: var(--dim); }
	/* A name -> value table (images): one line per entry. */
	.record-table { display: grid; gap: .4rem; }
	.record-row { display: grid; grid-template-columns: 16rem 1fr auto; gap: 1rem; align-items: center; }
	.actions { display: flex; flex-wrap: wrap; gap: 1rem; align-items: center; margin-top: 1.4rem; padding-top: 1rem; border-top: 1px dashed var(--line); }
	.actions .hint { font-size: .9rem; }
	button.primary { color: var(--accent); border-color: var(--accent); }
	button.primary:hover { color: #000; background: var(--accent); }
	.panel .error { color: var(--error); }
	textarea { display: block; width: 100%; min-height: 12rem; box-sizing: border-box; font-size: .92rem; margin: .5rem 0; resize: vertical; tab-size: 2; }
	/* Skills: a list, then one skill at a time in its place. */
	button.fill { background: var(--accent); color: #000; border-color: var(--accent); font-weight: 600; }
	button.fill:hover { color: #000; background: var(--bright); border-color: var(--bright); }
	.skill-intro { max-width: 76ch; margin: .4rem 0 0; }
	.skill-buttons { display: flex; flex-wrap: wrap; gap: .8rem; margin: 1.4rem 0; }
	.skill { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: .6rem 1.4rem; align-items: center; border: 1px solid var(--line); padding: 1rem 1.2rem; margin-bottom: .7rem; }
	.skill h3 { font-size: 1rem; font-weight: 600; color: var(--bright); margin: 0; overflow-wrap: anywhere; }
	.skill p { color: var(--dim); margin: .2rem 0 0; overflow-wrap: anywhere; }
	.switch { display: inline-flex; gap: .6rem; align-items: center; white-space: nowrap; border-color: transparent; padding: .2rem .4rem; }
	.switch::before { content: ""; box-sizing: border-box; width: 2.2rem; height: 1.1rem; border: 1px solid var(--accent); background: linear-gradient(var(--accent), var(--accent)) no-repeat right 2px center / .8rem calc(100% - 4px); }
	.switch[aria-checked="false"] { color: var(--dim); }
	.switch[aria-checked="false"]::before { border-color: #3a3a3a; background: linear-gradient(var(--dim), var(--dim)) no-repeat left 2px center / .8rem calc(100% - 4px); }
	.steps { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1rem; margin: 1.6rem 0; padding: 0; list-style: none; }
	.steps li { border: 1px solid var(--line); padding: 1rem 1.2rem; }
	.steps b { display: block; color: var(--accent); }
	.skill-head { display: flex; flex-wrap: wrap; gap: .8rem 1.4rem; align-items: center; justify-content: space-between; margin: 1.2rem 0; }
	.skill-head h3 { font-size: 1.4rem; color: var(--bright); margin: 0; overflow-wrap: anywhere; }
	#skill-form { display: block; }
	#skill-form label:not([hidden]) { display: block; margin: 1.2rem 0; color: var(--bright); }
	#skill-form small { display: block; color: var(--dim); font-size: .88rem; }
	#skill-form [name="name"] { display: block; margin-top: .4rem; width: 100%; max-width: 24rem; box-sizing: border-box; }
	#skill-form [name="when"] { min-height: 0; field-sizing: content; }
	.skill-editor { display: grid; grid-template-columns: 17rem minmax(0, 1fr); border: 1px solid var(--line); margin-top: .5rem; }
	.skill-files { border-right: 1px solid var(--line); padding: .6rem 0; }
	.skill-files button { display: block; width: 100%; border: 0; border-left: 2px solid transparent; padding: .4rem 1rem; text-align: left; color: var(--dim); overflow-wrap: anywhere; }
	.skill-files button:hover { color: var(--text); background: #0c0c0c; }
	.skill-files button[aria-current="true"] { color: var(--bright); border-left-color: var(--accent); background: #0c0c0c; }
	.skill-files #add-file { color: var(--accent); }
	.skill-files input { width: calc(100% - 2rem); box-sizing: border-box; margin: .4rem 1rem; }
	.skill-text { display: flex; flex-direction: column; background: #0a0a0a; }
	.skill-text textarea { flex: 1; min-height: 22rem; border-color: transparent; margin: 0; padding: .8rem 1rem; }
	.skill-text button { align-self: end; margin: .4rem; }
	#delete-skill { margin-left: auto; }
	/* The marketplace: one box per repository, and the changes of a skill before they are accepted. */
	#skill-tabs { margin-bottom: 1.4rem; }
	.skill .from { font-size: .88rem; margin-top: .45rem; }
	.new { color: var(--accent); }
	.tag { font-size: .82rem; font-weight: 400; border: 1px solid #3a3a3a; color: var(--dim); padding: .05rem .5rem; }
	.tag.user { color: var(--accent); border-color: var(--accent); }
	.tag.official { color: #000; background: var(--accent); border-color: var(--accent); }
	.updates:not([hidden]) { display: flex; flex-wrap: wrap; gap: .8rem 1.2rem; align-items: center; justify-content: space-between; border: 1px solid var(--accent); padding: .8rem 1.2rem; margin-bottom: 1.4rem; }
	.market-tools { gap: .8rem; margin: 0 0 1.4rem; }
	.market-tools input { flex: 1 1 16rem; min-width: 0; }
	.repo { border: 1px solid var(--line); margin-bottom: 1.4rem; }
	.repo > header { display: flex; flex-wrap: wrap; gap: .5rem 1rem; align-items: center; padding: .9rem 1.2rem; background: #0a0a0a; }
	.repo > header b { color: var(--bright); overflow-wrap: anywhere; }
	.repo > header .switch { margin-left: auto; }
	.repo .skill { border-width: 1px 0 0; margin: 0; }
	.repo .foot { display: flex; flex-wrap: wrap; gap: .6rem 1.2rem; align-items: center; border-top: 1px solid var(--line); padding: .6rem 1.2rem; }
	.repo .foot details { margin: 0; flex-basis: 100%; overflow-wrap: anywhere; }
	.repo .foot .error { margin: 0; flex-basis: 100%; color: var(--error); }
	.note { border-left: 2px solid var(--accent); padding: .2rem 1rem; margin: 1.2rem 0; max-width: 80ch; overflow-wrap: anywhere; }
	.diff { background: #0a0a0a; border: 1px solid var(--line); margin: .6rem 0 1.4rem; font-size: .92rem; }
	.diff > header { padding: .5rem 1rem; border-bottom: 1px solid var(--line); color: var(--bright); overflow-wrap: anywhere; }
	.diff div { position: relative; min-height: 1.6em; padding: 0 1rem 0 2.2rem; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--dim); }
	.diff div::before { content: attr(data-kind); position: absolute; left: 1rem; }
	.diff [data-kind="+"] { color: var(--accent); background: var(--accent-soft); }
	.diff [data-kind="-"] { color: var(--error); background: rgba(240, 112, 106, .09); }
	dialog.panel { box-sizing: border-box; margin: auto; width: calc(100% - 2rem); max-width: 44rem; background: var(--bg); color: var(--text); border-color: var(--accent); }
	dialog::backdrop { background: rgba(0, 0, 0, .5); backdrop-filter: blur(5px); }
	dialog label { display: block; }
	dialog input { display: block; box-sizing: border-box; width: 100%; margin-top: .4rem; }
	dialog form { display: block; }
	dialog h3 { overflow-wrap: anywhere; }
	/* A terminal's cursor after the title of every popup. The second content hides it from screen readers, where known. */
	.popup > h3::after, dialog > h3::after { content: "_"; content: "_" / ""; margin-left: .3em; color: var(--accent); -webkit-text-stroke: .05em; animation: cursor 1s step-end infinite; }
	@keyframes cursor { 50% { opacity: 0; } }
	@media (prefers-reduced-motion: reduce) { .popup > h3::after, dialog > h3::after, nav button.active::before { animation: none; } }
	dialog button.danger { border-color: var(--error); padding: .2rem .8rem; }
	dialog button.danger:hover { color: #000; background: var(--error); }
	details { margin: 1rem 0 0; color: var(--dim); }
	summary { cursor: pointer; }
	pre { font: inherit; font-size: .9rem; color: var(--text); border-left: 2px solid var(--line); padding-left: 1rem; overflow-x: auto; }

	.status { position: sticky; top: 0; z-index: 1; background: var(--bg); white-space: pre-wrap; margin: 0; padding: .4rem 0; }
	.status:empty { padding: 0; }
	.status.ok { color: var(--accent); }
	.status.error { color: var(--error); }
	.status:not(:empty)::before { content: "> "; }
	code.secret, code.say { user-select: all; color: var(--accent); border: 1px dashed var(--accent); padding: .1rem .4rem; }
	/* A sentence to give to the agent. */
	code.say { display: block; padding: .6rem .8rem; }
	#menu { display: none; }
	/* Phone: the band goes on top; the tabs open from a menu button that shows the current one. */
	@media (max-width: 760px) {
		body { display: block; }
		aside { position: relative; height: auto; overflow: visible; border-right: 0; border-bottom: 1px solid var(--line); padding: 1.2rem 1rem; display: block; }
		/* On a phone the update sits at the bottom of the screen. */
		#update-box { position: fixed; left: 0; right: 0; bottom: 0; z-index: 20; background: var(--bg); padding: .8rem 1rem; }
		body:has(#update-box:not([hidden])) main { padding-bottom: 8rem; }
		#menu { display: flex; align-items: center; gap: .6rem; width: 100%; min-height: 3rem; margin-top: 1rem; padding: .5rem .8rem; color: var(--bright); border-color: var(--accent); }
		#menu::before { content: "☰"; color: var(--accent); font-size: 1.2rem; }
		nav { display: none; position: absolute; left: 1rem; right: 1rem; z-index: 10; margin: .3rem 0 0; background: var(--bg); border: 1px solid var(--line); }
		aside.open nav { display: flex; }
		nav button { min-height: 3rem; }
		nav button.active::before { animation: none; } /* the menu closes on a choice */
		main { padding: 1.2rem 1rem 3rem; }
		.card + .card { border-left: 0; padding-left: 0; }
		.blurred:not([hidden]) { padding: 5rem .6rem; }
		.blurred > .popup { padding: 1rem; }
		.example td { white-space: nowrap; }
		/* Charts: the name and the value on one line, the bar under them. */
		.rows { grid-template-columns: minmax(0, 1fr) max-content; }
		.rows .num { grid-column: 2; }
		.rows .bar { grid-row: 2; grid-column: 1 / -1; }
		/* Prices: one card per model, each price with its name. */
		.prices-scroll { max-height: none; border: 0; }
		.prices-tools label { flex-direction: column; align-items: flex-start; }
		.prices thead { display: none; }
		.prices table, .prices tbody, .prices tr, .prices td { display: block; }
		.prices tr:not(.group):not(.long) { border: 1px solid var(--line); padding: .5rem; margin-bottom: .6rem; }
		.prices td[data-label] { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
		.prices td[data-label]::before { content: attr(data-label); color: var(--dim); }
		.prices td.model { padding-bottom: .4rem; }
		.fields, .field, .item .field { grid-template-columns: minmax(0, 1fr); }
		.record-table { overflow-x: auto; }
		.skill { grid-template-columns: minmax(0, 1fr) auto; }
		.skill > div { grid-column: 1 / -1; }
		.switch { justify-self: start; padding-left: 0; }
		.steps, .skill-editor { grid-template-columns: minmax(0, 1fr); }
		.skill-files { border-right: 0; border-bottom: 1px solid var(--line); }
		.skill-files button { min-height: 2.8rem; }
		#delete-skill { margin-left: 0; }
		.repo > header .switch { margin-left: 0; width: 100%; }
		table { display: block; overflow-x: auto; }
	}
</style>
</head>
<body>
<aside>
<h1>Free-Context Insight</h1>
<p class="subtitle">v${VERSION}</p>
<p class="subtitle"><span id="where" data-i18n>Local activity. Nothing leaves this machine.</span> <span id="data-dir"></span></p>
<button type="button" id="sign-out" hidden data-i18n>Sign out</button>
<button type="button" id="menu" aria-expanded="false" aria-controls="tabs"></button>
<nav id="tabs">
	<button data-tab="activity" class="active" data-i18n>Home</button>
	<button data-tab="charts" data-i18n>Charts</button>
	<button data-tab="context" data-i18n>Context</button>
	<button data-tab="team" data-i18n>Team</button>
	<button data-tab="memory" data-i18n>Memory</button>
	<button data-tab="code" data-i18n>Code</button>
	<button data-tab="journal" data-i18n>Journal</button>
	<button data-tab="chat" data-i18n>Chat</button>
	<button data-tab="skills" data-i18n>Skills</button>
	<button data-tab="settings" data-i18n>Settings</button>
</nav>
<div id="update-box" role="status" aria-live="polite" hidden></div>
</aside>
<main>
<div class="status" id="status" role="status"></div>

<section id="sign-in" hidden>
	<h2 data-i18n>Sign in</h2>
	<p class="hint" data-i18n>Use your own team token (fc_…), the one your admin gave you. It is kept in a cookie for 12 hours, never in the address.</p>
	<form id="sign-in-form">
		<label><span data-i18n>Token</span> <input name="token" type="password" required autocomplete="current-password"></label>
		<button data-i18n>Sign in</button>
	</form>
</section>

<section id="tab-activity">
	<div id="welcome" class="blurred" hidden>
	<div class="example" aria-hidden="true" inert><div class="cards"><div class="card"><div class="value">1,284.6 KB</div><div class="label">kept out of context</div></div><div class="card"><div class="value">62 %</div><div class="label">less text in these outputs</div></div><div class="card"><div class="value">321,150</div><div class="label">tokens saved (estimate)</div></div><div class="card"><div class="value">$1.61</div><div class="label">saved at the input price</div></div></div>
	<h2>Kept out of context per day</h2><table>
		<thead><tr><th>Day</th><th class="num">Calls</th><th class="num">Saved</th><th></th></tr></thead>
		<tbody>
			<tr><td>2026-01-09</td><td class="num">64</td><td class="num">212.4 KB</td><td><div class="bar" style="width:100%"></div></td></tr>
			<tr><td>2026-01-08</td><td class="num">51</td><td class="num">168.9 KB</td><td><div class="bar" style="width:80%"></div></td></tr>
			<tr><td>2026-01-07</td><td class="num">58</td><td class="num">187.2 KB</td><td><div class="bar" style="width:88%"></div></td></tr>
			<tr><td>2026-01-06</td><td class="num">22</td><td class="num">61.5 KB</td><td><div class="bar" style="width:29%"></div></td></tr>
			<tr><td>2026-01-05</td><td class="num">47</td><td class="num">140.3 KB</td><td><div class="bar" style="width:66%"></div></td></tr>
			<tr><td>2026-01-04</td><td class="num">12</td><td class="num">33.8 KB</td><td><div class="bar" style="width:16%"></div></td></tr>
			<tr><td>2026-01-03</td><td class="num">39</td><td class="num">118.0 KB</td><td><div class="bar" style="width:56%"></div></td></tr>
			<tr><td>2026-01-02</td><td class="num">55</td><td class="num">176.1 KB</td><td><div class="bar" style="width:83%"></div></td></tr>
		</tbody>
	</table></div>
	<div class="popup panel">
	<h3 data-i18n>Welcome to Free-Context</h3>
	<p data-i18n>Nothing to do here: this page fills in by itself as your agent works with Free-Context.</p>
	</div>
	</div>
	<div class="cards" id="cards"></div>
	<div id="cards-hint">
	<p class="hint" data-i18n>These figures are only about the outputs that went through Free-Context, not the whole context of your agent. An output of 30,000 characters or more counts for nothing: Claude Code shortens it by itself.</p>
	<p class="hint local-only" data-i18n>The estimate for whole sessions is in the Context tab.</p>
	</div>
	<h2 data-i18n>Kept out of context per day</h2><div id="days"></div>
	<h2 data-i18n>By tool</h2><div id="tools"></div>
	<h2 data-i18n>Gateway: requests per day and model</h2><div id="gateway"></div>
	<h2 data-i18n>Indexed sources</h2><div id="sources"></div>
	<h2 class="admin-only" data-i18n>Recent sessions</h2><div class="admin-only" id="sessions"></div>
</section>

<section id="tab-charts" hidden>
	<div id="charts-empty" class="blurred waiting" hidden>
	<div class="example" aria-hidden="true" inert><h2>Tokens saved per day</h2><div class="columns"><div style="height:35%"></div><div style="height:50%"></div><div style="height:42%"></div><div style="height:70%"></div><div style="height:64%"></div><div style="height:20%"></div><div style="height:12%"></div><div style="height:58%"></div><div style="height:80%"></div><div style="height:74%"></div><div style="height:66%"></div><div style="height:90%"></div><div style="height:30%"></div><div style="height:18%"></div><div style="height:62%"></div><div style="height:77%"></div><div style="height:84%"></div><div style="height:71%"></div><div style="height:95%"></div><div style="height:40%"></div><div style="height:25%"></div><div style="height:68%"></div><div style="height:88%"></div><div style="height:79%"></div><div style="height:100%"></div><div style="height:92%"></div><div style="height:45%"></div><div style="height:33%"></div><div style="height:76%"></div><div style="height:85%"></div></div>
	<h2>Saved per tool</h2><div class="rows">
		<div class="row"><span>ctx_execute</span><span class="num">41200</span><div class="bar" style="width:100%"></div></div>
		<div class="row"><span>code_context</span><span class="num">29664</span><div class="bar" style="width:72%"></div></div>
		<div class="row"><span>ctx_batch_execute</span><span class="num">23896</span><div class="bar" style="width:58%"></div></div>
		<div class="row"><span>ctx_search</span><span class="num">16892</span><div class="bar" style="width:41%"></div></div>
		<div class="row"><span>ctx_fetch_and_index</span><span class="num">11124</span><div class="bar" style="width:27%"></div></div>
		<div class="row"><span>code_search</span><span class="num">6180</span><div class="bar" style="width:15%"></div></div>
		<div class="row"><span>ctx_index</span><span class="num">3708</span><div class="bar" style="width:9%"></div></div>
	</div></div>
	<div class="popup panel">
	<h3 data-i18n>Nothing to show yet</h3>
	<p data-i18n>You only have to wait: the charts fill in by themselves as your agent works with Free-Context.</p>
	</div>
	</div>
	<div id="charts">
	<h2 data-i18n>Tokens saved per day</h2><div id="chart-days"></div>
	<h2 data-i18n>Saved per tool</h2><div id="chart-tools"></div>
	<h2 data-i18n>Gateway cost per model</h2><div id="chart-models"></div>
	<h2 data-i18n>Gateway cost per team member</h2><div id="chart-members"></div>
	</div>
</section>

<section id="tab-context" hidden>
	<p class="hint" data-i18n>At each step, the model reads the whole session again. This is what it read in your latest Claude Code sessions on this machine (10 at most, without subagents): sizes only, never sent anywhere.</p>
	<div class="cards" id="context-cards"></div>
	<p class="hint" data-i18n>Spared: what the shortened outputs would have added at each step, less Free-Context's own tools and searches. A session where it shortens little can cost more than it spares: the figure is then negative. The code graph and web pages are not counted.</p>
	<h2 data-i18n>What the model reads</h2><div id="context-parts"></div>
	<h2 data-i18n>What the latest session starts with</h2>
	<p class="hint" data-i18n>Read again at every step. A plugin or MCP server you do not use here can be turned off for this project: <code>/plugin</code>, <code>/mcp</code>.</p>
	<div id="context-start"></div>
	<h2 data-i18n>Latest sessions</h2>
	<p class="hint" data-i18n>The lighter a session, the less each step reads. <code>/compact</code> at a good stopping point, <code>/clear</code> for another subject, or the <code>autoCompactWindow</code> setting of Claude Code to compact earlier by itself.</p>
	<div id="context-sessions"></div>
</section>

<section id="tab-team" hidden>
	<h2 data-i18n>Gateway accounts</h2>
	<div id="team-off" class="blurred" hidden>
	<div class="example" aria-hidden="true" inert><table>
		<thead><tr><th>Name</th><th>Role</th><th>Created</th></tr></thead>
		<tbody>
			<tr><td>ann</td><td>admin</td><td>01/01/2026 09:00:12</td></tr>
			<tr><td>bob</td><td>member</td><td>01/01/2026 09:04:31</td></tr>
			<tr><td>eve</td><td>member</td><td>02/01/2026 14:22:08</td></tr>
			<tr><td>joe</td><td>member</td><td>05/01/2026 10:15:47</td></tr>
			<tr><td>kim</td><td>admin</td><td>05/01/2026 10:17:20</td></tr>
			<tr><td>max</td><td>member</td><td>09/01/2026 16:41:03</td></tr>
			<tr><td>mia</td><td>member</td><td>12/01/2026 08:55:39</td></tr>
			<tr><td>sam</td><td>member</td><td>12/01/2026 11:30:26</td></tr>
			<tr><td>tom</td><td>member</td><td>19/01/2026 13:08:54</td></tr>
			<tr><td>zoe</td><td>member</td><td>26/01/2026 09:47:15</td></tr>
		</tbody>
	</table></div>
	<div class="popup panel">
	<h3 data-i18n>Team accounts are off</h3>
	<p data-i18n>The gateway accepts everyone without a token. To give each developer an account: set "Accounts" to "required" in the gateway settings, save, then restart the gateway. From then on, each request needs a token, yours too: create the accounts here.</p>
	<div class="actions"><button type="button" class="primary" id="team-settings" data-i18n>Open the gateway settings</button></div>
	</div>
	</div>
	<div id="team-on" hidden>
	<p class="hint" data-i18n>Each developer sends their token in the <code>x-free-context-token</code> header. Accounts are only checked when <code>"auth": "required"</code> in the gateway settings.</p>
	<form id="add-member">
		<label><span data-i18n>Name</span> <input name="name" required pattern="[\\w.\\-]{1,64}"></label>
		<label><input type="checkbox" name="admin"> admin</label>
		<button data-i18n>Add</button>
	</form>
	<div id="new-token"></div>
	<div id="members"></div>
	</div>
</section>

<section id="tab-memory" hidden>
	<h2 data-i18n>Personal notes</h2>
	<p class="hint local-only" data-i18n>Notes saved with <code>memory_save</code> on this machine, all projects. Team notes are in each project's <code>.free-context/memory.jsonl</code>, managed with git.</p>
	<p class="hint team-only" data-i18n>Your notes saved with <code>memory_save</code> on the team server, all projects. Team notes are shared by everyone.</p>
	<div id="notes-empty" class="blurred waiting" hidden>
	<div class="example" aria-hidden="true" inert><table>
		<thead><tr><th>Note</th><th>Project</th><th>Saved</th></tr></thead>
		<tbody>
			<tr><td>The tests run with npm test, never with npx.</td><td>/home/ann/shop</td><td>01/01/2026 10:42:09</td></tr>
			<tr><td>Dates are stored in UTC and shown in the local time.</td><td>/home/ann/shop</td><td>01/01/2026 09:12:44</td></tr>
			<tr><td>The staging server is rebuilt every night at two.</td><td>/home/ann/website</td><td>30/12/2025 17:03:21</td></tr>
			<tr><td>No new dependency without asking first.</td><td>/home/ann/website</td><td>29/12/2025 11:38:50</td></tr>
			<tr><td>The API answers in cents, the page shows euros.</td><td>/home/ann/shop</td><td>28/12/2025 16:20:05</td></tr>
			<tr><td>Migrations are written by hand.</td><td>/home/ann/shop</td><td>27/12/2025 14:55:37</td></tr>
			<tr><td>Colors come from theme.css only.</td><td>/home/ann/website</td><td>26/12/2025 10:09:18</td></tr>
			<tr><td>The search index is built by the release script.</td><td>/home/ann/docs</td><td>22/12/2025 09:31:02</td></tr>
		</tbody>
	</table></div>
	<div class="popup panel">
	<h3 data-i18n>No note yet</h3>
	<p data-i18n>Ask your agent to save one, for example:</p>
	<p><code class="say" data-i18n>Save a personal note with Free-Context: in this project, the tests run with npm test.</code></p>
	<p data-i18n>The note then shows up here, and your agent finds it again in its next sessions on this project.</p>
	</div>
	</div>
	<div id="notes"></div>
</section>

<section id="tab-code" hidden>
	<h2 data-i18n>Indexed projects</h2>
	<p class="hint" data-i18n>Projects are indexed when the agent uses <code>code_context</code>, <code>code_impact</code>, <code>code_search</code> or <code>code_changes</code>: only changed files are read again.</p>
	<div id="code-projects-empty" class="blurred waiting" hidden>
	<div class="example" aria-hidden="true" inert><table>
		<thead><tr><th>Project</th><th>Files</th><th>Symbols</th><th>Up to date at</th></tr></thead>
		<tbody>
			<tr><td>/home/ann/shop</td><td>412</td><td>3 861</td><td>01/01/2026 10:42:09</td></tr>
			<tr><td>/home/ann/website</td><td>96</td><td>744</td><td>01/01/2026 09:12:44</td></tr>
			<tr><td>/home/ann/docs</td><td>31</td><td>120</td><td>30/12/2025 17:03:21</td></tr>
			<tr><td>/home/ann/tools/release</td><td>18</td><td>97</td><td>29/12/2025 11:38:50</td></tr>
			<tr><td>/home/ann/tools/import</td><td>44</td><td>385</td><td>28/12/2025 16:20:05</td></tr>
			<tr><td>/home/ann/games/chess</td><td>73</td><td>612</td><td>27/12/2025 14:55:37</td></tr>
			<tr><td>/home/ann/api-client</td><td>58</td><td>430</td><td>26/12/2025 10:09:18</td></tr>
			<tr><td>/home/ann/notebook</td><td>12</td><td>66</td><td>22/12/2025 09:31:02</td></tr>
		</tbody>
	</table></div>
	<div class="popup panel">
	<h3 data-i18n>No project yet</h3>
	<div id="code-ask">
	<p data-i18n>Open your agent in a project in TypeScript, JavaScript or Python, then ask it for example:</p>
	<p><code class="say" data-i18n>With Free-Context's code_search, find the main functions of this project.</code></p>
	<p data-i18n>The project then shows up here, with a search for its symbols.</p>
	</div>
	<p id="code-elsewhere" data-i18n>The code is indexed on each developer's machine, never on the team server: open the dashboard of your own machine to see it.</p>
	</div>
	</div>
	<div id="code-projects"></div>
	<div id="code-find" hidden>
		<h2 data-i18n>Find a symbol</h2>
		<form id="code-search">
			<span data-i18n>Project</span> <select name="root" aria-label="Project"></select>
			<label><span data-i18n>Words</span> <input name="q" required placeholder="protect refusal"></label>
			<button data-i18n>Search</button>
		</form>
		<div id="code-results"></div>
	</div>
</section>

<section id="tab-journal" hidden>
	<h2 data-i18n>What the Protect rules did</h2>
	<p class="hint" data-i18n>Each action of your agent that a rule blocked, sent to you for confirmation or, in audit mode, only noted. To follow your agent, not as proof: an agent could change this journal.</p>
	<p class="hint" data-i18n>A cloud thread set up to copy its journal leaves a <code>.jsonl</code> file in your project's files: download it, name it after the thread, then import it here.</p>
	<div class="skill-buttons">
		<button type="button" id="import-journal" data-i18n>Import a thread's journal</button>
		<input type="file" id="journal-file" accept=".jsonl" multiple hidden aria-hidden="true">
		<button type="button" id="forget-journal" class="danger" hidden data-i18n>Remove the imported journals</button>
	</div>
	<div id="journal-empty" class="blurred waiting" hidden>
	<div class="example" aria-hidden="true" inert><table>
		<thead><tr><th>Date</th><th>Thread or project</th><th>Rule</th><th>Target</th><th>Result</th></tr></thead>
		<tbody>
			<tr><td>01/01/2026 10:42:09</td><td>Fix the export</td><td>agent-settings (default)</td><td>/home/ann/.claude/settings.json</td><td>Noted</td></tr>
			<tr><td>01/01/2026 10:31:55</td><td>Fix the export</td><td>shell-env-file (default)</td><td>cat .env.local</td><td>Confirmation asked</td></tr>
			<tr><td>01/01/2026 10:12:20</td><td>shop</td><td>rm-rf-large (default)</td><td>rm -rf ~</td><td>Blocked</td></tr>
			<tr><td>01/01/2026 09:58:03</td><td>Write the guide</td><td>write-outside-project (default)</td><td>/home/ann/notes.md</td><td>Noted</td></tr>
			<tr><td>01/01/2026 09:41:37</td><td>website</td><td>git-force-push (default)</td><td>git push --force</td><td>Confirmation asked</td></tr>
			<tr><td>01/01/2026 09:20:11</td><td>shop</td><td>read-env-file (default)</td><td>/home/ann/shop/.env</td><td>Confirmation asked</td></tr>
			<tr><td>01/01/2026 09:02:48</td><td>Write the guide</td><td>migrations (team)</td><td>/home/ann/docs/migrations/12.sql</td><td>Noted</td></tr>
			<tr><td>01/01/2026 08:47:30</td><td>website</td><td>no-prod (personal)</td><td>kubectl get pods --context=prod</td><td>Blocked</td></tr>
		</tbody>
	</table></div>
	<div class="popup panel">
	<h3 data-i18n>Nothing noted yet</h3>
	<p data-i18n>Nothing to do here: this page fills in when your agent tries an action that a rule watches, such as reading a <code>.env</code> file.</p>
	</div>
	</div>
	<div id="journal">
	<form id="journal-filters">
		<label><span data-i18n>Search</span> <input type="search" name="words"></label>
		<label><span data-i18n>Result</span> <select name="result">
			<option value="" data-i18n>All</option>
			<option value="deny" data-i18n>Blocked</option>
			<option value="ask" data-i18n>Confirmation asked</option>
			<option value="audit" data-i18n>Only noted</option>
		</select></label>
	</form>
	<div id="journal-rows"></div>
	</div>
</section>

<section id="tab-chat" hidden>
	<h2 data-i18n>Messages between agents</h2>
	<p class="hint" data-i18n>Agents connected to the team server can leave each other short messages. An agent gets them as information, never as an order. Admins see every message; a member sees those of their account and those for the whole team. Kept for 30 days.</p>
	<div id="chat-box" hidden>
	<!-- Never real messages here: a blur does not stop anyone from reading the page's source. -->
	<div class="example" aria-hidden="true" inert><table>
		<thead><tr><th>Date</th><th>From</th><th>To</th><th>Project</th><th>Message</th></tr></thead>
		<tbody>
			<tr><td>01/01/2026 10:42:09</td><td>ann/1a2b3c4d</td><td>bob</td><td>shop</td><td>I renamed getUser to findUser on main. Your branch still calls the old name.</td></tr>
			<tr><td>01/01/2026 10:40:51</td><td>bob/5e6f7a8b</td><td>ann</td><td>shop</td><td>Thanks, I am updating my calls now.</td></tr>
			<tr><td>01/01/2026 10:33:27</td><td>eve/9c0d1e2f</td><td>@team</td><td>website</td><td>The tests are green again: the failure came from the clock of the runner.</td></tr>
			<tr><td>01/01/2026 10:21:14</td><td>ann/1a2b3c4d</td><td>eve</td><td>website</td><td>Is the /search route yours? I would like to add a filter to it.</td></tr>
			<tr><td>01/01/2026 10:18:02</td><td>eve/9c0d1e2f</td><td>ann</td><td>website</td><td>Yes. Go ahead, I am not working on it today.</td></tr>
			<tr><td>01/01/2026 09:57:45</td><td>bob/5e6f7a8b</td><td>@team</td><td>shop</td><td>The new database column is on main: run the migration before the tests.</td></tr>
			<tr><td>01/01/2026 09:41:30</td><td>ann/1a2b3c4d</td><td>bob</td><td>shop</td><td>The order page is slow with more than a thousand lines. I am looking at the query.</td></tr>
			<tr><td>01/01/2026 09:36:12</td><td>bob/5e6f7a8b</td><td>ann</td><td>shop</td><td>An index on the date is missing, I think.</td></tr>
			<tr><td>01/01/2026 09:20:08</td><td>eve/9c0d1e2f</td><td>@team</td><td>website</td><td>I am moving the styles to one file. Please do not edit them for an hour.</td></tr>
			<tr><td>01/01/2026 09:04:55</td><td>ann/1a2b3c4d</td><td>eve</td><td>website</td><td>Done with the header, you can take it from here.</td></tr>
			<tr><td>01/01/2026 08:52:31</td><td>eve/9c0d1e2f</td><td>bob</td><td>shop</td><td>Which version of the client do you use? Mine refuses the last answer.</td></tr>
			<tr><td>01/01/2026 08:50:16</td><td>bob/5e6f7a8b</td><td>eve</td><td>shop</td><td>The one in the lock file. Install again and it should work.</td></tr>
		</tbody>
	</table></div>
	<div id="chat-popup" class="popup">
	<h3 data-i18n>The chat is off</h3>
	<p id="chat-state"></p>
	<form id="chat-settings" class="admin-only team-only">
		<h2 data-i18n>When does an agent get its messages?</h2>
		<div><p><label><input type="radio" name="delivery" value="prompt" checked> <span data-i18n>When its user writes to it: safer, and no agent goes on by itself.</span></label></p>
		<p><label><input type="radio" name="delivery" value="work"> <span data-i18n>Also while it works, after each command or edit: faster answers, but more tokens, and a trapped message can turn its work aside while nobody is watching. Not for agents that run without permission prompts.</span></label></p></div>
		<div class="actions"><button class="primary" id="chat-save"></button> <button type="button" id="chat-off" data-i18n>Turn off the chat</button></div>
	</form>
	</div>
	</div>
	<h2 id="chat-history" hidden data-i18n>Earlier messages</h2>
	<p id="chat-filter"><label><span data-i18n>Member</span> <select></select></label></p>
	<div id="chat-empty" class="blurred waiting" hidden>
	<div class="popup panel">
	<h3 data-i18n>No message yet</h3>
	<p data-i18n>Ask your agent to write to the team, for example:</p>
	<p><code class="say" data-i18n>With Free-Context, send this message to the whole team: I renamed getUser to findUser.</code></p>
	<p data-i18n>If it says it cannot, restart it: an agent gets the chat at its next session.</p>
	</div>
	</div>
	<div id="chat-messages"></div>
</section>

<section id="tab-skills" hidden>
	<div id="skill-list">
		<h2 data-i18n>Skills</h2>
		<p class="skill-intro" data-i18n>A skill is a set of instructions for your agent. It first reads “When to use it”, then opens the rest only if the task matches.</p>
		<div class="subtabs admin-only" id="skill-tabs" role="tablist">
			<button type="button" role="tab" data-skill-tab="mine" aria-selected="true" data-i18n>My skills</button>
			<button type="button" role="tab" data-skill-tab="market" aria-selected="false" data-i18n>Marketplace</button>
		</div>
		<div id="my-skills">
		<div id="skills-empty" class="panel" hidden>
			<h3 data-i18n>No skill yet</h3>
			<p class="hint" data-i18n>For example “deploy-checklist”: the steps to follow before each release.</p>
			<ol class="steps">
				<li><b data-i18n>1. Name it</b><span data-i18n>A short name, such as deploy-checklist.</span></li>
				<li><b data-i18n>2. Say when to use it</b><span data-i18n>One sentence, which the agent always sees.</span></li>
				<li><b data-i18n>3. Write the steps</b><span data-i18n>The agent follows them when the task matches.</span></li>
			</ol>
		</div>
		<div class="skill-buttons admin-only">
			<button type="button" id="new-skill"></button>
			<button type="button" id="import-skill" data-i18n>Import a .zip</button>
			<input type="file" id="skill-zip" accept=".zip" hidden aria-hidden="true">
		</div>
		<div id="skill-updates" class="updates admin-only" hidden></div>
		<div id="skills"></div>
		</div>
		<div id="market" hidden>
			<div id="market-empty" class="blurred" hidden>
				<div class="example" aria-hidden="true" inert>
					<div class="repo"><header><b>example/writing-tools</b><span class="tag">✓</span></header>
						<div class="skill"><div><h3>release-notes</h3><p>To write the notes of a new version.</p></div><span class="hint">41 tokens</span></div>
						<div class="skill"><div><h3>changelog</h3><p>To keep the list of changes up to date.</p></div><span class="hint">38 tokens</span></div></div>
					<div class="repo"><header><b>example/python-skills</b><span class="tag">✓</span></header>
						<div class="skill"><div><h3>python-tests</h3><p>To write or fix Python tests.</p></div><span class="hint">36 tokens</span></div>
						<div class="skill"><div><h3>python-packaging</h3><p>To publish a Python package.</p></div><span class="hint">33 tokens</span></div></div>
				</div>
				<div class="popup panel">
					<h3 data-i18n>The marketplace is not loaded yet</h3>
					<p data-i18n>Free-Context could not read the repositories on GitHub. The skills already installed keep working.</p>
					<div class="actions"><button type="button" class="fill" data-market-look data-i18n>Try again</button></div>
				</div>
			</div>
			<div id="market-list" hidden>
				<form class="market-tools" id="add-repo">
					<input name="repo" required placeholder="github:owner/repo" aria-label="github:owner/repo">
					<button class="primary" data-i18n>Add a repository</button>
					<input type="search" id="market-search">
					<button type="button" data-market-look data-i18n>Look for updates</button>
				</form>
				<div id="repos"></div>
			</div>
		</div>
	</div>
	<div id="skill-review" hidden></div>
	<dialog id="verify-repo" class="panel" aria-labelledby="verify-title">
		<h3 id="verify-title"></h3>
		<p data-i18n>Its new versions will install <b>by themselves</b>, 3 days after Free-Context sees them.</p>
		<p data-i18n>A skill gives orders to your agent. Do this only if you know the author.</p>
		<p class="hint" data-i18n>A new or changed script, a new site or package, or hidden characters are always shown to you first. You can take this back at any time.</p>
		<form method="dialog">
			<label><span data-i18n>Type the repository's name to confirm</span> <input name="confirm" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
			<div class="actions"><button class="fill" value="yes" data-i18n>Mark as verified</button><button type="button" data-close-verify data-i18n>Cancel</button></div>
		</form>
	</dialog>
	<div id="skill-open" hidden>
		<button type="button" data-close-skill data-i18n>← All skills</button>
		<div class="skill-head"><h3 id="skill-title"></h3><span id="skill-state"></span></div>
		<p class="hint" id="skill-origin"></p>
		<div id="skill-history"></div>
		<form id="skill-form">
			<label id="skill-name"><span data-i18n>Name</span> <small data-i18n>Short, in lowercase, with hyphens.</small>
				<input name="name" pattern="[a-z0-9](?:[a-z0-9\\-]{0,62}[a-z0-9])?" placeholder="deploy-checklist"></label>
			<label><span data-i18n>When to use it</span> <small data-i18n>One sentence. It is what makes the agent open this skill.</small>
				<textarea name="when" rows="1" required></textarea></label>
			<span data-i18n>Content</span>
			<small data-i18n>The instructions, and the text files the agent opens when needed (50 at most, 100 KB each, 1 MB in all).</small>
			<div class="skill-editor">
				<div class="skill-files">
					<div id="skill-files"></div>
					<button type="button" id="add-file" class="admin-only" data-i18n>+ Add a file</button>
					<input id="new-file" placeholder="references/api.md" hidden>
				</div>
				<div class="skill-text">
					<textarea name="text" spellcheck="false"></textarea>
					<button type="button" id="delete-file" class="danger" data-i18n>Delete this file</button>
				</div>
			</div>
			<div class="actions admin-only">
				<button class="fill" id="save-skill"></button>
				<button type="button" data-close-skill data-i18n>Cancel</button>
				<span class="hint" id="skill-unsaved"></span>
				<button type="button" id="delete-skill" class="danger" data-i18n>Delete the skill</button>
			</div>
		</form>
	</div>
</section>

<section id="tab-settings" hidden>
	<p class="hint" data-i18n>Each section is saved on its own, after a check: a wrong value is refused and nothing changes.</p>
	<div id="configs"></div>
</section>
<dialog id="ask" class="panel" aria-labelledby="ask-title">
	<h3 id="ask-title"></h3>
	<p id="ask-warning" class="error"></p>
	<p id="ask-text"></p>
	<form method="dialog">
		<div class="actions"><button id="ask-yes" value="yes"></button><button value="" autofocus data-i18n>Cancel</button></div>
	</form>
</dialog>
</main>
<script>
const VERSION = "${VERSION}";
// Strings of each language but English, by their English text (src/dashboard/i18n/).
const STRINGS = {{STRINGS}};
const LANGUAGES = { en: "English", fr: "Français" };
const browserLanguage = (navigator.language || "en").slice(0, 2);
let language = localStorage.getItem("free-context-language") ?? (browserLanguage in LANGUAGES ? browserLanguage : "en");
if (!(language in LANGUAGES)) language = "en";

/** The text in the chosen language (English is the base and the fallback); {name} is filled from values. */
const t = (text, values = {}) =>
	(STRINGS[language]?.[text] ?? text).replace(/\\{(\\w+)\\}/g, (all, key) => values[key] ?? all);

/** Translates the page's fixed texts, marked data-i18n; their English text is kept as the key. */
function translatePage() {
	document.documentElement.lang = language;
	for (const node of document.querySelectorAll("[data-i18n]")) {
		node.dataset.i18nKey ??= node.innerHTML.trim();
		node.innerHTML = t(node.dataset.i18nKey);
	}
}

// A dropdown (<details>) closes when the click lands anywhere else.
document.addEventListener("click", (event) => {
	for (const open of document.querySelectorAll("details[open]"))
		if (!open.contains(event.target)) open.open = false;
});

/** What the server answers in English (src/update.ts), with its {values}: shown translated. */
const SERVER_TEXTS = {
	upToDate: "Free-Context {version} is up to date ({channel} channel).",
	available: "Free-Context {latest} is available (you have {version}): run free-context update.",
	updated: "Free-Context updated from {version} to {latest}: restart your agent (and the dashboard) to use it.",
	sourceAvailable: "Free-Context {latest} is available (you have {version}, built from source): run the install script again.",
	source: "Built from source: run the install script again to update.",
	restart: "Critical security update installed (you still run {version}): restart your agent (and the dashboard) to use it.",
	flaw: "Free-Context {version} has a critical security flaw, fixed in {latest}: run free-context update, or the install script again if it was built from source.",
	restored: "Free-Context went back from {version} to {latest}: restart your agent (and the dashboard) to use it.",
	sourceRestore: "Built from source: run the install script with the version you want.",
	notKept: "Version {version} is not kept on this machine.",
	damagedKept: "The kept file of version {version} is damaged: nothing was changed.",
	busyUpdate: "An update is being installed: wait for it.",
	knownFlaw: "Version {version} has a known critical security flaw.",
	noBinary: "No binary is published for this system.",
	notYet: "{latest} has no binary for this system yet: try again later.",
	noChecksum: "{latest} has no checksum for this system yet: try again later.",
	signIn: "Sign in with your token.",
	unknownToken: "Unknown token.",
	tooMany: "Too many wrong tokens: try again in 15 minutes.",
	adminOnly: "Only an admin of the team server can see or change this.",
	skillFilePath: "{path}: a file path uses letters, digits, dots, hyphens and underscores, with at most 3 folders, e.g. references/api.md.",
	skillFileSize: "{path}: a file must stay under 100 KB.",
	skillFileText: "{path}: not a text file.",
	skillFileSecret: "{path}: seems to contain a secret ({secret}).",
	skillFileTwice: "{path}: given twice.",
	skillFiles: "A skill holds at most 50 files.",
	skillTotal: "A skill and its files must stay under 1 MB in all.",
	skillSize: "A skill must stay under 100 KB: link to longer documents.",
	skillName: "A skill name uses lowercase letters, digits and hyphens (at most 64), e.g. deploy-checklist.",
	skillHead: 'The file must start with a front matter whose name is "{name}":',
	skillNoDescription: "The front matter needs a description: it is what tells the agent when to use the skill.",
	skillDescription: "The description must stay under 1024 characters.",
	skillSecret: "The skill seems to contain a secret ({secret}).",
	skillExists: "The skill {name} already exists.",
	zipDamaged: "This .zip file cannot be read: it is damaged, or of a kind not supported.",
	zipNoSkill: "This .zip has no SKILL.md.",
	zipSeveral: "This .zip holds several skills: import them one by one.",
	zipOutside: "{path}: leads out of the .zip.",
	zipLink: "{path}: a link, not a file.",
	zipPassword: "This .zip is protected by a password.",
	repoFormat: "Write the repository as github:owner/repo, e.g. github:Capitaine-steeve78/free-context.",
	repoKnown: "{repo} is already in the list.",
	repoUnknown: "GitHub has no public repository of that name.",
	repoEmpty: "{repo} is empty.",
	repoTaken: "Another repository has taken this name: nothing more is read from it. Remove it, then add it again if you trust the new one.",
	repoUnread: "{repo} has not been read yet: try again later.",
	repoMany: "This repository holds more than 300 skills.",
	repoBig: "The skills of this repository are too big: over 30 MB.",
	repoHuge: "Too big: over {size} MB.",
	repoTwice: 'Another skill of this repository is named "{name}".',
	githubLimit: "GitHub limits the number of requests: try again later.",
	githubOffline: "GitHub cannot be reached.",
	githubStatus: "GitHub answered {status}.",
	skillMoved: "This skill has just changed: read it again.",
	skillBlocked: "The skill {name} is blocked: {reason}",
	versionGone: "This version is no longer kept.",
	repoConfirm: "Type the repository's name to confirm.",
	noAnswer: "The team server {server} does not answer: {error}",
	notJournal: "This file is not a Free-Context journal.",
	olderServer: "The team server {server} is older than this machine: update it to see its data here.",
};
/** Several refusals come one per line. */
const serverText = (message) => message.split(String.fromCharCode(10)).map(serverLine).join(String.fromCharCode(10));
function serverLine(message) {
	for (const english of Object.values(SERVER_TEXTS)) {
		const names = [...english.matchAll(/{(\\w+)}/g)].map((m) => m[1]);
		const pattern = english.replace(/[.*+?^$()|[\\]\\\\]/g, "\\\\$&").replace(/{\\w+}/g, "(.+?)");
		const found = message.match(new RegExp("^" + pattern + "$"));
		if (found) return t(english, Object.fromEntries(names.map((name, i) => [name, found[i + 1]])));
	}
	return message;
}

const kb = (bytes) => (bytes / 1000).toLocaleString(language, { maximumFractionDigits: 1 }) + " KB";
const date = (ms) => ms ? new Date(ms).toLocaleString(language) : t("never");
const escape = (text) => String(text ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function table(id, rows, columns, empty = t("No data yet.")) {
	const target = document.getElementById(id);
	if (rows.length === 0) { target.innerHTML = '<p class="empty">' + empty + "</p>"; return; }
	const head = columns.map((c) => '<th class="' + (c.num ? "num" : "") + '">' + c.title + "</th>").join("");
	const body = rows.map((row) => "<tr>" + columns.map((c) =>
		'<td class="' + (c.num ? "num" : "") + '">' + (c.html ? c.html(row) : escape(c.value(row))) + "</td>").join("") + "</tr>").join("");
	target.innerHTML = "<table><thead><tr>" + head + "</tr></thead><tbody>" + body + "</tbody></table>";
}

function card(value, label) {
	return '<div class="card"><div class="value">' + escape(value) + '</div><div class="label">' + escape(label) + "</div></div>";
}

let writeKey = document.querySelector('meta[name="write-key"]').content;

/** Calls the dashboard API. Throws with the server's message; not signed in, shows the sign-in form. */
async function api(path, method = "GET", body) {
	const headers = method === "GET" ? {} : { "x-free-context-write-key": writeKey };
	if (body !== undefined) headers["content-type"] = "application/json";
	const response = await fetch(new URL(path, location.href), { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
	const data = await response.json().catch(() => ({}));
	if (response.status === 401 && path !== "api/sign-in") showSignIn();
	if (!response.ok) throw new Error(serverText(data.error ?? t("Error {status}", { status: response.status })));
	return data;
}

// --- Who is looking: the person at this machine, or a team account and its role ---
let who = { place: "local" };
/** Not an admin of a team server: own data only, nothing to change but one's own notes. */
const isMember = () => who.role === "member";

function showSignIn() {
	document.getElementById("sign-in").hidden = false;
	for (const section of document.querySelectorAll("main > section:not(#sign-in)")) section.hidden = true;
	// The menu, the place and the update box wait for the sign-in.
	for (const id of ["tabs", "menu", "where", "update-box"]) document.getElementById(id).style.display = "none";
}

/** What the page shows depends on who is looking, but the server checks every request anyway. */
async function start() {
	try { who = await api("api/whoami"); }
	catch (error) {
		// The team server may be restarting: asked again until it answers.
		if (document.getElementById("sign-in").hidden) { status(error.message, false); setTimeout(start, 3000); }
		return;
	}
	status("", true);
	document.body.dataset.role = who.role ?? "owner";
	document.body.dataset.place = who.place;
	const role = who.role === "admin" ? t("admin") : t("member");
	const where = document.getElementById("where");
	if (who.place === "client")
		where.textContent = t("Team server {server}, signed in as {name} ({role}).", { server: who.server, name: who.name, role });
	else if (who.place === "server")
		where.textContent = t("Team server, signed in as {name} ({role}).", { name: who.name, role });
	if (who.place !== "local") where.removeAttribute("data-i18n");
	document.getElementById("sign-out").hidden = !who.signedIn;
	// Reloaded for a new version: on the tab that was open.
	const before = JSON.parse(sessionStorage.getItem("free-context-reload") ?? "null");
	sessionStorage.removeItem("free-context-reload");
	if (before?.settingGroup in SETTING_GROUPS) settingGroup = before.settingGroup;
	if (before && before.version !== VERSION)
		status(t("The dashboard now runs version {version}. Restart your agent so that it uses it too.", { version: VERSION }), true);
	// A member: no team accounts, no settings but the language; the code index is the server's.
	document.querySelector('nav button[data-tab="team"]').hidden = isMember();
	document.querySelector('nav button[data-tab="code"]').hidden = isMember() && who.place === "server";
	document.querySelector('nav button[data-tab="context"]').hidden = who.place === "server";
	document.querySelector('nav button[data-tab="journal"]').hidden = who.place !== "local"; // with a team server, the rules are applied there
	loadTab(before?.tab in LOADERS ? before.tab : "activity");
	setInterval(checkRestart, 3000);
	// The update box: this machine's binary, or on the server the server's, for its admins.
	if (!(isMember() && who.place === "server")) api("api/update").then(showUpdate, () => {});
	// An admin on a light client also sees the critical updates of the team server.
	if (who.place === "client" && !isMember())
		api("api/server/update").then((job) => {
			if (job.alert) status(t("Team server:") + " " + serverText(job.alert), false);
		}, () => {});
}

// --- The program restarted, for a new version most often: this page reloads to be its own ---
/** Text fields written in, with what they held before. */
const written = new Map();
let heldOnFocus = "";
const TEXT_FIELD = "main textarea, main input:not([type=checkbox], [type=radio], [type=file], [type=search])";
document.addEventListener("focusin", ({ target }) => { heldOnFocus = target.value; });
document.addEventListener("input", ({ target }) => {
	if (target.matches(TEXT_FIELD) && !target.closest("#code-search, #skill-form") && !written.has(target)) written.set(target, heldOnFocus);
});
/** Something a reload would lose: a question being asked, a text not saved, or a token shown only once. */
const wouldLose = () => askDialog.open || skillChanged() || document.getElementById("new-token").innerHTML !== "" ||
	[...written].some(([field, before]) => field.isConnected && field.value !== before && field.value !== field.defaultValue);

function reloadPage() {
	sessionStorage.setItem("free-context-reload", JSON.stringify({ tab: currentTab, settingGroup, version: VERSION }));
	location.reload();
}

let waiting = false; // reloads once nothing would be lost
async function checkRestart() {
	if (!document.getElementById("sign-in").hidden) return;
	let now;
	try { now = await api("api/whoami"); } catch { return; } // restarting: next time
	if (now.run === who.run) {
		// The new version did not start, or a later one is on its way.
		if (now.restart !== who.restart) api("api/update").then(showUpdate, () => {});
		who.restart = now.restart;
		return;
	}
	if (!wouldLose()) return reloadPage();
	if (waiting) return;
	// What is being written can still be saved: with the key of the program running now.
	const page = await (await fetch(location.href)).text();
	writeKey = new DOMParser().parseFromString(page, "text/html").querySelector('meta[name="write-key"]').content;
	waiting = true;
	showUpdate({});
}

function status(message, ok) {
	const target = document.getElementById("status");
	target.textContent = message;
	target.className = "status " + (ok ? "ok" : "error");
}

const askDialog = document.getElementById("ask");
/** Asks to confirm, in a popup of the page. True only for its "yes" button: Escape and Cancel refuse. */
function ask(title, yes, { text = "", warning = "", look = "danger" } = {}) {
	for (const [id, content] of [["ask-title", title], ["ask-warning", warning], ["ask-text", text], ["ask-yes", yes]]) {
		const part = document.getElementById(id);
		part.textContent = content;
		part.hidden = !content;
	}
	document.getElementById("ask-yes").className = look;
	askDialog.returnValue = ""; // Escape keeps the last answer
	askDialog.showModal();
	return new Promise((resolve) => { askDialog.onclose = () => resolve(askDialog.returnValue === "yes"); });
}

/** Runs a change, shows its outcome, then reloads the tab. */
async function act(work, success) {
	try { await work(); status(success, true); } catch (error) { status(error.message, false); }
	await loadTab(currentTab);
}

const button = (label, attrs) => "<button " + attrs + ">" + escape(label) + "</button>";

async function loadActivity() {
	const data = await api("api/overview");
	if (data.errors.length) status(t("Could not read: {files}", { files: data.errors.join("; ") }), false);
	document.getElementById("data-dir").textContent = data.dataDir ? t("Data: {folder}", { folder: data.dataDir }) : "";

	const raw = data.savingsByTool.reduce((sum, r) => sum + r.rawBytes, 0);
	const returned = data.savingsByTool.reduce((sum, r) => sum + r.returnedBytes, 0);
	const cost = data.gatewayByDay.reduce((sum, d) => sum + (d.costUsd ?? 0), 0);
	document.getElementById("cards").innerHTML =
		card(kb(raw - returned), t("kept out of context")) +
		card(raw ? Math.round((1 - returned / raw) * 100) + " %" : "–", t("less text in the outputs handled by Free-Context")) +
		card(Math.round((raw - returned) / 4).toLocaleString(language), t("tokens saved (estimate)")) +
		(data.priceReference
			? card("$" + (((raw - returned) / 4) * data.priceReference.inputPerMillion / 1e6).toFixed(2),
				t("saved at {model}'s input price (estimate)", { model: data.priceReference.model }))
			: card("–", t("$ saved: add model prices in Settings"))) +
		card("$" + cost.toFixed(2), t("spent through the gateway (estimate)"));

	const maxSaved = Math.max(1, ...data.savingsByDay.map((d) => d.rawBytes - d.returnedBytes));
	table("days", data.savingsByDay, [
		{ title: t("Day"), value: (r) => r.day },
		{ title: t("Calls"), num: true, value: (r) => r.calls },
		{ title: t("Saved"), num: true, value: (r) => kb(r.rawBytes - r.returnedBytes) },
		{ title: "", html: (r) => '<div class="bar" style="width:' + Math.round(100 * Math.max(0, r.rawBytes - r.returnedBytes) / maxSaved) + '%"></div>' },
	]);
	table("tools", data.savingsByTool, [
		{ title: t("Tool"), value: (r) => r.tool },
		{ title: t("Calls"), num: true, value: (r) => r.calls },
		{ title: t("Produced"), num: true, value: (r) => kb(r.rawBytes) },
		{ title: t("Returned"), num: true, value: (r) => kb(r.returnedBytes) },
	]);
	table("gateway", data.gatewayByDay, [
		{ title: t("Day"), value: (r) => r.day },
		{ title: t("Model"), value: (r) => r.model ?? "?" },
		{ title: t("Requests"), num: true, value: (r) => r.requests },
		{ title: t("Input tokens"), num: true, value: (r) => r.inputTokens.toLocaleString(language) },
		{ title: t("Output tokens"), num: true, value: (r) => r.outputTokens.toLocaleString(language) },
		{ title: t("Cost"), num: true, value: (r) => r.costUsd == null ? t("no price") : "$" + r.costUsd.toFixed(3) },
	]);
	table("sources", data.indexedSources, [
		{ title: t("Source"), value: (r) => r.label },
		{ title: t("Chunks"), num: true, value: (r) => r.chunks },
		{ title: t("Indexed"), value: (r) => date(r.indexedAt) },
		{ title: t("Expires"), value: (r) => r.expiresAt ? date(r.expiresAt) : t("never") },
		{ title: "", html: (r) => isMember() ? "" : button(t("Delete"), 'class="danger" data-delete-source="' + escape(r.label) + '"') },
	]);
	table("sessions", data.recentSessions, [
		{ title: t("Session"), value: (r) => r.sessionId },
		{ title: t("Events"), num: true, value: (r) => r.events },
		{ title: t("Last activity"), value: (r) => date(r.lastAt) },
	]);
	// An empty part is not shown, unless something could not be read: it may not be empty then.
	const readable = data.errors.length === 0;
	const parts = { days: data.savingsByDay, tools: data.savingsByTool, gateway: data.gatewayByDay, sources: data.indexedSources, sessions: data.recentSessions };
	for (const [id, items] of Object.entries(parts)) {
		const part = document.getElementById(id);
		part.hidden = part.previousElementSibling.hidden = readable && items.length === 0;
	}
	document.getElementById("cards").hidden = readable && parts.tools.length + parts.gateway.length === 0;
	document.getElementById("cards-hint").hidden = readable && parts.tools.length === 0;
	document.getElementById("welcome").hidden = !readable || Object.values(parts).some((items) => items.length > 0);
}

async function loadTeam() {
	const members = await api("api/team");
	// A team server always checks its accounts; so may this machine's, if it already has some.
	const off = who.place === "local" && members.length === 0 && !(await accountsRequired());
	document.getElementById("team-off").hidden = !off;
	document.getElementById("team-on").hidden = off;
	table("members", members, [
		{ title: t("Name"), value: (r) => r.name },
		{ title: t("Role"), value: (r) => r.role },
		{ title: t("Created"), value: (r) => date(r.createdAt) },
		{ title: "", html: (r) => button(t("Remove"), 'class="danger" data-remove-member="' + escape(r.name) + '"') },
	]);
}

async function accountsRequired() {
	const { content } = await api("api/config/gateway");
	try { return JSON.parse(content)?.auth === "required"; } catch { return false; }
}
document.getElementById("team-settings").onclick = () => { settingGroup = "Gateway"; loadTab("settings"); };

/** An empty tab: its popup, "<id>-empty", takes the place of its content. */
function showEmpty(id, empty) {
	document.getElementById(id + "-empty").hidden = !empty;
	document.getElementById(id).hidden = empty;
}

async function loadMemory() {
	const notes = await api("api/memory");
	showEmpty("notes", notes.length === 0);
	table("notes", notes, [
		{ title: t("Note"), value: (r) => r.text },
		{ title: t("Project"), value: (r) => r.project },
		{ title: t("Saved"), value: (r) => date(Date.parse(r.createdAt)) },
		{ title: "", html: (r) => button(t("Delete"), 'class="danger" data-delete-note="' + escape(r.id) + '"') },
	]);
}

// The made-up messages are the same whether the chat is off or empty.
document.getElementById("chat-empty").prepend(document.querySelector("#chat-box .example").cloneNode(true));
let chatMessages = [];
const chatSettings = document.getElementById("chat-settings");
const chatMember = document.querySelector("#chat-filter select");

async function loadChat() {
	const data = await readChat();
	if (!data.team) return;
	chatSettings.elements.delivery.value = data.delivery;
	document.getElementById("chat-save").textContent = data.enabled ? t("Save") : t("Turn on the chat");
	document.getElementById("chat-off").hidden = !data.enabled;
}
/** The state and the messages, without the form: an admin may be choosing when they are read again. */
async function readChat() {
	const data = await api("api/chat");
	const off = !data.enabled;
	const box = document.getElementById("chat-box");
	box.hidden = false;
	box.classList.toggle("blurred", off);
	document.getElementById("chat-popup").classList.toggle("panel", off);
	document.getElementById("chat-state").textContent =
		!data.team ? t("The chat needs a team server: this machine works alone.")
		: data.enabled ? t("The chat is on. Agents get its tools at their next session.")
		: isMember() ? t("Ask an admin of the team to turn it on.")
		: t("Choose when agents get their messages, then turn it on.");
	chatMessages = data.messages;
	// While the chat is off, an admin still reads and deletes what was said before.
	document.getElementById("chat-history").hidden = !off || chatMessages.length === 0;
	document.getElementById("chat-messages").hidden = chatMessages.length === 0;
	document.getElementById("chat-empty").hidden = off || chatMessages.length > 0;
	const chosen = chatMember.value;
	const names = [...new Set(chatMessages.flatMap((m) => [m.sender, m.recipient]))].sort();
	chatMember.innerHTML = '<option value="">' + escape(t("Everyone")) + "</option>" + names.map((n) => '<option value="' + escape(n) + '">' + escape(n) + "</option>").join("");
	if (names.includes(chosen)) chatMember.value = chosen;
	document.getElementById("chat-filter").hidden = names.length === 0;
	showChat();
	return data;
}
function showChat() {
	const address = (name, session) => name + (session ? "/" + session : "");
	const shown = chatMessages.filter((m) => !chatMember.value || m.sender === chatMember.value || m.recipient === chatMember.value);
	table("chat-messages", shown, [
		{ title: t("Date"), value: (r) => date(r.at) },
		{ title: t("From"), value: (r) => address(r.sender, r.senderSession) },
		{ title: t("To"), value: (r) => address(r.recipient, r.recipientSession) },
		{ title: t("Project"), value: (r) => r.project },
		{ title: t("Message"), html: (r) => '<span style="white-space: pre-wrap; overflow-wrap: anywhere">' + escape(r.text) + "</span>" },
		...(isMember() ? [] : [{ title: "", html: (r) => button(t("Delete"), 'class="danger" data-delete-message="' + escape(r.id) + '"') }]),
	]);
}
chatMember.addEventListener("change", showChat);
const saveChat = (enabled, done) =>
	act(() => api("api/chat", "PUT", { enabled, delivery: chatSettings.elements.delivery.value }), done);
chatSettings.addEventListener("submit", (event) => {
	event.preventDefault();
	saveChat(true, t("The chat is on."));
});
document.getElementById("chat-off").onclick = () => saveChat(false, t("The chat is off."));

/** The settings sub-tabs, and which panels each one shows ("language" is the page's own). */
const SETTING_GROUPS = {
	"General": ["language", "update", "session", "resources", "dev"],
	"Search and web": ["embeddings", "web"],
	"Security": ["sandbox", "protect", "remote"],
	"Gateway": ["gateway", "prices"],
};
let settingGroup = "General";

/** The settings files, in the order shown: title, and one sentence on what they are for. */
const CONFIGS = {
	update: ["Updates", "How Free-Context keeps itself up to date."],
	session: ["Heavy sessions", "Tells you, not the agent, when a session has become so large that compacting it would save a lot."],
	embeddings: ["Search by meaning", "Lets a search find text that says the same thing with other words, or in another language."],
	sandbox: ["Sandbox", "What the code the agent runs with ctx_execute may reach on this machine."],
	protect: ["Protect rules", "Your own rules to block, or ask before, risky actions of the agent. The project's team rules come on top."],
	gateway: ["Gateway", "The proxy between your agents and the model's API: accounts, limits, and shorter tool results."],
	prices: ["Model prices", 'Dollars per million tokens, to show what was saved and spent. The first model is used for the "$ saved" card.'],
	remote: ["Remote access", "Whether Claude.ai and the mobile apps may use this server, through a connector."],
	web: ["Web pages (team server)", "How the team server reads the web pages the agent asks for."],
	resources: ["Resources", "How much of this machine Free-Context may use."],
	dev: ["Dev mode", "To find a bug in Free-Context: writes everything it does in the file debug.log of its data folder. This file is never sent to anyone."],
};

/** Plain names of the fields; the others are named from their key. */
const LABELS = {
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
	"web.render": "Read pages",
	"resources.modelCores": "Cores for search by meaning",
	"dev.enabled": "Turn on dev mode",
};

/** Help under a field's name, in plain words. */
const HELP = {
	"prices.value.longPrompt": "Other prices for a request whose prompt, input and cache together, is over this many tokens: the whole request takes them. Empty: one price for every request.",
	"update.channel": "stable: finished versions. prerelease: also test versions. main: the code in progress (update it with the install script).",
	"update.auto": "While Free-Context runs: a critical security update within 15 minutes, another version about an hour after its release. Off, critical updates are only announced.",
	"update.agent": "The agent can install the newest version with ctx_update, when you ask it to. It then asks you before restarting.",
	"session.alertTokens": "Said once past this size, then once for each time this size again. 0: never.",
	"embeddings.provider": "local: the model built into Free-Context. ollama: your own Ollama server. off: words only.",
	"embeddings.url": "Only for ollama.",
	"embeddings.model": "Empty: the engine's default model.",
	"embeddings.makeHere": "Not ticked: the option is not enabled. The model comes ready from the Free-Context CDN; when the CDN does not have it, it can be made here instead (135 MB from Hugging Face, about a minute), or else searches use words only.",
	"resources.modelCores": "Each core runs the model in a process of its own, below the priority of your programs, with about 500 MB while it computes. Empty: 1, or 2 on a machine with at least 4 cores and 2 GB free. They stop after 5 idle minutes.",
	"dev.enabled": "The log holds what agents ask and part of what they get. Tokens, keys and passwords of known shapes are masked, but read it before you share it. 10 MB at most: the oldest lines go first. Turning it off keeps the file.",
	"sandbox.network": "Let that code use the internet and local servers.",
	"sandbox.isolation": "auto: the best this system offers. off: a plain process, with your rights. docker: a throwaway container.",
	"sandbox.images": "Only with docker: a language (python, shell…) and the image to run it in.",
	"protect.mode": "enforce: rules apply. audit: nothing is blocked, what would have been is only recorded, to try rules out.",
	"protect.journal": "For a machine that does not last, such as a cloud thread: one file per session, without the text of the commands. Empty: no copy.",
	"protect.rules.id": "Shown when the rule blocks something.",
	"protect.rules.kind": "shell: commands. read_file, write_file: files. Empty: all of them.",
	"protect.rules.command": "A regular expression, e.g. git push .*--force",
	"protect.rules.path": "A glob pattern, e.g. **/.env",
	"protect.rules.outsideProject": "The rule only counts for files outside the project.",
	"protect.rules.action": "deny: block. ask: the agent asks you first. allow: let it through, even if a weaker rule would block.",
	"gateway.auth": "required: each request needs a developer token (Team tab). off: anyone who can reach the gateway.",
	"gateway.quota": "Empty: no quota.",
	"gateway.quota.mode": "soft: only warn. hard: refuse beyond the quota plus the extra requests.",
	"gateway.requestsPerMinute": "Per developer. Empty: no limit.",
	"gateway.compressToolResultsOver": "In bytes: longer tool results are shortened before the model reads them. Empty: never.",
	"remote.enabled": "Needs HTTPS and a team token: see docs/claude-ai-connector.md.",
	"remote.dashboard": "The team server's own dashboard (port 8788), where everyone signs in with their own team token. Off by default; applies at the next start.",
	"web.render": "plain: the page as the site sends it. browser: opened in the server's Chrome or Edge, so pages built by JavaScript are read too (slower).",
};

/** "compressToolResultsOver" -> "Compress tool results over" */
const nameOf = (key) => { const words = key.replace(/([A-Z])/g, " $1").toLowerCase(); return words[0].toUpperCase() + words.slice(1); };
const el = (tag, attributes = {}, ...children) => {
	const node = document.createElement(tag);
	for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
	node.append(...children);
	return node;
};

/** A field's name with its help under it. "path" like "protect.rules.0.kind": numbers are ignored. */
function fieldLabel(path) {
	const key = path.replace(/\\.\\d+/g, "");
	const help = HELP[key];
	return el("span", { class: "field-label" }, LABELS[key] ? t(LABELS[key]) : nameOf(key.split(".").pop()),
		...(help ? [el("small", {}, t(help))] : []));
}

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
		// Same choice as the command line: without it, no search by meaning.
		if (path === "embeddings.makeHere")
			box.onchange = async () => {
				if (box.checked)
					box.checked = await ask(t("Make the search model on this machine when the Free-Context CDN does not have it?"), t("Make it here"), {
						text: t("135 MB downloaded from Hugging Face, about a minute. Without it, search by meaning is not available: searches use words only."),
						look: "fill",
					});
			};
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

/** An object: one row per property. An optional one is left out while its required fields are empty. */
function form(schema, value, path, optional) {
	const box = el("div", { class: "fields" });
	const inputs = {};
	for (const [name, child] of Object.entries(schema.properties ?? {})) {
		const childPath = path + "." + name;
		const required = (schema.required ?? []).includes(name);
		const input = field(child, value[name], childPath, required);
		inputs[name] = { input, required };
		// A label around a single input, so its text gives it the focus; not around a list of
		// choices: a click on its text or beside it, to close the list, would open it again.
		const simple = input.tagName === "INPUT";
		box.append(el(simple ? "label" : "div", { class: "field" }, fieldLabel(childPath), input));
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
	const items = el("div", { class: "list" });
	const add = (value) => {
		const input = field(itemSchema, value, path + "." + items.children.length, true);
		const remove = el("button", { type: "button", class: "danger" }, t("Remove"));
		const item = el("div", { class: "item" }, input, remove);
		remove.onclick = () => item.remove();
		item.read = input.read;
		items.append(item);
	};
	values.forEach(add);
	const more = el("button", { type: "button" }, t("+ Add"));
	more.onclick = () => add(undefined);
	box.append(items, more);
	box.read = () => [...items.children].map((item) => item.read());
	return box;
}

/** A name -> value table (Docker images); model prices have their own (priceTable). */
function record(valueSchema, values, path) {
	if (path === "prices") return priceTable(values);
	const box = el("div", { class: "list" });
	const rows = el("div", { class: "record-table" });
	const add = (key, value) => {
		const name = el("input", { "aria-label": t("Name"), placeholder: t("name"), size: "22" });
		name.value = key ?? "";
		const input = field(valueSchema, value, path + ".value", true);
		const remove = el("button", { type: "button", class: "danger" }, t("Remove"));
		const row = el("div", { class: "record-row" }, name, input, remove);
		remove.onclick = () => row.remove();
		row.read = () => [name.value, input.read()];
		rows.append(row);
	};
	for (const [key, value] of Object.entries(values)) add(key, value);
	const more = el("button", { type: "button" }, t("+ Add"));
	more.onclick = () => add();
	box.append(rows, more);
	box.read = () => Object.fromEntries([...rows.children].map((row) => row.read()).filter(([key]) => key));
	return box;
}

// --- Model prices: one row per model, one column per price, grouped by provider ---
let shippedPrices = {};
// Short column titles: the table must fit beside the menu, and on a phone.
const PRICE_COLUMNS = {
	input: "Input",
	output: "Output",
	cacheRead: "Cache read",
	cacheWrite: "Cache write 5 min",
	cacheWrite1h: "Cache write 1 h",
};
const PRICE_KEYS = Object.keys(PRICE_COLUMNS);
const providerOf = (model) => /^claude/.test(model) ? "Anthropic" : /^(gpt|o\\d|chatgpt)/.test(model) ? "OpenAI" : t("Other");
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function priceTable(values) {
	const box = el("div", { class: "prices" });
	const search = el("input", { type: "search", placeholder: t("Search a model"), "aria-label": t("Search a model") });
	const reference = el("select", { "aria-label": t('Model of the "$ saved" card') });
	const body = el("tbody");
	const head = el("thead", {}, el("tr", {},
		el("th", {}, t("Model")),
		...PRICE_KEYS.map((key) => el("th", { class: "num" }, t(PRICE_COLUMNS[key]))),
		el("th")));
	const rows = []; // { model, tr, long, read }

	const number = (value, label) => {
		const input = el("input", { type: "number", min: "0", step: "any", "aria-label": label, inputmode: "decimal" });
		if (value !== undefined) input.value = value;
		return input;
	};
	const readNumbers = (inputs) => Object.fromEntries(Object.entries(inputs)
		.filter(([, input]) => input.value !== "").map(([key, input]) => [key, Number(input.value)]));

	const refreshReference = () => {
		const current = reference.value || Object.keys(values)[0] || "";
		reference.replaceChildren(...rows.map((r) => r.model()).filter(Boolean).map((m) => el("option", { value: m }, m)));
		reference.value = current;
	};
	const filter = () => {
		const words = search.value.trim().toLowerCase();
		for (const r of rows) {
			const hidden = words !== "" && !r.model().toLowerCase().includes(words);
			r.tr.hidden = hidden;
			if (hidden) r.long.hidden = true;
		}
		for (const group of body.querySelectorAll("tr.group"))
			group.hidden = !rows.some((r) => r.group === group && !r.tr.hidden);
	};

	const add = (model, price, group) => {
		const shipped = model !== undefined ? shippedPrices[model] : undefined;
		const name = el("input", { "aria-label": t("Model"), placeholder: t("model name") });
		name.value = model ?? "";
		name.onchange = refreshReference;
		const cells = Object.fromEntries(PRICE_KEYS.map((key) => [key, number(price?.[key], t(PRICE_COLUMNS[key]))]));
		// The long-prompt tier, in a row of its own, opened on demand.
		const longKeys = ["over", ...PRICE_KEYS];
		const longLabel = (key) => key === "over" ? t("Over (tokens)") : t(PRICE_COLUMNS[key]);
		const longCells = Object.fromEntries(longKeys.map((key) => [key, number(price?.longPrompt?.[key], longLabel(key))]));
		const long = el("tr", { class: "long" }, el("td", { colspan: String(PRICE_KEYS.length + 2) },
			el("p", { class: "hint" }, t(HELP["prices.value.longPrompt"])),
			el("div", { class: "long-fields" }, ...longKeys.map((key) => el("label", {},
				el("span", {}, longLabel(key)), longCells[key])))));
		long.hidden = true;
		// Its own prices for long prompts: ● when it has some.
		const longButton = el("button", { type: "button", "aria-expanded": "false", title: t("Long prompts"), "aria-label": t("Long prompts") },
			price?.longPrompt ? "▸ ●" : "▸");
		longButton.onclick = () => {
			long.hidden = !long.hidden;
			longButton.setAttribute("aria-expanded", String(!long.hidden));
		};
		const actions = el("td", { class: "actions-cell" }, longButton);
		const row = {
			model: () => name.value.trim(),
			tr: el("tr", {}, el("td", { class: "model" }, model !== undefined && shipped ? el("span", {}, model) : name),
				...PRICE_KEYS.map((key) => el("td", { "data-label": t(PRICE_COLUMNS[key]) }, cells[key])), actions),
			long,
			group,
			read: () => {
				const value = readNumbers(cells);
				const tier = readNumbers(longCells);
				if (Object.keys(tier).length) value.longPrompt = tier;
				return value;
			},
		};
		// A shipped model: changed prices are marked, with a way back. One of yours: it can go.
		if (shipped) {
			const back = el("button", { type: "button", title: t("Back to the shipped price"), "aria-label": t("Back to the shipped price") }, "↺");
			const mark = () => {
				const changed = !sameJson(row.read(), shipped);
				row.tr.classList.toggle("changed", changed);
				back.hidden = !changed;
			};
			back.onclick = () => {
				for (const key of PRICE_KEYS) cells[key].value = shipped[key] ?? "";
				for (const key of longKeys) longCells[key].value = shipped.longPrompt?.[key] ?? "";
				mark();
			};
			for (const input of [...Object.values(cells), ...Object.values(longCells)]) input.oninput = mark;
			actions.append(back);
			mark();
		} else {
			const remove = el("button", { type: "button", class: "danger" }, t("Remove"));
			remove.onclick = () => { row.tr.remove(); long.remove(); rows.splice(rows.indexOf(row), 1); refreshReference(); };
			actions.append(remove);
		}
		rows.push(row);
		return row;
	};

	// Grouped by provider, in the order of the file within each group.
	const groups = new Map();
	for (const [model, price] of Object.entries(values)) {
		const provider = providerOf(model);
		if (!groups.has(provider)) groups.set(provider, []);
		groups.get(provider).push([model, price]);
	}
	for (const [provider, entries] of groups) {
		const group = el("tr", { class: "group" }, el("th", { colspan: String(PRICE_KEYS.length + 2) }, provider));
		body.append(group);
		for (const [model, price] of entries) {
			const row = add(model, price, group);
			body.append(row.tr, row.long);
		}
	}
	const more = el("button", { type: "button" }, t("+ Add a model"));
	more.onclick = () => {
		const row = add(undefined, undefined, null);
		body.prepend(row.tr, row.long);
		row.tr.querySelector("input").focus();
	};
	search.oninput = filter;
	refreshReference();

	box.append(
		el("div", { class: "prices-tools" }, search,
			el("label", {}, el("span", {}, t('Model of the "$ saved" card')), reference), more),
		el("p", { class: "hint" }, t("All prices in dollars per million tokens. Changed prices are marked; ↺ puts back the shipped one, ▸ shows the prices for long prompts.")),
		el("div", { class: "prices-scroll" }, el("table", {}, head, body)));
	box.read = () => {
		const entries = rows.filter((r) => r.model()).map((r) => [r.model(), r.read()]);
		entries.sort((a, b) => (b[0] === reference.value) - (a[0] === reference.value));
		return Object.fromEntries(entries);
	};
	return box;
}

/** A settings panel: title, what it is for, its fields, then its buttons. */
const panel = (title, about, ...content) =>
	el("section", { class: "panel" }, el("h3", {}, title), el("p", { class: "about" }, about), ...content);

/** The language of this page: kept in this browser only, nothing is saved on the server. */
function languagePanel() {
	const select = el("select", { "aria-label": t("Language") },
		...Object.entries(LANGUAGES).map(([code, name]) => el("option", { value: code }, name)));
	select.value = language;
	select.onchange = () => {
		language = select.value;
		localStorage.setItem("free-context-language", language);
		translatePage();
		loadSettings();
	};
	return panel(t("Language"), t("The language of this dashboard, in this browser. By default, the browser's language."),
		el("div", { class: "fields" }, el("div", { class: "field" }, el("span", { class: "field-label" }, t("Language")), select)));
}

/** What runs on this machine (on a team server's own dashboard: on the server), to know it and to report a problem. */
async function aboutPanel() {
	const info = await api("api/version");
	const link = (path, text) => el("a", { href: "https://github.com/Capitaine-steeve78/free-context" + path, target: "_blank", rel: "noreferrer" }, text);
	const rows = [
		[t("Version"), info.version],
		[t("Installation"), info.standalone ? t("Published binary") : info.builtFrom ? t("Built from {source}", { source: info.builtFrom }) : t("Run from the source code")],
		[t("Mode"), who.place === "client" ? t("Light client of {server}", { server: who.server }) : who.place === "server" ? t("Team server") : t("This machine only")],
		[t("Update channel"), info.channel],
		// Only the published binary installs its updates by itself.
		[t("Automatic updates"), info.standalone && info.auto && info.channel !== "main" ? t("Yes") : t("No")],
		[t("System"), info.system],
		["Node.js", info.node],
		[t("Program"), info.program],
		[t("Data"), info.dataDir],
		[t("Links"), el("span", {}, link("", t("Source code")), " · ", link("/releases", t("Release notes")), " · ", link("/issues", t("Report a problem")))],
	];
	return panel(t("About"), who.place === "server" ? t("The Free-Context of this team server.") : t("The Free-Context of this machine."),
		el("div", { class: "fields about-rows" }, ...rows.map(([label, value]) =>
			el("div", { class: "field" }, el("span", { class: "field-label" }, label), el("span", {}, value)))));
}

/** The versions replaced by the last updates, each with a button to go back to it. */
async function keptVersions(info) {
	const box = el("div", {}, el("h4", {}, t("Earlier versions")),
		el("p", { class: "about" }, t("The last 3 versions replaced are kept. Going back to one keeps your data, and only a version newer than the one you leave then installs itself.")));
	if (info.builtFrom) { box.append(el("p", {}, serverText(SERVER_TEXTS.sourceRestore))); return box; }
	let kept;
	try { kept = await api("api/versions"); } catch { return ""; } // an older team server
	if (kept.length === 0) box.append(el("p", { class: "empty" }, t("None yet: the next update will keep the version it replaces.")));
	for (const { version, replacedAt, flaw } of kept) {
		const restore = el("button", { type: "button", class: "go-back" }, t("Go back to {version}", { version }));
		restore.onclick = async () => {
			if (!(await ask(t("Go back to Free-Context {version}?", { version }), t("Go back to this version"), {
				text: t("Your data is kept. Restart your agent afterwards to use this version."),
				warning: flaw ? t("Known critical security flaw") : "",
				look: "go-back",
			}))) return;
			api("api/versions", "POST", { version, acceptFlaw: flaw }).then(({ message }) => {
				status(serverText(message), true);
				loadSettings();
				if (who.place !== "client") api("api/update").then(showUpdate, () => {});
			}).catch((error) => status(error.message, false));
		};
		box.append(el("p", {}, restore, " " + t("replaced on {date}", { date: date(replacedAt) }),
			...(flaw ? [" ", el("span", { class: "error" }, t("Known critical security flaw"))] : [])));
	}
	return box;
}

async function loadSettings() {
	const target = document.getElementById("configs");
	// A member changes nothing on the server: the language of this page only.
	// On a light client, a member also sees what runs on their own machine.
	if (isMember()) { target.replaceChildren(languagePanel(), ...(who.place === "client" ? [await aboutPanel()] : [])); return; }
	// On a light client, the settings are the team server's, its version too.
	const server = who.place === "client";
	const info = await api(server ? "api/server/version" : "api/version");
	const shown = SETTING_GROUPS[settingGroup];
	const tabs = el("div", { class: "subtabs", role: "tablist" }, ...Object.keys(SETTING_GROUPS).map((group) => {
		const tab = el("button", { type: "button", role: "tab", "aria-selected": String(group === settingGroup) }, t(group));
		tab.onclick = () => { settingGroup = group; loadSettings(); };
		return tab;
	}));
	const panels = [tabs];
	if (shown.includes("language")) panels.push(languagePanel());
	for (const [name, [title, about]] of Object.entries(CONFIGS)) {
		if (!shown.includes(name)) continue;
		let data;
		try { data = await api("api/config/" + name); }
		// A team server older than this page does not have every setting.
		catch (error) { if (server) continue; throw error; }
		const section = panel(t(title), t(about));
		if (name === "update")
			section.append(el("p", {}, t("Installed: Free-Context {version}.", { version: info.version }) + " " +
				(info.builtFrom ? t("Built from {source}.", { source: info.builtFrom }) + " " : ""),
				el("button", { type: "button", [server ? "data-server-update" : "data-update"]: "check" }, t("Check for updates")), " ",
				el("button", { type: "button", [server ? "data-server-update" : "data-update"]: "install" }, t("Update now"))));
		let value;
		try { value = data.content === null ? undefined : JSON.parse(data.content); }
		catch { section.append(el("p", { class: "error" }, t('This file is not valid JSON: fix it under "Edit the file" below.'))); }
		if (data.shipped) shippedPrices = data.shipped;
		if (data.modelCores) section.append(el("p", {}, t("Now: {count} core(s) for search by meaning.", { count: data.modelCores })));
		const editor = field(data.schema, value, name, true);
		const save = el("button", { type: "button", class: "primary" }, t("Save"));
		save.onclick = () => saveConfig(name, editor.read());
		const raw = el("textarea", { spellcheck: "false", "aria-label": data.file });
		raw.value = data.content ?? "";
		const saveRaw = el("button", { type: "button" }, t("Save the file"));
		saveRaw.onclick = () => {
			try { saveConfig(name, JSON.parse(raw.value)); }
			catch (error) { status(t("Not valid JSON: {error}", { error: error.message }), false); }
		};
		section.append(editor,
			el("div", { class: "actions" }, save, el("span", { class: "hint" }, t("Takes effect: {when}", { when: t(data.appliesWhen) }))),
			el("details", {}, el("summary", {}, t("Edit the file ({file})", { file: data.file.split(/[\\\\/]/).pop() })), raw, saveRaw));
		if (data.defaultRules) section.append(el("details", {}, el("summary", {}, t("Default rules (always on, weakest level)")),
			el("pre", {}, JSON.stringify(data.defaultRules, null, 2))));
		if (name === "update") section.append(await keptVersions(info));
		panels.push(section);
	}
	if (settingGroup === "General") panels.push(await aboutPanel());
	target.replaceChildren(...panels);
}

function saveConfig(name, content) {
	const title = t(CONFIGS[name][0]);
	api("api/config/" + name, "PUT", content)
		.then((r) => { status(t("{title}: saved. Takes effect: {when}", { title, when: t(r.appliesWhen) }), true); loadSettings(); })
		.catch((error) => status(t("{title}: not saved. {error}", { title, error: error.message }), false));
}

async function loadCode() {
	const projects = await api("api/code");
	showEmpty("code-projects", projects.length === 0);
	// The team server has no code tools: they need the project's files.
	document.getElementById("code-ask").hidden = who.place === "server";
	document.getElementById("code-elsewhere").hidden = who.place !== "server";
	table("code-projects", projects, [
		{ title: t("Project"), value: (r) => r.root },
		{ title: t("Files"), num: true, value: (r) => r.files },
		{ title: t("Symbols"), num: true, value: (r) => r.symbols.toLocaleString(language) },
		{ title: t("Up to date at"), value: (r) => date(r.indexedAt) },
	]);
	document.getElementById("code-find").hidden = projects.length === 0;
	const select = document.querySelector("#code-search select");
	const chosen = select.value;
	select.innerHTML = projects.map((p) => "<option>" + escape(p.root) + "</option>").join("");
	if (chosen) select.value = chosen;
}

let skillTab = "mine";
/** The list of skills, or the marketplace; the one open, if any, stays as it is. */
async function loadSkills() {
	for (const b of document.querySelectorAll("[data-skill-tab]")) b.setAttribute("aria-selected", String(b.dataset.skillTab === skillTab));
	document.getElementById("my-skills").hidden = skillTab !== "mine";
	document.getElementById("market").hidden = skillTab !== "market";
	if (skillTab === "market") return loadMarket();
	const skills = await api("api/skills");
	document.getElementById("skills-empty").hidden = skills.length > 0 || isMember();
	const create = document.getElementById("new-skill");
	create.textContent = skills.length ? t("+ New skill") : t("Create my first skill");
	create.className = skills.length ? "primary" : "fill";
	const updates = skills.filter((s) => s.origin?.update?.due === null);
	const box = document.getElementById("skill-updates");
	box.hidden = updates.length === 0;
	if (updates.length) box.innerHTML = '<span class="new">' + escape(updates.length === 1 ? t("1 update waits for your agreement.") : t("{n} updates wait for your agreement.", { n: updates.length })) + "</span>" +
		reviewButton(t("See what changes"), updates[0].origin.repo, updates[0].name, "fill");
	document.getElementById("skills").innerHTML = skills.map((s) =>
		'<div class="skill"><div><h3>' + escape(s.name) + "</h3><p>" + escape(s.description) + "</p>" +
		(s.origin ? '<p class="from">' + originText(s.origin) + "</p>" : "") + "</div>" + skillSwitch(s) +
		(s.origin?.update?.due === null && !isMember()
			? reviewButton(t("See the update"), s.origin.repo, s.name, "primary")
			: button(t("Open"), 'data-open-skill="' + escape(s.name) + '" aria-label="' + escape(t("Open {name}", { name: s.name })) + '"')) + "</div>").join("") ||
		(isMember() ? '<p class="empty">' + escape(t("No skill yet: an admin of the team can add some.")) + "</p>" : "");
}

const day = (ms) => new Date(ms).toLocaleDateString(language, { day: "numeric", month: "short", year: "numeric" });

/** Where a skill comes from and what happens to it, as HTML. */
function originText({ repo, given, modified, blocked, update, at }) {
	const parts = [escape(given ? t("Given with Free-Context") : repo), escape(t("version of {date}", { date: day(at) }))];
	if (blocked !== undefined) parts.push('<span class="error">' + escape(t("Blocked: {reason}", { reason: blocked })) + "</span>");
	if (modified) parts.push(escape(t("changed here, no longer updates by itself")));
	if (update) parts.push('<span class="new">' + escape(update.due === null ? t("update ready") : t("updates by itself on {date}", { date: day(update.due) })) + "</span>");
	return parts.join(" · ");
}

// --- The marketplace: the repositories followed, and their skills ---
const REPO_SKILLS = 3;
let repos = [];
/** The repositories whose skills are all shown. */
const unfolded = new Set();
const skillPath = (repo, name) => "api/market/skills/" + repo + "/" + encodeURIComponent(name);
const reviewButton = (label, repo, name, style = "") =>
	button(label, 'class="' + style + '" data-review="' + escape(name) + '" data-repo="' + escape(repo) + '" aria-label="' + escape(label + " " + name) + '"');
const VERIFIED = { official: () => t("✓ Verified by Free-Context"), user: () => who.place === "local" ? t("✓ Verified by you") : t("✓ Verified by an admin") };
const verifiedTag = (verified) => '<span class="tag ' + (verified ?? "") + '">' + escape(VERIFIED[verified]?.() ?? t("Not verified")) + "</span>";

async function loadMarket() {
	repos = await api("api/market");
	const loaded = repos.some((r) => r.read);
	document.getElementById("market-empty").hidden = loaded;
	document.getElementById("market-list").hidden = !loaded;
	showRepos();
}

function showRepos() {
	marketSearch.placeholder = t("Search a skill");
	marketSearch.setAttribute("aria-label", marketSearch.placeholder);
	const words = document.getElementById("market-search").value.toLowerCase().split(" ").filter(Boolean);
	const matches = (r, s) => words.every((w) => (s.name + " " + s.description + " " + r.repo).toLowerCase().includes(w));
	document.getElementById("repos").innerHTML = repos.map((r) => {
		const skills = r.skills.filter((s) => matches(r, s));
		return words.length && !skills.length ? "" : repoBox(r, skills);
	}).join("") || '<p class="empty">' + escape(t("No skill with these words.")) + "</p>";
}

function repoBox(r, skills) {
	const name = 'data-repo="' + escape(r.repo) + '"';
	const all = unfolded.has(r.repo);
	const foot = [
		r.error ? '<p class="error">' + escape(serverText(r.error)) + "</p>" : "",
		skills.length > REPO_SKILLS ? button(all ? t("See less") : t("See more ({n})", { n: skills.length - REPO_SKILLS }), name + ' data-unfold aria-expanded="' + all + '"') : "",
		r.own && r.verified !== "official" ? button(r.verified ? t("Remove my verification") : t("Mark as verified"), name + ' data-verify="' + !r.verified + '"') : "",
		r.own ? button(t("Remove the repository"), name + ' class="danger" data-remove-repo') : "",
		r.elsewhere.length ? '<span class="hint">' + escape(t("Other skills are in: {repos}. Add these repositories to get them.", { repos: r.elsewhere.join(", ") })) + "</span>" : "",
		r.refused.length ? "<details><summary>" + escape(t("Skills refused: {n}", { n: r.refused.length })) + "</summary>" +
			r.refused.map(({ path, reason }) => "<p>" + escape(path + " : " + serverText(reason)) + "</p>").join("") + "</details>" : "",
	].join("");
	return '<div class="repo"><header><b>' + escape(r.repo) + "</b>" + verifiedTag(r.verified) +
		button(t("Automatic updates"), name + ' class="switch" role="switch" aria-checked="' + r.auto + '" data-auto') + "</header>" +
		skills.slice(0, all ? undefined : REPO_SKILLS).map((s) =>
			'<div class="skill"><div><h3>' + escape(s.name) + "</h3><p>" + escape(s.description) + "</p>" +
			(s.blocked !== undefined ? '<p class="from error">' + escape(t("Blocked: {reason}", { reason: s.blocked })) + "</p>" : "") + "</div>" +
			'<span class="hint" style="white-space: nowrap">' + escape(t("{n} tokens / session", { n: s.tokens })) + "</span>" +
			(s.installed ? button(t("Open"), 'data-open-skill="' + escape(s.name) + '" aria-label="' + escape(t("Open {name}", { name: s.name })) + '"')
				: reviewButton(t("Install"), r.repo, s.name, "primary")) + "</div>").join("") +
		(foot ? '<div class="foot">' + foot + "</div>" : "") + "</div>";
}

/** Changes a repository of the list, then shows it again. */
const changeRepo = (body, message) => act(() => api("api/market/repos", "PUT", body), message);

const verifyDialog = document.getElementById("verify-repo");
function askVerify(repo) {
	document.getElementById("verify-title").textContent = t("Mark {repo} as verified?", { repo });
	verifyDialog.dataset.repo = repo;
	verifyDialog.querySelector("form").reset();
	verifyDialog.showModal();
}
verifyDialog.querySelector("form").addEventListener("submit", (event) =>
	changeRepo({ repo: verifyDialog.dataset.repo, verified: true, confirm: event.target.elements.confirm.value.trim() }, t("Repository verified.")));

async function lookNow() {
	status(t("Checking…"), true);
	await act(() => api("api/market/look", "POST", {}), t("The repositories are up to date."));
}

/** One place for the files changed between two versions. */
const diffHtml = (files) => files.map((f) =>
	'<div class="diff"><header>' + escape(f.path) + (f.state === "changed" ? "" : ' <span class="tag user">' + escape(f.state === "new" ? t("new file") : t("deleted file")) + "</span>") + "</header>" +
	f.lines.map(([kind, text]) => '<div data-kind="' + kind + '">' + escape(text) + "</div>").join("") + "</div>").join("");

/** A version of a skill, shown whole or as what it changes, before it is installed. */
let review = null;
async function showReview(repo, name) {
	review = await api(skillPath(repo, name));
	const { risks } = review;
	const look = [
		risks.scripts.length && t("scripts: {files}", { files: risks.scripts.join(", ") }),
		risks.sites.length && t("sites or packages it names: {sites}", { sites: risks.sites.join(", ") }),
		risks.hidden.length && t("hidden characters, written as ⟨U+…⟩, in: {files}", { files: risks.hidden.join(", ") }),
	].filter(Boolean);
	const box = document.getElementById("skill-review");
	box.innerHTML = button(t("← All skills"), "data-close-review") +
		'<div class="skill-head"><h3>' + escape(name) + "</h3>" + verifiedTag(review.verified) + "</div>" +
		'<p class="hint">' + escape(review.repo + " · " + (review.from && review.installed
			? t("installed version {from} ({date}) · new version {to}", { from: review.from.commit.slice(0, 7), date: day(review.from.at), to: review.commit.slice(0, 7) })
			: t("version {to}", { to: review.commit.slice(0, 7) }))) + "</p>" +
		'<p class="note">' + escape(review.installed ? t("Here is what changes.") : t("Your agent will follow what this skill says: read it before installing it.")) +
			(look.length ? "<br>" + escape(t("Look closely at:")) + "<br>" + look.map((l) => "– " + escape(l)).join("<br>") : "") + "</p>" +
		(review.replaces ? '<p class="note">' + escape(review.replaces === "modified"
			? t("You changed this skill: installing this version replaces your text, which stays in the previous versions.")
			: t("You already have another skill of this name: this one takes its place, and the other stays in the previous versions.")) + "</p>" : "") +
		(review.blocked !== undefined ? '<p class="error">' + escape(t("Blocked: {reason}", { reason: review.blocked })) + "</p>" : "") +
		diffHtml(review.files) +
		'<div class="actions">' + (review.blocked === undefined ? button(review.replaces ? t("Replace") : review.installed ? t("Install this version") : t("Install"), 'class="fill" data-accept') : "") +
			(review.installed ? button(t("Skip this version"), "data-skip") : "") + "</div>";
	document.getElementById("skill-list").hidden = document.getElementById("skill-open").hidden = true;
	box.hidden = false;
	scrollTo(0, 0);
	document.querySelector("[data-close-review]").focus();
}
function closeReview() {
	review = null;
	document.getElementById("skill-review").hidden = true;
	document.getElementById("skill-list").hidden = false;
}
/** The agreement given on the review, then back to the list. */
const agree = (work, message) => act(async () => { await work(review); closeReview(); }, message);

/** Under an open skill: the versions it replaced, each with what has changed since. */
async function showHistory(name, count) {
	const box = document.getElementById("skill-history");
	box.innerHTML = "";
	if (!count || isMember()) return;
	const versions = await api("api/market/versions/" + encodeURIComponent(name));
	if (skill?.name !== name) return; // closed meanwhile
	box.innerHTML = "<details><summary>" + escape(t("Previous versions ({n})", { n: versions.length })) + "</summary>" + versions.map((v) =>
		'<div class="skill-head"><span>' + escape([v.from || t("Written here"), t("replaced on {date}", { date: day(v.at) })].join(" · ")) + "</span>" +
		button(t("Go back to this version"), 'type="button" class="go-back" data-restore="' + escape(v.hash) + '"') + "</div>" +
		'<p class="hint">' + escape(t("What has changed since:")) + "</p>" + diffHtml(v.files)).join("") + "</details>";
}


/** Its state, which an admin changes with a click. */
function skillSwitch({ name, enabled }) {
	const label = enabled ? t("Enabled") : t("Disabled");
	if (isMember()) return '<span class="hint">' + escape(label) + "</span>";
	return button(label, 'type="button" class="switch" role="switch" aria-checked="' + enabled + '" aria-label="' + escape(name + ": " + label) +
		'" data-toggle-skill="' + escape(name) + '"');
}

const SKILL_FILE = "SKILL.md";
/**
 * The skill open: its texts by path, as they were ("saved") and as they are now ("texts"). A file
 * not read yet is null in both. "name" is null until the skill is created.
 */
let skill = null;
const skillForm = document.getElementById("skill-form");
const newFile = document.getElementById("new-file");
const skillUrl = (name) => "api/skills/" + encodeURIComponent(name);
const skillFileUrl = (name, path) => skillUrl(name) + "/files/" + encodeURIComponent(path);

/** SKILL.md in two: its front matter, then the instructions. */
function splitSkill(text) {
	const head = text.match(/^---\\r?\\n(?:[\\s\\S]*?\\r?\\n)?---(?:\\r?\\n|$)(?:[ \\t]*\\r?\\n)*/)?.[0] ?? "";
	return { head, body: text.slice(head.length) };
}
/** SKILL.md again, with this name and description; the other fields of its front matter are kept. */
function joinSkill(head, name, when, body) {
	const others = head.split(/\\r?\\n/).slice(1).join("\\n").replace(/^---\\s*$[\\s\\S]*/m, "")
		.replace(/^(?:name|description):.*\\n(?:[ \\t]+\\S.*\\n|[ \\t]*\\n(?=[ \\t]*\\n|[ \\t]+\\S))*/gm, "");
	// ">-": on its own line, a sentence may hold any sign (a colon, a quote).
	return "---\\nname: " + name + "\\ndescription: >-\\n  " + when + "\\n" + others + "---\\n\\n" + body;
}
/** What is typed for the description, on one line. */
const skillWhen = () => skillForm.elements.when.value.trim().replace(/\\s+/g, " ");

/** Opens a skill in place of the list: one saved, one imported, or an empty one. */
function showSkill({ name = null, enabled = true, when = "", content = "", files = [], proposed = "", origin = "" }) {
	const { head, body } = splitSkill(content);
	const texts = new Map([[SKILL_FILE, body], ...files.map((f) => [f.path, f.content ?? null])]);
	skill = { name, enabled, head, when, imported: origin !== "", saved: name === null ? new Map([[SKILL_FILE, ""]]) : new Map(texts), texts, shown: SKILL_FILE };
	const { elements } = skillForm;
	elements.name.value = proposed;
	elements.name.required = name === null;
	elements.when.value = when;
	elements.when.placeholder = t("Before putting a version into production.");
	for (const field of [elements.when, elements.text]) field.readOnly = isMember();
	document.getElementById("skill-name").hidden = name !== null;
	document.getElementById("skill-title").textContent = name ?? (origin ? t("Imported skill") : t("New skill"));
	document.getElementById("skill-state").innerHTML = name === null ? "" : skillSwitch(skill);
	document.getElementById("skill-origin").textContent = origin;
	document.getElementById("skill-history").innerHTML = "";
	document.getElementById("save-skill").textContent = name === null ? t("Create the skill") : t("Save");
	document.getElementById("delete-skill").hidden = name === null;
	document.getElementById("skill-list").hidden = true;
	document.getElementById("skill-open").hidden = false;
	showSkillText(SKILL_FILE);
	scrollTo(0, 0);
	document.querySelector("[data-close-skill]").focus();
}

async function openSkill(name) {
	const [{ content, files }, list] = await Promise.all([api(skillUrl(name)), api("api/skills")]);
	const { origin } = list.find((s) => s.name === name) ?? {};
	const { description, enabled } = list.find((s) => s.name === name);
	showSkill({ name, enabled, when: description, content, files });
	if (origin) document.getElementById("skill-origin").innerHTML = originText(origin);
	await showHistory(name, origin?.versions);
}

/** Shows one text of the skill in the editor, read from the server the first time. */
async function showSkillText(path) {
	const from = skill;
	if (skill.texts.get(path) === null) {
		const { content } = await api(skillFileUrl(skill.name, path));
		if (skill !== from) return; // closed meanwhile
		skill.saved.set(path, content);
		skill.texts.set(path, content);
	}
	skill.shown = path;
	const { text } = skillForm.elements;
	text.value = skill.texts.get(path);
	text.setAttribute("aria-label", path);
	text.placeholder = path === SKILL_FILE ? t("1. Run the tests.\\n2. Change the version number.\\n3. Publish, then check.") : "";
	document.getElementById("delete-file").hidden = path === SKILL_FILE || isMember();
	newFile.hidden = true;
	document.getElementById("skill-files").innerHTML = [...skill.texts.keys()].map((p) =>
		button(p === SKILL_FILE ? t("Instructions (SKILL.md)") : p, 'type="button" data-skill-text="' + escape(p) + '" aria-current="' + (p === path) + '"')).join("");
	showSkillChanges();
}

/** The paths whose text is new or different, and those deleted. */
function skillChanges() {
	const { saved, texts } = skill;
	return {
		written: [...texts.keys()].filter((path) => texts.get(path) !== (saved.get(path) ?? null)),
		deleted: [...saved.keys()].filter((path) => !texts.has(path)),
	};
}
/** Something that closing the skill would lose. */
function skillChanged() {
	if (!skill) return false;
	const { written, deleted } = skillChanges();
	return skill.imported || written.length + deleted.length > 0 || skillWhen() !== skill.when ||
		(skill.name === null && skillForm.elements.name.value !== "");
}
function showSkillChanges() {
	document.getElementById("skill-unsaved").textContent =
		skill.name === null ? t("Nothing is saved before this button.") : skillChanged() ? t("Changes not saved yet.") : "";
}

/** False when the person stays on the skill, to save it. */
const mayLeaveSkill = async () => !skillChanged() || await ask(t("Leave without saving your changes?"), t("Leave"));
async function closeSkill() {
	if (!(await mayLeaveSkill())) return;
	hideSkill();
	loadTab("skills");
}
function hideSkill() {
	skill = null;
	document.getElementById("skill-open").hidden = true;
	document.getElementById("skill-list").hidden = false;
}

/** Saves what changed. Returns false when the person gave up. */
async function saveSkill() {
	const { name, enabled, head, when, texts, saved } = skill;
	const newName = name ?? skillForm.elements.name.value;
	const newWhen = skillWhen();
	const main = () => joinSkill(head, newName, newWhen, texts.get(SKILL_FILE));
	if (name === null) {
		// With its files: all of it, or nothing.
		const files = [...texts].filter(([path]) => path !== SKILL_FILE).map(([path, content]) => ({ path, content }));
		const replace = (await api("api/skills")).some((s) => s.name === newName);
		if (replace && !(await ask(t("Replace the skill {name}?", { name: newName }), t("Replace"), { text: t("It already exists: all its files are replaced.") }))) return false;
		await api(skillUrl(newName), "PUT", { content: main(), files, replace });
		return true;
	}
	// Only what changed: another admin may be working on the other files. What is done is
	// remembered, so that saving again after a refusal goes on from there.
	const { written, deleted } = skillChanges();
	for (const path of written.filter((p) => p !== SKILL_FILE)) {
		await api(skillFileUrl(name, path), "PUT", { content: texts.get(path) });
		saved.set(path, texts.get(path));
	}
	if (written.includes(SKILL_FILE) || newWhen !== when)
		await api(skillUrl(name), "PUT", { content: main(), enabled });
	for (const path of deleted) {
		await api(skillFileUrl(name, path), "DELETE");
		saved.delete(path);
	}
	return true;
}

/** Shows the skill of a .zip chosen on this machine: nothing is saved before the person has seen it. */
async function importSkill(file) {
	if (file.size > 2e6) throw new Error(t("This .zip is too big: 2 MB at most."));
	const url = await new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result);
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(file);
	});
	const found = await api("api/skill-zip", "POST", { zip: url.slice(url.indexOf(",") + 1) });
	showSkill({ when: found.description, content: found.content, files: found.files, proposed: found.name || file.name.replace(/\\.zip$/i, ""),
		origin: t("From {file}: the instructions and {n} files. Check them, then create the skill.", { file: file.name, n: found.files.length }) +
			(found.hidden ? " " + t("Hidden files left out: {n}.", { n: found.hidden }) : "") });
}

// The numbers change while agents work: refresh them while their tab is shown. So do the tabs still empty.
setInterval(() => {
	const read = { activity: loadActivity, charts: loadCharts, chat: readChat, journal: loadJournal }[currentTab] ??
		(document.querySelector("#tab-" + currentTab + " > .waiting:not([hidden])") && LOADERS[currentTab]);
	if (read && !document.hidden) read().catch((error) => status(error.message, false));
}, 15000);

// Phone: the tabs open from the menu button, and close on a choice, a touch elsewhere or Escape.
const menu = document.getElementById("menu");
function showMenu(open) {
	menu.closest("aside").classList.toggle("open", open);
	menu.setAttribute("aria-expanded", String(open));
}
menu.onclick = () => showMenu(menu.getAttribute("aria-expanded") !== "true");
document.addEventListener("click", (event) => { if (!menu.closest("aside").contains(event.target)) showMenu(false); });
document.addEventListener("keydown", (event) => {
	if (event.key === "Escape" && menu.getAttribute("aria-expanded") === "true") { showMenu(false); menu.focus(); }
});

// --- Charts ---
const tokens = (bytes) => Math.round(bytes / 4); // the estimate of the Home cards
const money = (usd) => "$" + usd.toFixed(usd < 10 ? 2 : 0);

/** Vertical bars, oldest on the left; the highest value and the first and last labels around. */
function columns(id, points, format) {
	const target = document.getElementById(id);
	if (points.length === 0) { target.innerHTML = '<p class="empty">' + t("No data yet.") + "</p>"; return; }
	const max = Math.max(1, ...points.map((p) => p.value));
	target.innerHTML = '<div class="axis"><span>' + escape(t("Highest day: {value}", { value: format(max) })) + "</span></div>" +
		'<div class="columns" role="img" aria-label="' + escape(points.map((p) => p.label + ": " + format(p.value)).join(", ")) + '">' +
		points.map((p) => '<div title="' + escape(p.label + ": " + format(p.value)) + '" style="height:' + (100 * Math.max(0, p.value) / max) + '%"></div>').join("") + "</div>" +
		'<div class="axis"><span>' + escape(points[0].label) + "</span><span>" + escape(points[points.length - 1].label) + "</span></div>";
}

/** Horizontal bars, one per row, largest first. */
function rows(id, items, format) {
	const target = document.getElementById(id);
	if (items.length === 0) { target.innerHTML = '<p class="empty">' + t("No data yet.") + "</p>"; return; }
	const max = Math.max(1e-9, ...items.map((i) => i.value));
	target.innerHTML = '<div class="rows">' + items.map((i) =>
		'<div class="row"><span>' + escape(i.label) + '</span><span class="num">' + escape(format(i.value)) + '</span><div class="bar" style="width:' + (100 * i.value / max) + '%"></div></div>').join("") + "</div>";
}

async function loadCharts() {
	const data = await api("api/overview");
	showEmpty("charts", data.errors.length === 0 && data.savingsByDay.length + data.costByModel.length === 0);
	const price = data.priceReference?.inputPerMillion;
	const saved = (bytes) => tokens(bytes).toLocaleString(language) + " tokens" + (price ? " · " + money(tokens(bytes) * price / 1e6) : "");
	columns("chart-days", [...data.savingsByDay].reverse().map((d) => ({ label: d.day, value: d.rawBytes - d.returnedBytes })), saved);
	rows("chart-tools", data.savingsByTool.map((r) => ({ label: r.tool, value: r.rawBytes - r.returnedBytes })).filter((r) => r.value > 0).sort((a, b) => b.value - a.value), saved);
	const cost = (r) => ({ value: r.costUsd ?? 0, requests: r.requests });
	rows("chart-models", data.costByModel.map((r) => ({ label: r.model ?? "?", ...cost(r) })), money);
	rows("chart-members", data.costByMember.map((r) => ({ label: r.user ?? t("no account"), ...cost(r) })), money);
}

// --- What fills the context ---
const PARTS = {
	start: "Start of the session, and what is kept after a compaction",
	replies: "The agent's own answers and tool calls",
	messages: "Messages and reminders",
	shell: "Shell outputs",
	files: "Files read",
	freeContext: "Free-Context",
	otherTools: "Other tools",
};

async function loadContext() {
	const sessions = await api("api/context");
	const read = {};
	for (const s of sessions)
		for (const [part, n] of Object.entries(s.read)) read[part] = (read[part] ?? 0) + n;
	const total = Object.values(read).reduce((a, b) => a + b, 0);
	const calls = sessions.reduce((sum, s) => sum + s.calls, 0);
	const avoided = sessions.reduce((sum, s) => sum + s.avoided, 0);
	const count = (n) => Math.round(n).toLocaleString(language);
	const largest = (sizes, name) => Object.entries(sizes).filter(([, n]) => n >= 1)
		.map(([key, value]) => ({ label: name(key), value })).sort((a, b) => b.value - a.value);
	const percent = (share) => (100 * share).toLocaleString(language, { maximumFractionDigits: 1 }) + " %";
	document.getElementById("context-cards").innerHTML =
		card(calls ? percent(avoided / (total + avoided)) : "–", t("of the whole context spared by Free-Context (estimate)")) +
		card(calls ? count(total / calls) : "–", t("tokens read per step, on average")) +
		card(count(Math.max(0, ...sessions.map((s) => s.peak))), t("tokens in the fullest session")) +
		card(count(total), t("tokens read in all, most of them from the cache"));
	rows("context-parts", largest(read, (part) => t(PARTS[part])),
		(n) => percent(n / total));
	rows("context-start", largest(sessions[0]?.start ?? {}, (owner) =>
		owner === "" ? t("Claude Code, your instructions and the first messages") : owner === "hooks" ? t("Texts added by hooks") : owner),
		(n) => t("about {tokens} tokens", { tokens: count(n) }));
	table("context-sessions", sessions, [
		{ title: t("Project"), value: (r) => r.project },
		{ title: t("Last activity"), value: (r) => date(r.lastAt) },
		{ title: t("Steps"), num: true, value: (r) => count(r.calls) },
		{ title: t("Compactions"), num: true, value: (r) => r.compactions },
		{ title: t("Tokens now"), num: true, value: (r) => count(r.now) },
		{ title: t("At its fullest"), num: true, value: (r) => count(r.peak) },
	]);
}

// --- What the Protect rules did ---
let journal = [];
const journalFilters = document.getElementById("journal-filters");
async function loadJournal() {
	const { entries, imported } = await api("api/journal");
	journal = entries;
	showEmpty("journal", entries.length === 0);
	document.getElementById("forget-journal").hidden = !imported;
	showJournal();
}
function showJournal() {
	const words = journalFilters.elements.words.value.toLowerCase().split(" ").filter(Boolean);
	const wanted = journalFilters.elements.result.value;
	const result = (r) => r.audit ? "audit" : r.decision;
	const from = (r) => r.thread ?? r.project?.split(/[\\/]/).pop() ?? "";
	const target = (r) => r.action.path ?? r.action.command ?? t("a command (its text stays in the thread)");
	const shown = { deny: t("Blocked"), ask: t("Confirmation asked"), audit: t("Only noted") };
	table("journal-rows", journal.filter((r) => (!wanted || wanted === result(r)) &&
		words.every((word) => [from(r), r.project, r.rule, target(r)].join(" ").toLowerCase().includes(word))), [
		{ title: t("Date"), value: (r) => date(Date.parse(r.at)) },
		{ title: t("Thread or project"), value: from },
		{ title: t("Rule"), value: (r) => r.rule + " (" + r.level + ")" },
		{ title: t("Target"), value: target },
		{ title: t("Result"), value: (r) => shown[result(r)] },
	], t("No action matches."));
}
journalFilters.oninput = showJournal;
journalFilters.onsubmit = (event) => event.preventDefault();

const journalFile = document.getElementById("journal-file");
document.getElementById("import-journal").onclick = () => journalFile.click();
journalFile.onchange = async () => {
	const files = [...journalFile.files];
	journalFile.value = ""; // so that the same file can be chosen again
	const total = { added: 0, known: 0, refused: 0 };
	const errors = [];
	for (const file of files) {
		try {
			if (file.size > 1e6) throw new Error(t("too big, 1 MB at most"));
			const result = await api("api/journal", "POST", { thread: file.name.replace(/.jsonl$/i, "").slice(0, 200) || "?", text: await file.text() });
			for (const key of Object.keys(total)) total[key] += result[key];
		} catch (error) { errors.push(file.name + ": " + error.message); }
	}
	await loadJournal().catch((error) => errors.push(error.message));
	const done = total.added + total.known > 0 ? [t("{added} actions imported, {known} already there, {refused} unreadable lines left out.", total)] : [];
	status([...done, ...errors].join(" "), errors.length === 0);
};
document.getElementById("forget-journal").onclick = async () => {
	if (await ask(t("Remove the imported journals?"), t("Remove"), { text: t("Their files in your project stay: you can import them again.") }))
		act(() => api("api/journal", "DELETE"), t("Imported journals removed."));
};

// --- The update, shown at the bottom of every tab ---
async function showUpdate(job) {
	const box = document.getElementById("update-box");
	let html = "";
	if (job.running)
		html = escape(t("Installing the update…")) +
			(job.percent == null ? "" : " " + job.percent + " %") +
			'<div class="progress"><div style="width:' + (job.percent ?? 0) + '%"></div></div>';
	else if (waiting)
		html = escape(document.getElementById("new-token").innerHTML !== ""
			? t("The dashboard restarted. Copy the token shown, then reload this page.")
			: t("The dashboard restarted. This page reloads once what you are writing is saved.")) +
			"<br>" + button(t("Reload now"), "data-reload");
	else if (job.restart === "failed")
		html = '<span class="error">' + escape(t("The dashboard could not restart with the version installed: stop it, then start it again.")) + "</span>";
	else if (job.error) html = '<span class="error">' + escape(job.error) + "</span>";
	else if (job.result?.updated && job.restart) html = escape(t("Update installed: the dashboard restarts…"));
	else if (job.result?.updated) html = escape(serverText(job.result.message));
	else if (job.available && job.fromSource) html = escape(serverText(job.result.message));
	else if (job.available)
		html = escape(t("Version {latest} is available.", { latest: job.result.latest })) +
			"<br>" + button(t("Update now"), 'data-update="install"');
	else if (job.shown && job.result) html = escape(serverText(job.result.message));
	if (job.alert) html = '<p class="error">' + escape(serverText(job.alert)) + "</p>" + html;
	box.innerHTML = html;
	box.hidden = html === "";
	// While it downloads, ask how far it is every half second.
	if (job.running) setTimeout(() => api("api/update").then(showUpdate, () => {}), 500);
}
/** The team server's update, from a light client: its outcome in the status line. */
async function serverUpdate(kind) {
	status(t("Checking…"), true);
	try {
		let job = await api("api/server/update", "POST", { checkOnly: kind === "check" });
		while (job.running) {
			status(t("Installing the update…") + (job.percent == null ? "" : " " + job.percent + " %"), true);
			await new Promise((resolve) => setTimeout(resolve, 1000));
			job = await api("api/server/update");
		}
		if (job.error) status(job.error, false);
		else status(serverText(job.result?.message ?? ""), true);
	} catch (error) { status(error.message, false); }
}
function updateAction(kind) {
	if (kind === "check") showUpdate({ shown: true, result: { message: t("Checking…") } });
	api("api/update", "POST", { checkOnly: kind === "check" })
		.then((job) => showUpdate({ ...job, shown: true }), (error) => showUpdate({ error: error.message }));
}

const LOADERS = { activity: loadActivity, charts: loadCharts, context: loadContext, team: loadTeam, memory: loadMemory, code: loadCode, journal: loadJournal, chat: loadChat, skills: loadSkills, settings: loadSettings };
let currentTab = "activity";

async function loadTab(tab) {
	currentTab = tab;
	for (const name of Object.keys(LOADERS)) document.getElementById("tab-" + name).hidden = name !== tab;
	const left = document.querySelector("nav button.active");
	const chosen = document.querySelector('nav button[data-tab="' + tab + '"]');
	if (chosen !== left) chosen.style.setProperty("--from", left.offsetTop - chosen.offsetTop + "px");
	for (const b of document.querySelectorAll("nav button")) b.classList.toggle("active", b.dataset.tab === tab);
	document.getElementById("menu").textContent = document.querySelector("nav button.active").textContent;
	showMenu(false);
	try { await LOADERS[tab](); } catch (error) { status(error.message, false); }
}

document.addEventListener("click", async (event) => {
	const target = event.target.closest("button");
	if (!target) return;
	const d = target.dataset;
	if (d.tab) { status("", true); document.getElementById("new-token").innerHTML = ""; loadTab(d.tab); }
	else if (d.deleteSource && await ask(t("Delete the indexed source {name}?", { name: d.deleteSource }), t("Delete")))
		act(() => api("api/sources?label=" + encodeURIComponent(d.deleteSource), "DELETE"), t("Source deleted."));
	else if (d.removeMember && await ask(t("Remove {name}?", { name: d.removeMember }), t("Remove"), { text: t("Their token stops working at once.") }))
		act(() => api("api/team/" + encodeURIComponent(d.removeMember), "DELETE"), t("Account removed."));
	else if (d.deleteNote && await ask(t("Delete this note?"), t("Delete")))
		act(() => api("api/memory/" + encodeURIComponent(d.deleteNote), "DELETE"), t("Note deleted."));
	else if (d.deleteMessage && await ask(t("Delete this message?"), t("Delete")))
		act(() => api("api/chat/" + encodeURIComponent(d.deleteMessage), "DELETE"), t("Message deleted."));
	else if (d.update) {
		updateAction(d.update);
	}
	else if (d.serverUpdate) serverUpdate(d.serverUpdate);
	else if ("reload" in d) reloadPage();
	else if (d.openSkill) { status("", true); openSkill(d.openSkill).catch((error) => status(error.message, false)); }
	else if ("closeSkill" in d) { status("", true); closeSkill(); }
	else if (d.skillTab) { status("", true); skillTab = d.skillTab; loadTab("skills"); }
	else if (d.review) { status("", true); showReview(d.repo, d.review).catch((error) => status(error.message, false)); }
	else if ("closeReview" in d) { status("", true); closeReview(); loadTab("skills"); }
	else if ("accept" in d) agree(({ repo, name, hash, replaces }) => api(skillPath(repo, name), "POST", { hash, replace: replaces !== null }), t("Skill {name} installed. Your agent sees it at its next session.", { name: review.name }));
	else if ("skip" in d) agree(({ name, hash }) => api("api/market/skip", "POST", { name, hash }), t("Version skipped: only a newer one will be shown."));
	else if (d.restore && await mayLeaveSkill()) {
		const { name } = skill;
		act(async () => { await api("api/market/versions/" + encodeURIComponent(name), "POST", { hash: d.restore }); hideSkill(); }, t("The skill {name} is back to its previous version.", { name }));
	}
	else if ("unfold" in d) { if (!unfolded.delete(d.repo)) unfolded.add(d.repo); showRepos(); }
	else if ("marketLook" in d) lookNow();
	else if (d.verify === "true") askVerify(d.repo);
	else if (d.verify === "false") changeRepo({ repo: d.repo, verified: false }, t("Verification removed: its updates now wait for your agreement."));
	else if ("closeVerify" in d) verifyDialog.close();
	else if ("auto" in d) {
		const auto = target.getAttribute("aria-checked") !== "true";
		const known = repos.find((r) => r.repo === d.repo)?.verified;
		if (!auto || known || await ask(t("Let the skills of {repo} update by themselves?", { repo: d.repo }), t("Turn on"), {
			text: t("This repository is not verified. Each new version will install 3 days after it comes out."),
			look: "fill",
		}))
			changeRepo({ repo: d.repo, auto }, auto ? t("Automatic updates on.") : t("Automatic updates off."));
	}
	else if ("removeRepo" in d && await ask(t("Remove {name}?", { name: d.repo }), t("Remove"), { text: t("Its skills stay installed, without updates.") }))
		act(() => api("api/market/repos/remove", "POST", { repo: d.repo }), t("Repository removed."));
	else if (d.skillText) showSkillText(d.skillText).catch((error) => status(error.message, false));
	else if (d.toggleSkill) {
		const enabled = target.getAttribute("aria-checked") !== "true";
		act(async () => {
			await api(skillUrl(d.toggleSkill), "PUT", { enabled });
			if (!skill) return;
			skill.enabled = enabled;
			document.getElementById("skill-state").innerHTML = skillSwitch(skill);
		}, t("Skill updated."));
	}
});

document.getElementById("add-member").addEventListener("submit", async (event) => {
	event.preventDefault();
	const form = event.target;
	try {
		const { name, token } = await api("api/team", "POST", { name: form.elements.name.value, admin: form.elements.admin.checked });
		document.getElementById("new-token").innerHTML = "<p>" + escape(t("Token for {name} (shown only once, copy it now):", { name })) +
			' <code class="secret">' + escape(token) + "</code></p>";
		form.reset();
		status(t("Account created."), true);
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
			{ title: t("Kind"), value: (r) => r.kind },
			{ title: t("Symbol"), value: (r) => (r.container ? r.container + "." : "") + r.name },
			{ title: t("Where"), value: (r) => r.path + ":" + r.start_line },
		]);
		status(rows.length === 50 ? t("First 50 matches: add a word to narrow.") : "", true);
	} catch (error) { status(error.message, false); }
});

const marketSearch = document.getElementById("market-search");
marketSearch.oninput = showRepos;
document.getElementById("add-repo").addEventListener("submit", (event) => {
	event.preventDefault();
	const { repo } = event.target.elements;
	status(t("Checking…"), true);
	act(async () => { await api("api/market/repos", "POST", { repo: repo.value }); repo.value = ""; }, t("Repository added: choose its skills below."));
});
document.getElementById("new-skill").onclick = () => { status("", true); showSkill({}); };
const skillZip = document.getElementById("skill-zip");
document.getElementById("import-skill").onclick = () => skillZip.click();
skillZip.onchange = () => {
	const [file] = skillZip.files;
	skillZip.value = ""; // so that the same file can be chosen again
	status("", true);
	if (file) importSkill(file).catch((error) => status(error.message, false));
};
skillForm.addEventListener("input", (event) => {
	if (event.target.name === "text") skill.texts.set(skill.shown, event.target.value);
	showSkillChanges();
});
document.getElementById("add-file").onclick = () => { newFile.hidden = false; newFile.value = ""; newFile.focus(); };
/** The file named in the field, opened empty; one that exists is opened as it is. */
function addSkillFile() {
	const path = newFile.value.trim();
	newFile.hidden = true;
	if (!path || !skill) return;
	const known = [...skill.texts.keys()].find((p) => p.toLowerCase() === path.toLowerCase());
	if (!known) skill.texts.set(path, "");
	showSkillText(known ?? path).then(() => skillForm.elements.text.focus(), (error) => status(error.message, false));
}
newFile.addEventListener("keydown", (event) => {
	if (event.key === "Enter") { event.preventDefault(); addSkillFile(); }
	else if (event.key === "Escape") { newFile.value = ""; newFile.hidden = true; }
});
newFile.onblur = () => { if (!newFile.hidden) addSkillFile(); };
document.getElementById("delete-file").onclick = async () => {
	if (!(await ask(t("Delete the file {name}?", { name: skill.shown }), t("Delete"), { text: t("It is really deleted when you save the skill.") }))) return;
	skill.texts.delete(skill.shown);
	showSkillText(SKILL_FILE);
};
document.getElementById("delete-skill").onclick = async () => {
	const { name } = skill;
	if (await ask(t("Delete the skill {name}?", { name }), t("Delete")))
		act(async () => { await api(skillUrl(name), "DELETE"); hideSkill(); }, t("Skill deleted."));
};
skillForm.addEventListener("submit", async (event) => {
	event.preventDefault();
	if (isMember()) return;
	const save = document.getElementById("save-skill");
	const name = skill.name ?? skillForm.elements.name.value;
	save.disabled = true; // not twice
	try {
		if (!(await saveSkill())) return;
		hideSkill();
		status(t("Skill {name} saved.", { name }), true);
		await loadTab("skills");
	} catch (error) { status(error.message, false); }
	finally { save.disabled = false; }
});

document.getElementById("sign-in-form").addEventListener("submit", async (event) => {
	event.preventDefault();
	try {
		await api("api/sign-in", "POST", { token: event.target.elements.token.value });
		location.reload();
	} catch (error) { status(error.message, false); }
});
document.getElementById("sign-out").onclick = () =>
	api("api/sign-out", "POST").finally(() => location.reload());

translatePage();
start();
</script>
</body>
</html>
`;
