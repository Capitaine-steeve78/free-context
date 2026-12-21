🇫🇷 [Version française](translation/fr/CLEAN-ROOM.md)

# Clean-room rules

Free-Context takes **ideas and features** (execution sandbox, SQLite FTS5 index, per-agent hooks,
session tracking), never **code** or **text**. The project it draws inspiration from,
`mksglu/context-mode`, is under the Elastic License 2.0 (ELv2), which is not an open source
license. To keep Free-Context free under Apache-2.0, these rules apply to every contributor,
human or AI.

## Forbidden

1. Reading, opening, or browsing the source code, tests, or configuration files of the
   `mksglu/context-mode` repository (including its forks, its published npm package, and its
   plugins).
2. Copying or closely paraphrasing its texts: README, tool descriptions, messages, prompts,
   documentation.
3. Reusing the name "context-mode", its logo, or its visual identity.
4. Pasting an excerpt of that code into a conversation with an AI to "get inspired" by it.

## Allowed

- Relying on the high-level functional description (what a tool does, not how it is written),
  written in our own words in our specs.
- Reading the public documentation of agents (Claude Code, OpenCode, Codex CLI, OpenClaw...),
  of model APIs, of SQLite, and of the MCP protocol.
- Studying the general concept of code graphs (call graphs, static analysis) and the public
  README-level description of other tools such as GitNexus (PolyForm Noncommercial) and
  Firecrawl (AGPL-3.0) to understand
  what a feature does; never their code, texts, names or tests.
- Using open source libraries under a compatible license (MIT, BSD, ISC, Apache-2.0).

## In practice

- Each module starts from a spec written by us, then code is written from that spec.
- If in doubt about a source, do not use it and raise it in the issue or PR.
- Any PR must be able to answer "yes" to: "was this code written without looking at the code of
  context-mode?".

This document is not legal advice. Before wide distribution, have it reviewed by a lawyer.
