🇫🇷 [Version française](../translation/fr/docs/team-server.md)

# Shared team server (optional)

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
Command outputs travel to the server: use HTTPS when it leaves your local network, with
`--tls-cert` and `--tls-key` or a reverse proxy (see [the Claude.ai connector](claude-ai-connector.md)).

Other MCP clients can also use the server's index and memory directly, without running code:
`claude mcp add --transport http free-context-team http://<server>:8789/mcp --header "Authorization: Bearer fc_..."`.
