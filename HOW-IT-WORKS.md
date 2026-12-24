🇫🇷 [Version française](translation/fr/HOW-IT-WORKS.md)

# How it works

Free-Context sits in three places around a coding agent. Each one works without the others.

```
            ┌──────────── hooks ────────────┐
 agent ─────┤                               ├──── MCP tools (ctx_*, code_*, memory_*, skill_*)
            └── gateway (optional) ── model API
```

## 1. MCP tools: keep big outputs out of the context

The agent calls `ctx_execute` instead of its shell when an output may be large. The script runs
in a subprocess (`src/core/sandbox.ts`). A small output comes back as is. A large one is split
into chunks (`src/core/chunking.ts`: by Markdown headings, then paragraphs, at most 1,500
characters) and stored in SQLite (`src/core/store.ts`). The agent gets a preview and the passages
that match its `intent`, then asks for more with `ctx_search` when it needs it.

Search uses two SQLite FTS5 indexes on the same chunks: one by words (with English stemming),
one by trigrams (to find pieces of identifiers such as `UserConfig` in `parseUserConfig`). Their
two rankings are merged with Reciprocal Rank Fusion: each chunk scores `1 / (60 + rank)` in each
list. When semantic search is on, a third ranking by vector similarity joins the fusion.

Indexed outputs expire after 24 hours; indexed documents stay until re-indexed.

## 2. Hooks: act before and after the agent's own tools

An agent calls `free-context hook --agent <id>` with a JSON event on stdin. The adapter of that
agent (`src/adapters/`) turns it into an internal event (`session_start`, `user_prompt`,
`pre_tool_use`, `post_tool_use`, `pre_compact`, `stop`). The core (`src/core/hooks.ts`) decides:
`allow`, `deny`, `ask`, `rewrite`, `inject`, `replace_output` or `notify_user`. The adapter writes
that decision in the agent's own format.

- Before a tool runs: Protect rules (`src/core/protect.ts`), then the large-file guard.
- After a tool runs, and on each prompt: the event is logged (`src/core/session.ts`). A shell output
  over 10 KB goes to the index, and the agent gets its start, its end and the lines that look like
  problems (Claude Code only).
- Before a compaction: the agent is told what its summary must keep.
- At session start: the project memory summary is injected, and after a compaction, the Session
  Guide (first and latest requests, long outputs still searchable, files changed, commands run).

Adding an agent means writing one adapter and its fixtures; the core does not change.
`test/adapter-contract.ts` runs the same checks on every adapter.

## 3. Gateway: a proxy you host

`free-context gateway` listens on port 8787. A request goes through a list of middlewares
(`src/gateway/pipeline.ts`: accounts, quota, rate limit), is forwarded to the real API with the
developer's own key, and the answer is streamed back unchanged. The provider codec
(`src/providers/`) reads the token counts from the answer to log them. The dashboard reads the
same SQLite files, read-only.

## Data

Everything lives in one data folder ([where it is](docs/dashboard.md#where-the-data-is)), in SQLite
files and JSON lines: `index.sqlite`, `stats.sqlite`, `sessions.sqlite`, `gateway.sqlite`,
`memory.jsonl`, `protect-audit.jsonl`.

The network is only used by:

- the gateway, to the API you chose;
- `ctx_fetch_and_index` and `ctx_crawl`, to the site the agent asked for;
- semantic search, to download its model once (or to your Ollama, if you chose it);
- updates, to read the newest version on GitHub and download it;
- the skills you follow and the official lists, read on GitHub ([skills](docs/skills.md));
- a light client, to your own [team server](docs/team-server.md).

A test fails if any other source file can open a network connection.
