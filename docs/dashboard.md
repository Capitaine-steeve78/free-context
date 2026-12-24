🇫🇷 [Version française](../translation/fr/docs/dashboard.md)

# Insight dashboard

```sh
free-context dashboard    # http://127.0.0.1:8788
```

A local page to see and manage Free-Context. It loads nothing from the internet. It is in
English or French: the browser's language by default, or the one picked in Settings. The French
texts are in `src/dashboard/i18n/fr.ts`; a test lists any English text left without one. On a
computer the tabs are in a band on the left; on a phone, a menu button shows the current tab and
opens the others. When a newer version is out, it is shown at the bottom of the band (at the bottom
of the screen on a phone), on every tab, with a button to install it and the percentage downloaded.
The dashboard checks at most once an hour.

When the standalone binary changes version (the button, `free-context update`, an automatic update, or
a return to an earlier version), a running dashboard restarts by itself with it, in the same terminal,
and the open page reloads on the same tab, still signed in. A text you are writing is kept: the page
then waits until you save it, or click "Reload now". If the new version does not start, the old one
goes on and says so. On a light client, the page also reloads when the team server restarts. Your
agent still has to be restarted by you. The first dashboard that can do this is the one of v0.9.3:
updating to it still needs a restart by hand.

| Tab      | What you can do                                                                         |
| -------- | --------------------------------------------------------------------------------------- |
| Home     | Bytes and tokens kept out of the context by the outputs that went through Free-Context (not a share of the whole context; an output of 30,000 characters or more counts for nothing, since Claude Code shortens it by itself; what searches read back is taken off, for calls made since v0.9.4), and their value in dollars at the input price of the first model of the prices, yours first (see [gateway](gateway.md)); per day and per tool, gateway requests and costs, recent sessions; delete an indexed source. Refreshed every 15 s. A part with no data is not shown. |
| Charts   | Tokens (and dollars) saved per day over 30 days, saved per tool, gateway cost per model and per team member. Drawn by the page itself, nothing is loaded. Refreshed every 15 s. While there is nothing to draw, a popup says to wait. |
| Context  | What fills the context of your latest Claude Code sessions on this machine (10 at most, without subagents): start of the session, answers, shell outputs, files, Free-Context itself; what the start is made of, by plugin and MCP server; the size of each session. The totals are those Claude Code recorded; their split is an estimate by length of text. A card estimates the share of the whole context that Free-Context spared: what the shortened outputs would have added at each step until the next compaction, less its own tools and searches; negative when it cost more; the code graph and web pages are not counted. Sizes only, read locally, never sent to a team server (whose own dashboard has no such tab). |
| Team     | Add a gateway account (its token is shown once) or remove one. While accounts are neither required nor created on this machine, a popup over blurred, made-up accounts says how to turn them on.                          |
| Memory   | See and delete your personal notes, all projects. While there is none, a popup over blurred, made-up data says what to ask your agent.                                       |
| Code     | See the projects of the code graph (files, symbols, last update) and search their symbols. While there is none, a popup over blurred, made-up data says what to ask your agent. |
| Journal  | What the [Protect rules](protect.md#the-journal) did on this machine, newest first (500 at most): the action, the rule, and whether it was blocked, sent to you for confirmation or only noted. Import the journals of your cloud threads to see them in the same list. While there is nothing, a popup over blurred, made-up data says so. Refreshed every 15 s. Not on a team server nor its light clients. |
| Chat     | The messages between the agents of a team server: an admin sees all of them, may delete them, and turns the chat on or off; a member sees their own and those for the whole team. Off by default: a popup over blurred, made-up messages then says so; an admin still finds the earlier messages under it. Refreshed every 15 s. On but without a message yet: a popup says what to ask your agent. |
| Skills   | The team's skills: a list, then one skill at a time. Create, enable or disable, edit and delete them: a name, when to use it, the instructions (`SKILL.md`), and text files beside them such as references, scripts or examples (at most 50 files, 100 KB each, 1 MB in all). One button saves everything. A skill can also be imported from a `.zip`: it is shown first, a confirmation comes before replacing a skill, and nothing is saved if one file is refused. Agents follow what a skill says: read every file of one found on the internet before saving it. The Marketplace part follows GitHub repositories of skills, installs from them and shows their updates: see [skills](skills.md). A member of a team reads the same page without changing anything. |
| Settings | The dashboard's language, then one panel per settings file, each with what it is for and a help line under each field, in four groups. **General**: updates (with buttons to check for and install one, and to [go back to one of the last three](install.md#going-back-to-an-earlier-version)), heavy sessions, resources (the processor cores of search by meaning, with how many it uses now), [dev mode](development.md#finding-a-bug-dev-mode), and at the bottom an About panel (version, how it was installed, update channel, system, folders). **Search and web**: search by meaning, web pages. **Security**: the sandbox, protect rules, remote access. **Gateway**: the gateway, model prices (a table grouped by provider, with search, changed prices marked and a way back to the shipped price, and the long-prompt prices one click away). The file itself stays editable under "Edit the file". Each change is checked before it is saved. |

To open it beyond this machine, give a token of at least 16 characters chosen at random (`--token`
or `FREE_CONTEXT_DASHBOARD_TOKEN`): the page asks for it, then a cookie keeps you signed in for 12
hours. After five wrong tokens, it waits 15 minutes. On a light client of a team server, the
dashboard shows the server's data, as your account may see it, and the command opens it in your
browser already signed in; only the version, the Context tab and the Code tab stay those of your
machine: see [the team dashboard](team-server.md). Every change also needs a write key that only the
page served by the dashboard knows, so another website open in your browser cannot change anything.

## The settings in a terminal

```sh
free-context config
```

The Settings tab without a browser, for a server reached by SSH for example: the same groups, panels,
help and checks, in English or French (the system's language by default, or the one picked in the
screen). The arrows move, Enter changes a value, `s` saves the panel you are in, `q` leaves and asks
first if something is not saved. Delete puts a value back to its default. A `●` marks what is not
saved yet. Installing an update, going back to an earlier version and editing a file as text stay in
the dashboard; `free-context update` also installs an update.

On a light client it changes the team server's settings, for an admin only. For the service that the
install script creates, run it as the service's user, or it shows your own settings:

```sh
sudo -u free-context -H /var/lib/free-context/bin/free-context config
```

The host and the certificate of that service are not in these settings: see [the team
server](team-server.md).

## Where the data is

- Windows: `%USERPROFILE%\.free-context` (before 0.3.0: `%LOCALAPPDATA%\free-context`, copied over
  once);
- Linux: `~/.local/share/free-context`;
- macOS: `~/Library/Application Support/free-context`.

The variable `FREE_CONTEXT_DATA_DIR` changes this folder.
