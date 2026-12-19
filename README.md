🇫🇷 [Version française](README.fr.md)

# Free-Context

Free-Context is a free (Apache-2.0) MCP server that keeps large tool outputs out of the context
window of coding agents: isolated execution, SQLite FTS5 indexing and search, per-agent hooks,
and session tracking. No telemetry.

> Project in early stage: a first usable MVP, not yet published on npm.

## MCP tools

| Tool          | Role                                                                          |
| ------------- | ----------------------------------------------------------------------------- |
| `ctx_execute` | Runs a script (JS, TS, Python, shell, PowerShell). A large output is indexed. |
| `ctx_index`   | Stores a text or a file in the local search database.                         |
| `ctx_search`  | Finds the relevant passages (SQLite FTS5, words + trigrams, RRF fusion).      |
| `ctx_stats`   | Shows how many bytes were kept out of the context.                            |

Warning: the sandbox is for now a simple subprocess (maximum delay, capped output, cleaned
environment). It does not prevent access to files or the network.

## Try it with Claude Code

```sh
npm install && npm run build
node dist/cli.js install              # for all your projects (--scope project: only the current folder)
node dist/cli.js doctor               # checks that everything is in place
node dist/cli.js uninstall            # removes everything
```

`install` declares the MCP server (via `claude mcp add`) and adds a `PreToolUse` hook to
`~/.claude/settings.json`. A copy of the original is kept in `settings.json.free-context.bak`.
The hook blocks full reads of a file larger than 50 KB (Read tool, `cat`, `type`,
`Get-Content`) and suggests the agent use `ctx_index` then `ctx_search` instead.

Other hooks record the session (user requests, modified files, commands run). When Claude Code
compacts its context, a short "Session Guide" is re-injected so it can resume without losing the
thread. This log stays local and is erased after 7 days.

## Protect rules

Before each shell command, read, or file write by the agent, Free-Context checks rules that
either let it through (`allow`), block it (`deny`), or ask for confirmation (`ask`). The same
rules apply to the shell scripts run by `ctx_execute`.

Default rules: `rm -rf` on the root, the home folder, or a wildcard (blocked);
`git push --force` (confirmation, `--force-with-lease` passes); reading a `.env` (confirmation);
writing outside the project folder (confirmation).

You can add more in two JSON files, from strongest to weakest:

1. `.free-context/protect.json` in the project: team rules, versioned with the code;
2. `protect.json` in the data folder: your personal rules.

```json
{
	"mode": "enforce",
	"rules": [
		{
			"id": "no-prod",
			"kind": "shell",
			"command": "kubectl .*--context=prod",
			"action": "deny",
			"message": "No command against production from an agent."
		},
		{
			"id": "migrations",
			"kind": "write_file",
			"path": "**/migrations/**",
			"action": "ask",
			"message": "Changing a database migration."
		}
	]
}
```

`kind` is `shell`, `read_file` or `write_file`; `command` is a regular expression, `path` a glob
pattern, `outsideProject: true` targets files outside the project. The first level that contains
a matching rule decides: a team `allow` rule can override a default rule.
With `"mode": "audit"`, nothing is blocked, but each targeted action is logged in
`protect-audit.jsonl`, so you can test rules before enabling them.

## Self-hosted gateway

A local proxy between your agents and the model APIs: each request goes through middlewares
(rules, memory, quotas: coming soon), is logged (model, tokens, estimated cost), and is sent on to
the original API with your own key, which is never stored. Streaming is passed through as is.

```sh
node dist/cli.js gateway                       # listens on http://127.0.0.1:8787
ANTHROPIC_BASE_URL=http://127.0.0.1:8787 claude  # Claude Code goes through the gateway
```

| Route                  | Default upstream API        | Variable to change it             |
| ---------------------- | --------------------------- | --------------------------------- |
| `/v1/messages`         | `https://api.anthropic.com` | `FREE_CONTEXT_ANTHROPIC_UPSTREAM` |
| `/v1/chat/completions` | `https://api.openai.com`    | `FREE_CONTEXT_OPENAI_UPSTREAM`    |

The log is in `gateway.sqlite`. To get costs, create `prices.json` in the data folder (dollars per
million tokens). No prices are provided by default because they change often:

```json
{
	"nom-exact-du-modele": {
		"input": 3,
		"output": 15,
		"cacheRead": 0.3,
		"cacheWrite": 3.75
	}
}
```

Data is stored in `%LOCALAPPDATA%\free-context` (Windows), `~/.local/share/free-context`
(Linux), or `~/Library/Application Support/free-context` (macOS). The variable
`FREE_CONTEXT_DATA_DIR` changes this folder.

## Architecture

The core knows no agent and no model provider.

| Folder          | Role                                                        |
| --------------- | ----------------------------------------------------------- |
| `src/core`      | Pure logic: sandbox, index, memory, rules, statistics.      |
| `src/adapters`  | One module per agent (Claude Code, OpenCode, Codex CLI...). |
| `src/providers` | One module per model API, used by the gateway.              |

`src/core` never imports `adapters` or `providers`: a test checks this.

## Development

Prerequisite: Node.js 24 or newer.

```sh
npm install
npm run check   # lint (Biome) + typecheck (tsc) + tests (Vitest)
npm run build   # compiles into dist/
npm run format  # fixes formatting
```

The GitHub Actions CI runs manually: Actions tab, CI workflow, "Run workflow".

## Contributing

Read [CLEAN-ROOM.md](CLEAN-ROOM.md) first: no line of code, text or test may come from context-mode.

## License

[Apache-2.0](LICENSE). See also [NOTICE.md](NOTICE.md).
