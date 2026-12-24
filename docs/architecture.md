🇫🇷 [Version française](../translation/fr/docs/architecture.md)

# Architecture

The core knows no agent and no model provider.

| Folder          | Role                                                        |
| --------------- | ----------------------------------------------------------- |
| `src/core`      | Pure logic: sandbox, index, memory, rules, statistics.      |
| `src/adapters`  | One module per agent (Claude Code, OpenClaw).                |
| `src/providers` | One module per model API, used by the gateway.              |
| `src/gateway`   | The self-hosted proxy, its accounts and quotas.             |
| `src/dashboard` | The local Insight dashboard.                                |
| `src/web`       | Web page fetching (SSRF protection, robots.txt, HTML to text). |
| `src/embeddings`| Search by meaning: the built-in model, or Ollama.           |
| `src/shared`    | The shared team server (MCP over HTTP).                     |
| `src/client`    | The light client of a shared server.                        |
| `src/market`    | The skills that come from GitHub repositories, and their updates. |
| `src/code`      | The code graph (tree-sitter, in WebAssembly).               |

`src/core` never imports `adapters` or `providers`, and only the folders above that need
it may open or accept a network connection: tests check both. Details in [HOW-IT-WORKS.md](../HOW-IT-WORKS.md).
