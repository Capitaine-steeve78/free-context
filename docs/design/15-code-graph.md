🇫🇷 [Version française](../../translation/fr/docs/design/15-code-graph.md)

# Idea 15: code graph

This is the design. All its steps are done; what exists today is in [the tools page](../tools.md).

## Problem
Agents read whole files to answer structural questions ("who calls this?", "what breaks if I
change this?"). Reading code is often the largest source of context use, larger than command
output, which Free-Context already compresses.

## Idea
Index the codebase as a graph: symbols (functions, classes, methods) as nodes, and calls,
imports and inheritance as edges. The agent asks a structural question and gets a short,
bounded answer instead of reading files.

This is a general, well-known technique (static analysis, call graphs). We write our own
design and our own code. We do not reuse any code, text, tool names or branding from
GitNexus (PolyForm Noncommercial, not open source) or from any other project.

## MCP tools (names are ours)
| Tool | Answers |
| --- | --- |
| `code_search` | Find symbols and related code by name or text |
| `code_context` | Callers, callees and imports of one symbol |
| `code_impact` | What a change to a symbol may affect (transitive callers) |
| `code_changes` | Impact of the current `git diff` |

Every answer has a size cap and says when it is truncated or ambiguous.

## Design
- Parsing: tree-sitter (MIT) with per-language extractors. First TypeScript/JavaScript and
  Python, others later behind a `LanguageProvider` interface.
- Storage: the existing SQLite database (tables `symbols`, `edges`), same file as the FTS index.
- Freshness: store file hash and mtime; re-index only changed files (incremental). A watch
  mode is optional and later.
- Resolution is best effort: unresolved calls are kept as "unknown" edges, never guessed.
- Runs on the shared server, so a team indexes a repository once.
- Dashboard: a "Code" tab with index freshness and a symbol search.

## Open questions
- Native tree-sitter bindings versus WASM (install weight on the light client).
- How to expose repositories on a shared server with several projects (see: one server per
  network for now).
- Embedding-based search on symbols (reuses the Ollama embedder) or FTS only at first.

## Suggested steps
1. Schema + TypeScript extractor + `code_context`. **Done**: tree-sitter runs as WebAssembly
   (no native build, light install), tables in `index.sqlite`, and indexing is already
   incremental (size and date). Local mode only for now: the shared server does not have the
   developer's files.
2. `code_impact`, `code_search`. **Done**: impact follows certain links level by level (depth 3
   by default, 10 at most) and counts the uses that could not be linked; search matches every
   word of the query in the name, class or file, exact names first.
3. `code_changes` (git diff). **Done**: `git diff -U0` against HEAD or a given base, untracked
   files included; changed lines are mapped to the innermost symbols, then their users (depth 2
   by default). Deleted files are listed by name.
4. Python provider, incremental indexing, dashboard tab. **Done**: Python files (`.py`, `.pyi`)
   with methods, `self.` calls, relative and absolute imports and base classes; a "Code" tab
   lists the indexed projects (files, symbols, last update) and searches their symbols.
5. Go, Rust and Java providers. **Done**: the types written in the code link `store.get()` to one
   method; the names of a package (Go, Java) and re-exports (`pub use`, a Python `__init__.py`) are
   followed. What is linked and what is not: [the languages page](../languages.md).
