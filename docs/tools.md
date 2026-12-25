🇫🇷 [Version française](../translation/fr/docs/tools.md)

# MCP tools

| Tool                  | Role                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------- |
| `ctx_execute`         | Runs a script (JS, TS, Python, shell, PowerShell). A large output (over 4 KB) is indexed; source files shown by a shell script come whole up to 30 KB. Stopped after 30 s, or the time the agent asks for (10 minutes at most). |
| `ctx_batch_execute`   | Runs up to 20 scripts (4 at a time), indexes the outputs, answers queries on them.    |
| `ctx_index`           | Stores a text or a file in the local search database.                                 |
| `ctx_fetch_and_index` | Downloads a web page, converts it to text and indexes it (cached, SSRF-protected).    |
| `ctx_crawl`           | Indexes a whole documentation site: its sitemap, or its links on the same site and under the start folder (50 pages and 3 link hops by default, 500 pages at most; robots.txt and its Crawl-delay honoured, one page at a time). Returns a short report. |
| `ctx_search`          | Finds the relevant passages (SQLite FTS5, words + trigrams, RRF fusion; optionally meaning). |
| `ctx_stats`           | Shows how many bytes were kept out of the context, for the outputs handled by these tools only: not a share of the whole context. |
| `ctx_doctor`          | Checks the installation (Node.js, SQLite FTS5, data folder, languages, agents).       |
| `ctx_update`          | The version running, the one installed and the newest of the user's channel; with `install: true`, installs that official release (SHA-256 checked). No address or version to choose. Off with `"agent": false` in `update.json`. On a team server it is the server's version and update, for admin accounts only (checked at each call from the token). After an install, it tells the agent to ask the user before restarting its application, or that the team server must be restarted. |
| `memory_save`, `memory_search`, `memory_list`, `memory_delete` | Short project notes kept between sessions. |
| `chat_send`, `chat_read` | Short messages between the agents of a [team server](team-server.md#chat-between-agents), only when its admin turned the chat on. |
| `code_context`        | Up to 10 names in one call (TypeScript, JavaScript, Python, Go, Rust and Java). For a function, class or method: where it is, who uses it, what it uses, the value of the constants it needs and its code (400 lines at most; for a class of more than 150 lines, the list of what it holds). When several files declare the name: all of them if they are short, else where they are; `src/file.ts:name` picks one. For a file: the list of what it declares, or the whole file up to 150 lines. [Languages](languages.md). |
| `code_impact`         | What a change to a symbol may affect: its users, then their users, level by level. |
| `code_search`         | Finds symbols by words of their name, class or file (`protect refusal` → protectRefusal). |
| `skill_list`, `skill_read` | The team's skills: the list (name and when to use it), then one skill's instructions on demand, with the list of its files; `skill_read` with `file` reads one of them, only when needed. |
| `code_changes`        | What the uncommitted changes touch (`git diff`, or against a branch), then what uses it. |

Without the MCP tools, `free-context search <words> [--source <name>] [--limit 5]` searches the same
index from the shell, by words only. On a [thin client](team-server.md), the index is on the server:
use `ctx_search`.

Measured on generated data (`npm run bench`, see [BENCHMARKS.md](../BENCHMARKS.md)): a 3 MB log,
a 230 KB grep and a 500 KB documentation page each reach the context as less than 5 KB, and the
line the agent was looking for is still in the answer.

The sandbox caps the time and the output (20 MB per stream, keeping its beginning and end),
cleans the environment, and where the system allows it shows the code only its temporary folder
and the project, without network. See [SECURITY.md](../SECURITY.md) and `free-context doctor`.
