🇫🇷 [Version française](../translation/fr/docs/memory.md)

# Project memory

The `memory_*` tools keep short facts about a project between sessions: a decision, a build command,
a known pitfall. A summary (1,500 characters at most) is injected at the start of each session.

- `personal` notes stay on your machine (`memory.jsonl` in the data folder), or on your [team
  server](team-server.md), where only your account sees them;
- `team` notes go to `.free-context/memory.jsonl` in the project, to be committed and shared.

Notes are limited to 1,000 characters, and a note that looks like a secret (API key, private
key, password) is refused.
