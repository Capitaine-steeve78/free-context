🇫🇷 [Version française](translation/fr/README.md)

# Free-Context

Free-Context is a free (Apache-2.0) MCP server that keeps large tool outputs out of the context
window of coding agents: isolated execution, SQLite FTS5 indexing and search, per-agent hooks,
and session tracking. No telemetry.

> Project in early stage: a first usable MVP, not yet published on npm.

## MCP tools

| Tool                  | Role                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------- |
| `ctx_execute`         | Runs a script (JS, TS, Python, shell, PowerShell). A large output is indexed.         |
| `ctx_batch_execute`   | Runs up to 20 scripts (4 at a time), indexes the outputs, answers queries on them.    |
| `ctx_index`           | Stores a text or a file in the local search database.                                 |
| `ctx_fetch_and_index` | Downloads a web page, converts it to text and indexes it (cached, SSRF-protected).    |
| `ctx_search`          | Finds the relevant passages (SQLite FTS5, words + trigrams, RRF fusion; optionally meaning). |
| `ctx_stats`           | Shows how many bytes were kept out of the context.                                    |
| `ctx_doctor`          | Checks the installation (Node.js, SQLite FTS5, data folder, languages, agents).       |
| `memory_save`, `memory_search`, `memory_list`, `memory_delete` | Short project notes kept between sessions. |
| `code_context`        | Where a function, class or method is defined, who uses it and what it uses, without reading the files (TypeScript, JavaScript and Python). |
| `code_impact`         | What a change to a symbol may affect: its users, then their users, level by level. |
| `code_search`         | Finds symbols by words of their name, class or file (`protect refusal` → protectRefusal). |
| `skill_list`, `skill_read` | The team's skills: the list (name and when to use it), then one skill's instructions on demand. |
| `code_changes`        | What the uncommitted changes touch (`git diff`, or against a branch), then what uses it. |

Measured on generated data (`npm run bench`, see [BENCHMARKS.md](BENCHMARKS.md)): a 3 MB log,
a 230 KB grep and a 500 KB documentation page each reach the context as less than 5 KB, and the
line the agent was looking for is still in the answer.

Warning: the sandbox is for now a simple subprocess (maximum delay, output capped at 20 MB
per stream, keeping its beginning and end, cleaned environment). It does not prevent access to files or the network. See
[SECURITY.md](SECURITY.md).

## Install

Nothing to install first: each GitHub release carries a standalone binary for Windows (x64),
Linux (x64, arm64) and macOS (Apple silicon). No npm registry is involved.

```sh
# Linux, macOS
curl -fsSL https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.sh | sh
```

```powershell
# Windows
irm https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.ps1 | iex
```

The script downloads the binary of the latest release for your system, into `~/.local/bin`
(Linux, macOS) or `%LOCALAPPDATA%\Programs\free-context` (Windows, added to your PATH), then runs
`free-context install`. Without a binary for your system, or before the first release, it needs
Node.js 24 or newer: it installs the release's archive with npm, or builds the `main` branch.

To build the binary yourself: `npm run build:binary` (Node 25.5 or newer) writes it to `build/`.
Code run with `ctx_execute` in JavaScript or TypeScript still needs Node.js on the machine.

While the repository is private, the one-liners above cannot download the script: clone the
repository and run `sh install.sh` or `.\install.ps1` from it. The script then downloads with
your git credentials, or with a token in `GITHUB_TOKEN`.

`free-context install` finds the agents on your machine (Claude Code today) and plugs
Free-Context into each one, for all your projects (`--scope project`: only the current folder).
Then restart the agent. `free-context doctor` checks that everything is in place,
`free-context uninstall` removes everything, and running the script again updates it.

For Claude Code, `install` declares the MCP server (via `claude mcp add`) and adds hooks (`PreToolUse`,
`PostToolUse`, `UserPromptSubmit`, `SessionStart`) to `~/.claude/settings.json`; your other
hooks are left alone. A copy of the original is kept in `settings.json.free-context.bak`.
The hook blocks full reads of a file larger than 50 KB (Read tool, `cat`, `type`,
`Get-Content`) and suggests the agent use `ctx_index` then `ctx_search` instead.

Other hooks record the session (user requests, modified files, commands run). When Claude Code
compacts its context, a short "Session Guide" is re-injected so it can resume without losing the
thread. This log stays local and is erased after 7 days.

## Project memory

