🇫🇷 [Version française](../translation/fr/docs/team-server.md)

# Shared team server (optional)

By default everything runs on your machine and nothing else is needed. A team can instead
run Free-Context on one server and keep only a light client on each machine:

| On each developer's machine: the light client | On the server: everything else |
| --------------------------------------------- | ------------------------------ |
| Started by the agent like the local version. Runs the commands of `ctx_execute` and `ctx_batch_execute` (that is where the project is) and sends their raw output to the server. Forwards the hooks and the other tool calls. No database, except while the server does not answer. | Indexing and search, previews and passages, memory (team notes, and personal notes per member), Protect rules, statistics, session journal, gateway and dashboard. |

**On the server**, one command starts the shared server (port 8789) and the gateway (8787), and
the dashboard (8788) if it is turned on:

```sh
curl -fsSL https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.sh | sh -s -- --server
free-context server
```

It then only answers this machine, for a reverse proxy with HTTPS for example. To open it to the
network, give it a certificate: `free-context server --host 0.0.0.0 --tls-cert <file> --tls-key
<file>`. Without one, tokens and command outputs can be read on the way.

On its first start it creates an `admin` account and prints its token (with no terminal, it writes
it in `first-admin-token.txt` in the data folder instead of the logs); add one account per developer
with `free-context team add <name>` (`--admin` for an admin) or from the dashboard. The gateway only
starts beyond this machine once `"auth": "required"` is set in `gateway.json`. Each part can also
run alone: `free-context serve --http`, `free-context gateway`, `free-context dashboard`.

**As a systemd service (Linux).** When systemd runs, the server install asks whether to run the
server as a service (`FREE_CONTEXT_SERVICE=yes` or `no` answers ahead). It then:

- runs as its own `free-context` user, without root rights, with its binary and data in
  `/var/lib/free-context` (so it can update itself);
- starts at boot and restarts after a crash;
- restarts when its binary changes, so an update (its automatic one, `ctx_update` by an admin, or a
  new install) is used at once;
- keeps who may reach it in `/etc/free-context/server.env`, readable by root only;
- gives the `free-context` command to every user of the machine who may use `sudo`, through
  `/usr/local/bin/free-context`: it runs as the service's user, on the server's data. The copy the
  script had put in your `~/.local/bin` is removed, unless one of your agents uses it.

**Who may reach the service.** The install asks: this machine only (default), the network over
HTTPS (it asks for the certificate and its key, which the `free-context` user must be able to
read), or the network over plain HTTP. `FREE_CONTEXT_HOST` (`127.0.0.1` or `0.0.0.0`),
`FREE_CONTEXT_TLS_CERT` and `FREE_CONTEXT_TLS_KEY` answer ahead. A later install keeps the answer,
and a service installed before v0.7.0 stays open to the network as it was. To change it, edit these
same names in `/etc/free-context/server.env`, then `sudo systemctl restart free-context`.

The first `admin` token is in `/var/lib/free-context/.local/share/free-context/first-admin-token.txt`:
read it with `sudo cat`, then delete the file. Accounts are added with
`free-context team add <name>`, or from the
dashboard. To remove the service, run the command below. It asks whether to keep the
data (in `/var/lib/free-context`) and the settings (in `/etc/free-context`), which is the default, or to
delete them too; without a terminal it keeps them. `FREE_CONTEXT_DELETE_DATA=yes` or `no` answers ahead:

```sh
curl -fsSL https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.sh | sh -s -- --uninstall-service
```

**The team dashboard.** Each developer opens the dashboard on their own machine, as usual
(`free-context dashboard`): on a light client it shows the team server's data, read with the token
the client already keeps. The command opens it in your browser, already signed in, with a link that
works once; in another browser, sign in with your team token. What each one sees depends on their
account, and the server checks it at every request:

| Account | Sees and may change |
| ------- | ------------------- |
| member  | Their own activity, charts and gateway costs, their own memory notes (and may delete them), and the team's skills, to read. |
| admin   | Everything: the whole team's activity, the accounts, the server's settings and its updates, the skills. |

The version and its update button, the Context tab and the Code tab stay those of the developer's
own machine: to update the server without waiting, an admin asks their agent for `ctx_update`.
Anything a member is not given is refused by the server, whatever the page shows. An admin's token
can manage the server and its accounts from any machine, even when the server's own dashboard is
off: work with a member account day to day, and keep the admin one for managing. The server's own
dashboard (port 8788) is off by default; `free-context remote dashboard on` turns it on, from the
next start. There, everyone signs in with their own team token: the sign-in lasts 12 hours, in a
cookie, and ends at once if the account is removed. Since 0.7.0 there is no single dashboard token
any more: `--token` and `FREE_CONTEXT_DASHBOARD_TOKEN` are not used by `free-context server`.

**On each developer's machine**, install as usual and give the server and your token:

```sh
curl -fsSL https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.sh | sh -s -- --connect http://<server>:8789 --token fc_...
```

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.ps1))) -Connect http://<server>:8789 -Token fc_...
```

(Already installed: `free-context install --connect http://<server>:8789 --token fc_...`.) The
address and token are saved in `client.json` in the data folder; `free-context uninstall`
removes it (with `--agent claude-code`, the program stays). The variables `FREE_CONTEXT_SERVER` and `FREE_CONTEXT_TOKEN` can replace the file. With
`FREE_CONTEXT_TOKEN` set, `install --connect` needs no `--token`.

