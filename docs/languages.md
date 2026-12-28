🇫🇷 [Version française](../translation/fr/docs/languages.md)

# Languages

What Free-Context does with each language. Two parts depend on it: the code graph, which reads your
source files, and `ctx_execute`, which runs the scripts of the agent. Everything else works with any
language.

| Language | Code graph (`code_context`, `code_impact`, `code_search`, `code_changes`) | Scripts run by `ctx_execute` |
| --- | --- | --- |
| TypeScript | ✅ `.ts`, `.tsx`, `.mts`, `.cts` | ✅ with Node.js |
| JavaScript | ✅ `.js`, `.jsx`, `.mjs`, `.cjs` | ✅ with Node.js |
| Python | ✅ `.py`, `.pyi` | ✅ with Python 3 |
| Go | ✅ `.go` | ❌ not directly |
| Rust | ✅ `.rs` | ❌ not directly |
| Java | ✅ `.java` | ❌ not directly |
| Shell | ❌ | ✅ with `bash` or `sh` (on Windows, the one of Git for Windows) |
| PowerShell | ❌ | ✅ with `pwsh` or Windows PowerShell |
| C, C++, C#, PHP, Ruby, Kotlin, Swift and the others | ❌ | ❌ not directly |
| Code inside another file (`.vue`, `.svelte`, `.astro`, notebooks) | ❌ | ❌ |

Not directly: a shell script can call the tools of these languages (`go test`, `cargo build`…) where
the sandbox lets them work.

The language of a script must be installed on the machine: `free-context doctor` shows the ones it
finds.

## What the code graph links

A use is linked to a function or a method only when the target is certain. The others are counted
("+ 3 uses not linked"), so the agent knows that it must look further.

- **Every language**: the names of the file and the ones it imports, and the methods called on
  `this` or `self`, parent classes included.
- **Go, Rust and Java** also write types, so `store.get()` is linked when the type of `store` is
  written in the file: a parameter, a field, a variable declared with its type or made on the spot
  (`Store{}`, `new Store()`, `Store::new()`). Imports are followed through `go.mod`, `Cargo.toml` and
  the folders of the Java packages.
- **Not linked**: a call on the result of another call (`open().get()`, or `s := Open()` then
  `s.Get()`), Java methods that have several versions with the same name in a class, Go functions
  written once per system, and what Rust macros produce.

## Isolation of the scripts

What keeps a script to its temporary folder and the project, without network ([details](../SECURITY.md)):

| System | JavaScript, TypeScript | Python, shell, PowerShell |
| --- | --- | --- |
| Linux with bubblewrap | ✅ | ✅ |
| Linux without bubblewrap | ✅ by Node.js itself: 22 or newer for the files, 25 or newer for the network | ❌ |
| macOS | ✅ | ✅ |
| Windows | ✅ by Node.js itself, same versions | ❌ |
| Linux or macOS with `"isolation": "docker"` | ✅ | ✅ |

## Without the code graph

On a project in another language, these work the same: the search index (`ctx_index`, `ctx_search`),
web pages, long command outputs kept out of the context, the block on reading very large files, project
memory, team skills, Protect rules, the session summary after a compaction, the gateway and the
dashboard. The agent finds and reads your code with its own tools.