The `memory_*` tools keep short facts about a project between sessions: a decision, a build
command, a known pitfall. A summary is injected at the start of each session.

- `personal` notes stay on your machine (`memory.jsonl` in the data folder);
- `team` notes go to `.free-context/memory.jsonl` in the project, to be committed and shared.

Notes are limited to 1,000 characters, and a note that looks like a secret (API key, private
key, password) is refused.

## Other agents: OpenClaw

[integrations/openclaw](integrations/openclaw/README.md) contains a plugin that forwards
OpenClaw's hooks to `free-context hook --agent openclaw`: same Protect rules, same large-file
guard, same session tracking. Not yet tested on a real OpenClaw.

## Semantic search (optional)

By default `ctx_search` matches words. With a local [Ollama](https://ollama.com), it can also
match meaning (a search for "car" finds a passage about an "automobile"):

```sh
ollama pull nomic-embed-text
FREE_CONTEXT_EMBEDDINGS=ollama free-context serve
```

| Variable                       | Default                  |
| ------------------------------ | ------------------------ |
| `FREE_CONTEXT_EMBEDDINGS`      | `off` (or `ollama`)      |
| `FREE_CONTEXT_OLLAMA_URL`      | `http://127.0.0.1:11434` |
| `FREE_CONTEXT_EMBEDDING_MODEL` | `nomic-embed-text`       |

The same settings can be saved in `embeddings.json` in the data folder (from the dashboard);
the variables win when both are set. Vectors are stored in the same SQLite file. If Ollama does not answer, the search falls back to
words only and says so. Not yet tested with a real Ollama.

## Shared team server (optional)

By default everything runs on your machine and nothing else is needed. A team can instead
run Free-Context on one server and keep only a light client on each machine:

| On each developer's machine: the light client | On the server: everything else |
| --------------------------------------------- | ------------------------------ |
| Started by the agent like the local version. Runs the commands of `ctx_execute` and `ctx_batch_execute` (that is where the project is) and sends their raw output to the server. Forwards the hooks and the other tool calls. No database. | Indexing and search, previews and passages, memory (team notes, and personal notes per member), Protect rules, statistics, session journal, gateway and dashboard. |

**On the server**, one command starts the shared server (port 8789), the gateway (8787) and the
dashboard (8788):

```sh
curl -fsSL https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.sh | sh -s -- --server
free-context server --host 0.0.0.0
```

On its first start it creates an `admin` account and prints its token; add one account per
developer with `free-context team add <name>` or from the dashboard. Without `--token`, the
dashboard gets a new token at each start, printed in the output. The gateway only starts beyond
this machine once `"auth": "required"` is set in `gateway.json`. Each part can also run alone:
`free-context serve --http`, `free-context gateway`, `free-context dashboard`.

**On each developer's machine**, install as usual and give the server and your token:

```sh
curl -fsSL https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.sh | sh -s -- --connect http://<server>:8789 --token fc_...
```

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.ps1))) -Connect http://<server>:8789 -Token fc_...
```

(Already installed: `free-context install --connect http://<server>:8789 --token fc_...`.) The
address and token are saved in `client.json` in the data folder; `free-context uninstall`
removes it. The variables `FREE_CONTEXT_SERVER` and `FREE_CONTEXT_TOKEN` can replace the file.

**If the server does not answer** (at start within 5 seconds, or during a session), the client
switches to the all-local mode for the rest of the session: same tools, with this machine's
data. A command is never run twice when that happens. Restart the agent to use the server again.

The project's team rules (`.free-context/protect.json`) still apply: the client sends them with
each check. The server's own `protect.json` (editable in the dashboard) is the personal level.
Command outputs travel to the server: put it behind HTTPS (a reverse proxy) when it leaves your
local network.

Other MCP clients can also use the server's index and memory directly, without running code:
`claude mcp add --transport http free-context-team http://<server>:8789/mcp --header "Authorization: Bearer fc_..."`.

## Claude.ai and mobile connector (optional)

The shared server can be added to Claude.ai as a custom connector, and then used from the web,
desktop and mobile apps: index search, web pages, memory. Commands still only run through the
light client on your machine.

1. **Remote access must be on.** It is off by default on a server that listens on 127.0.0.1,
   and on by default for a "server only" install (`--server`). Check or change it with
   `free-context remote`, `free-context remote on|off`, or in the dashboard settings. It applies
   at once; the light client is always served.