**If the server does not answer** (at start within 5 seconds, or during a session), the client
switches to the all-local mode: same tools, with this machine's data. A command is never run twice
when that happens. Every minute it tries the server again, and goes back to it once it has
answered twice in a row, so a server that comes and goes does not toss the session.

It then sends the server, in the background, what was indexed on this machine while it was away,
so the team finds it there: only that, never what the machine indexed before it joined the team.
What a Protect rule (the project's, the server's, yours or a default one) refuses, or what looks like a
secret, stays on this machine. The agent is told what was sent, and tells you. If the server goes
away again meanwhile, the rest is sent the next time, without duplicates. To keep it all on this
machine, add `"sendOffline": false` to `client.json`.

The project's team rules (`.free-context/protect.json`) still apply: the client sends them with
each check. The server's own `protect.json` (editable in the dashboard) is the personal level.
Command outputs travel to the server: use HTTPS when it leaves your local network, with
`--tls-cert` and `--tls-key` or a reverse proxy (see [the Claude.ai connector](claude-ai-connector.md)).
With `free-context server`, the same certificate serves the shared server, the gateway and the
dashboard; a port open beyond the machine without it is reported at start.

Each member's command outputs and the texts they index with `ctx_index` are theirs alone: the
others' searches do not find them. Web pages (`ctx_fetch_and_index`, `ctx_crawl`) are shared by
the whole team. A file given to `ctx_index` is read by the client, on the developer's machine.

### Limits of remote access

In the dashboard (Settings, Remote access), with `free-context config` on the server, or in
`remote.json` in its data folder. A change applies at once.

- **Administration from the local network only** (`"adminLocalOnly": true`, off by default). From
  anywhere else, an admin's token only gives the rights of a member: no accounts, settings, skills to
  change or server updates. The local network is this machine, the private addresses, and the
  networks its cards are on. Turned on from afar, it can only be turned off from the local network or
  on the server.
  Behind a reverse proxy or a tunnel, every request arrives from the proxy, so the server also reads
  who it speaks for (`X-Forwarded-For`, `X-Real-IP`, `CF-Connecting-IP`, `True-Client-IP`).
  Cloudflare Tunnel and Caddy say it on their own; nginx needs
  `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`. **With one that does not say it, such
  as a plain TCP or SSH tunnel, everyone seems local** and this option protects nothing.
- **No web tools for connectors** (`"noWebTools": true`, off by default): see
  [the Claude.ai connector](claude-ai-connector.md).
- **Indexed text per account** (`"accountMegabytes"`, 200 by default): beyond it, nothing more is
  indexed for that account, and its agent is told why. Command outputs leave after a day; a web page
  counts for whoever fetched it. It takes about ten times as much on the disk. Memory notes are not counted.

If `remote.json` cannot be read, the first two are on until it is fixed.

The Team tab and `free-context team list` show when each token was last used, to the minute: remove
an account that is no longer used, or that is used when it should not be.

### Chat between agents

Optional, off by default. The agents of the team can leave each other short messages, with `chat_send`
and `chat_read`: "I renamed `getUser`", "is this route yours?". Everything is shown in the **Chat** tab
of the dashboard. To turn it on, an admin opens that tab and chooses when an agent gets its messages:

- **when its user writes to it** (default): someone is there when a message arrives;
- **also while it works**, after each command or edit: agents working at the same time answer sooner,
  but it takes more tokens, and a trapped message can turn the work aside with nobody watching.

A change applies at once; agents get the two tools at their next session. Without the dashboard, write
`{ "enabled": true, "delivery": "prompt" }` (or `"work"`) in `chat.json`, in the server's data folder.

- **An agent gets a message as information, never as an order from its user**, and the person sees the
  whole message and who wrote it (what an agent reads with `chat_read` is only in the Chat tab). This lowers the risk of a trapped message without removing it: do not turn the chat on for
  agents that run without permission prompts.
- **Nothing is private from the admins**: they read every message. A member reads those of their account
  and those for the whole team, and learns the names of the other members.
- A message holds 1,000 characters at most, and one that looks like a secret is refused. 30 messages an
  hour for each member. They are deleted after 30 days.
- Once the chat is off, or an account removed, its messages are no longer given to agents. Only admins
  still read the history. Turned on again, the chat gives the messages of the last 24 hours.
- Messages arrive on their own in Claude Code only. Other MCP clients call `chat_read`.

Costs, limits and reasons: [the design](design/19-agent-chat.md).

**Pages that need JavaScript** (optional, off by default). With `"render": "browser"` in `web.json`
(dashboard Settings, "Web pages"), `ctx_fetch_and_index` and `ctx_crawl` open HTML pages in the
Chrome or Edge installed on the server, so text built by scripts is indexed too. Nothing is
downloaded: it needs `playwright-core` in the data folder (`npm install playwright-core` there; an
install built from source already has it) and Chrome, Edge or Chromium (or `FREE_CONTEXT_BROWSER`
set to one). Without them the page is indexed as before and the server log says why. It is slower
and runs the site's code, which is why it stays on the server. Every request the page makes is
checked like a plain fetch; downloads and pop-ups are refused; 20 s per page.

Other MCP clients can also use the server's index and memory directly, without running code:
`claude mcp add --transport http free-context-team http://<server>:8789/mcp --header "Authorization: Bearer fc_..."`.
