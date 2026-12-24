🇫🇷 [Version française](../translation/fr/docs/protect.md)

# Protect rules

Before each shell command, read, or file write by the agent, Free-Context checks rules that either
let it through (`allow`), block it (`deny`), or ask for confirmation (`ask`). The same rules apply
to the scripts run by `ctx_execute` and `ctx_batch_execute`, in every language (the text of the
script is tested, so one that builds a file name while it runs is not caught), and the read rules to
the files given to `ctx_index` or shown by `code_context`.

Default rules: `rm -rf` (or `Remove-Item -Recurse` in PowerShell) on the root, the home folder, the whole current folder, or a wildcard
(blocked); `git push --force` (confirmation, `--force-with-lease` passes); reading a `.env`, also
from a shell command or a script (confirmation); writing outside the project folder (confirmation);
changing Claude Code's settings or running `free-context permissions` to allow more (confirmation);
changing the list of repositories your [skills](skills.md) come from (confirmation).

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

`kind` is `shell`, `read_file` or `write_file` (every kind when absent); `command` is a regular
expression, upper or lower case alike, `path` a glob pattern, `outsideProject: true` targets files
outside the project. The first level that contains a matching rule decides: a team `allow` rule can
override a default rule, but never one of your personal `deny` rules (the team file comes with the
repository you cloned). With `"mode": "audit"`, the file's rules block nothing, but each targeted
action is noted in the journal, so you can test rules before enabling them. In the team
file it only covers the team rules; in your personal file it also covers the default rules. An
invalid team file is ignored with a warning, and the other rules still apply.

When a rule asks for confirmation, Claude Code shows no "always allow": the rule would lose its
meaning. To stop one from asking, add a personal rule of the same kind with the `allow` action, as
narrow as you can (dashboard, Settings, Security, "Protect rules", or `protect.json`).

## The journal

Each action a rule blocks, sends for confirmation or, in audit mode, only notes is a line of
`protect-audit.jsonl` in the data folder: date, rule, session, project, and the file or the command.
The dashboard shows it in the Journal tab. It never says what you answered to a confirmation.

A machine that does not last, such as a cloud thread of a Claude project, loses this file. In your
personal `protect.json`, `"journal"` names a folder where each session also leaves its own file,
without the text of the commands, which may hold a secret:

```json
{
	"mode": "audit",
	"journal": "/mnt/project-files/free-context-journal",
	"rules": [
		{ "id": "scratch", "kind": "write_file", "path": "/tmp/**", "action": "allow" }
	]
}
```

Download these files and import them in the Journal tab: the name of the file becomes the name of the
thread. The `allow` rule keeps temporary files out of the journal. A team file cannot set this folder.

The journal is there to follow an agent, not as proof: an agent that writes files could change it. The
scripts and files refused by Free-Context's own tools (`ctx_execute`, `ctx_index`…) are not in it, nor
what a team server refuses to its members.