2. **The server needs a public HTTPS address**, because Claude connects from Anthropic's servers.
   Put a reverse proxy in front of port 8789, for example with Caddy:
   `free-context.example.com { reverse_proxy 127.0.0.1:8789 }`.
3. **In Claude.ai**: Settings, Connectors, Add custom connector. Address:
   `https://free-context.example.com/mcp`. Sign-in: API key, header `Authorization`, value
   `Bearer fc_...` (your team token, with the word Bearer).

Everyone who uses the same connector with the same token is the same person for the server
(shared personal notes). Not yet tested with the real Claude.ai.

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
(accounts, quotas, rate limit), is logged (model, tokens, estimated cost), and is sent on to
the original API with your own key, which is never stored. Streaming is passed through as is.

```sh
free-context gateway                           # listens on http://127.0.0.1:8787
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

### Teams

To share one gateway between several developers, create `gateway.json` in the data folder:

```json
{
	"auth": "required",
	"quota": { "monthlyRequests": 5000, "mode": "hard", "overage": 500 },
	"requestsPerMinute": 60,
	"retentionDays": 30
}
```

```sh
free-context team add alice           # prints alice's token once (fc_...)
free-context team list
free-context team remove alice
free-context gateway --host 0.0.0.0   # refused while "auth" is "off"
```

Each developer sends their token in the `x-free-context-token` header; the gateway removes it
before forwarding. Quota `soft` only warns, `hard` refuses beyond `monthlyRequests + overage`.
The log is purged after `retentionDays`.

## Insight dashboard

```sh
free-context dashboard    # http://127.0.0.1:8788
```

A local page to see and manage Free-Context. It loads nothing from the internet.

| Tab      | What you can do                                                                         |
| -------- | --------------------------------------------------------------------------------------- |
| Activity | Bytes saved per day and per tool, gateway requests and costs, recent sessions; delete an indexed source. |
| Team     | Add a gateway account (its token is shown once) or remove one.                          |
| Memory   | See and delete your personal notes, all projects.                                       |
| Skills   | Write, enable or disable, edit and delete the team's skills (`SKILL.md` with a name and a description). |
| Code     | See the projects of the code graph (files, symbols, last update) and search their symbols. |
| Settings | Edit `protect.json`, `gateway.json`, `prices.json` and `embeddings.json`; each file is checked before it is saved. |

To open it beyond this machine, give a token (`--token` or `FREE_CONTEXT_DASHBOARD_TOKEN`).
Every change also needs a write key that only the page served by the dashboard knows, so
another website open in your browser cannot change anything.

Data is stored in `%LOCALAPPDATA%\free-context` (Windows), `~/.local/share/free-context`
(Linux), or `~/Library/Application Support/free-context` (macOS). The variable
`FREE_CONTEXT_DATA_DIR` changes this folder.

## Architecture

The core knows no agent and no model provider.

| Folder          | Role                                                        |
| --------------- | ----------------------------------------------------------- |
| `src/core`      | Pure logic: sandbox, index, memory, rules, statistics.      |
| `src/adapters`  | One module per agent (Claude Code, OpenClaw).                |
| `src/providers` | One module per model API, used by the gateway.              |
| `src/gateway`   | The self-hosted proxy, its accounts and quotas.             |
| `src/dashboard` | The local Insight dashboard.                                |
| `src/web`       | Web page fetching (SSRF protection, robots.txt, HTML to text). |
| `src/embeddings`| Optional semantic search through Ollama.                    |
| `src/shared`    | The shared team server (MCP over HTTP).                     |
| `src/client`    | The light client of a shared server.                        |
| `src/code`      | The code graph (tree-sitter, in WebAssembly).               |

`src/core` never imports `adapters` or `providers`, and only the folders above that need
it may open or accept a network connection: tests check both. Details in [HOW-IT-WORKS.md](HOW-IT-WORKS.md).

## Development

Prerequisite: Node.js 24 or newer.

```sh
npm install
npm run check   # lint (Biome) + typecheck (tsc) + tests (Vitest)
npm run build   # compiles into dist/
npm run format  # fixes formatting
npm run bench   # reproducible benchmark (BENCHMARKS.md)
```

The GitHub Actions CI runs manually: Actions tab, CI workflow, "Run workflow".

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) and [CLEAN-ROOM.md](CLEAN-ROOM.md) first: no line of
code, text or test may come from context-mode. Security issues: [SECURITY.md](SECURITY.md).

## License

[Apache-2.0](LICENSE). See also [NOTICE.md](NOTICE.md).
