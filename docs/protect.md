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
action is logged in `protect-audit.jsonl`, so you can test rules before enabling them. In the team
file it only covers the team rules; in your personal file it also covers the default rules. An
invalid team file is ignored with a warning, and the other rules still apply.

When a rule asks for confirmation, Claude Code shows no "always allow": the rule would lose its
meaning. To stop one from asking, add a personal rule of the same kind with the `allow` action, as
narrow as you can (dashboard, Settings, Security, "Protect rules", or `protect.json`).
