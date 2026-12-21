🇫🇷 [Version française](../translation/fr/docs/dashboard.md)

# Insight dashboard

```sh
free-context dashboard    # http://127.0.0.1:8788
```

A local page to see and manage Free-Context. It loads nothing from the internet.

| Tab      | What you can do                                                                         |
| -------- | --------------------------------------------------------------------------------------- |
| Activity | Bytes and tokens saved, and their value in dollars at the input price of the first model of `prices.json`; per day and per tool, gateway requests and costs, recent sessions; delete an indexed source. Refreshed every 15 s. |
| Team     | Add a gateway account (its token is shown once) or remove one.                          |
| Memory   | See and delete your personal notes, all projects.                                       |
| Skills   | Write, enable or disable, edit and delete the team's skills (`SKILL.md` with a name and a description). |
| Code     | See the projects of the code graph (files, symbols, last update) and search their symbols. |
| Settings | The version, with buttons to check for and install updates. Forms for semantic search, updates, the sandbox, model prices (with the reference model of the "$ saved" card), protect rules, the gateway and remote access; the JSON file stays editable under "Advanced". Each change is checked before it is saved. |

To open it beyond this machine, give a token (`--token` or `FREE_CONTEXT_DASHBOARD_TOKEN`).
Every change also needs a write key that only the page served by the dashboard knows, so
another website open in your browser cannot change anything.

Data is stored in `%USERPROFILE%\.free-context` (Windows; `%LOCALAPPDATA%\free-context` before 0.3.0, copied over once), `~/.local/share/free-context`
(Linux), or `~/Library/Application Support/free-context` (macOS). The variable
`FREE_CONTEXT_DATA_DIR` changes this folder.
