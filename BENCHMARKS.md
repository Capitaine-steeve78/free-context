🇫🇷 [Version française](translation/fr/BENCHMARKS.md)

# Benchmarks

```sh
npm run bench
```

## Method

`bench/bench.mjs` generates its inputs from a fixed seed, so every run measures the same data.
It then calls the real tools through an MCP client, exactly as an agent would.

- **Without**: the raw output that a plain shell command or read tool would put in the context.
- **With**: the text the Free-Context tool returns to the agent.
- **Answer kept**: the line the agent was looking for (an error, a deprecated call, a doc
  section) is still in what the tool returns. A saving that loses the answer would be worthless.
- **Tokens**: counted with a real tokenizer run locally, OpenAI's `o200k_base` (`js-tiktoken`).
  Claude's own tokenizer is not published, so counts for Claude differ a little; the ratio is
  what matters. The column "4-char estimate" shows the rule `ctx_stats` uses, for comparison.

The scenarios:

| Scenario      | What the agent does                                                             |
| ------------- | ------------------------------------------------------------------------------- |
| Large log     | Prints a 40,000-line log (3 MB) with `ctx_execute`, intent "ERROR timeout".      |
| Monorepo grep | Prints 3,000 grep matches, intent "legacyInitDeprecated".                       |
| Large doc     | Indexes a 300-section API reference with `ctx_index`, then one `ctx_search`.     |

Search quality: each of the 20 doc topics is searched by name and must come first.

## Which version each measure is about

| Measure | Free-Context | Date | Tested on |
| ------- | ------------ | ---- | --------- |
| [Results](#results) | v0.4.0 in development (commit `2404f5a`) | 2026-12-21 | generated data |
| [Fidelity: hard cases](#fidelity-hard-cases) | v0.4.0 in development (commit `2404f5a`) | 2026-12-21 | generated data |
| [Code graph on a large repository](#code-graph-on-a-large-repository) | v0.4.0 in development (commit `2404f5a`) | 2026-12-21 | Django, `main` of that day (commit not recorded) |
| [Speed and memory](#speed-and-memory-v040-against-v050-2026-12-21) | v0.4.0 against v0.5.0 (commit `f570948`) | 2026-12-21 | generated data |
| [Speed and memory](#speed-and-memory-v052-2026-12-22) | v0.5.2, starting from v0.5.1 | 2026-12-22 | generated data |
| [A whole task](#a-whole-task-do-agents-use-these-tools-and-what-does-it-save-v070-2026-12-22) | v0.7.0, without and with one change | 2026-12-22 | this repository |
| [The same](#the-same-v080-against-v070-2026-12-23) | v0.7.0 against v0.8.0 | 2026-12-23 | this repository, Hono 5.0.5, Django 5.2, TypeORM 0.3.20 |

"In development" means the code of that commit, released in the version named. Nothing was measured
again on a later version unless it has its own line.

## Results

v0.4.0 in development (commit `2404f5a`), Node v26.13.0, Windows 10, 2026-12-21:

| Scenario                            | Without (raw)              | With Free-Context    | Saved (tokens) | 4-char estimate   | Answer kept |
| ----------------------------------- | -------------------------- | -------------------- | -------------- | ----------------- | ----------- |
| Large log (40k lines)               | 3,106.6 KB, 920,028 tokens | 2.6 KB, 789 tokens   | 99.9%          | 795,281 → 661     | yes         |
| Monorepo grep (3k matches)          | 232.2 KB, 71,020 tokens    | 2.6 KB, 807 tokens   | 98.9%          | 59,432 → 662      | yes         |
| Large doc (300 sections) + 1 search | 503.7 KB, 78,816 tokens    | 4.6 KB, 756 tokens   | 99.0%          | 128,947 → 1,173   | yes         |

Search: 20/20 topics ranked first; median 2.1 ms per `ctx_search` (MCP round trip included).

The 4-character rule is off by up to 40% here (it undercounts logs and overcounts prose), but
the share saved stays the same to within 0.1 point.

## Fidelity: hard cases

The intent an agent writes does not always share words with the line it needs. Each case hides
one line in 1,500 lines of log. "First answer" is what `ctx_execute` returns; "after one search"
adds one `ctx_search` with the same words, as an agent would do next. A case where both miss
the line is a lost answer. Same version and date as the results above.

| Hard case                    | Intent                    | First answer | After one search |
| ---------------------------- | ------------------------- | ------------ | ---------------- |
| Vague intent (a Traceback)   | "why did it crash"        | found        | found            |
| Different words (FATAL)      | "ERROR timeout"           | found        | found            |
| Test failure, other wording  | "test failures"           | found        | found            |
| Panic, no "error" word       | "what went wrong"         | found        | found            |
| Warning, not error           | "deprecated calls"        | found        | found            |
| A number to read             | "how many tests failed"   | found        | found            |
| Code, not words              | "connection reset"        | found        | found            |
| At the very start            | "error"                   | found        | found            |
| At the very end              | "error"                   | found        | found            |
| French log, English intent   | "connection failure"      | found        | found            |
| Killed, no error word*       | "why did the pod restart" | missed       | lost             |
| Signal*                      | "crash"                   | missed       | lost             |
| HTTP status*                 | "server down"             | missed       | lost             |
| npm*                         | "install problem"         | missed       | lost             |

4 of 14 lost (29%). Before the two fixes below, made the same day for v0.4.0, 7 of the first 10 were lost (70%):
- `ctx_execute` searched the intent in the whole index, then kept the passages of its own
  output: older outputs matching the same words took all the places. It now searches its own
  output only (same fix for `ctx_batch_execute`).
- Lines that look like a problem (error, warning, exception, failure, panic, Traceback, ✗...,
  at most 8) are now always shown with a large output, whatever the intent.

\* Written after that rule, to test it on cases it was not tuned for: all four are lost. The
rule only knows usual words; an agent should still search with the words of the problem itself.
With `npm run bench -- --semantic` (built-in model already downloaded, about 10 minutes) the
search also ranks by meaning; measured before the fixes, it saved the French case and the
end-of-log case and lost 5 of 10.

## Code graph on a large repository

`node bench/code-graph.mjs <repository>` (after `npm run build`). Django (shallow clone of
`main`, 2026-12-21, commit not recorded), Free-Context v0.4.0 in development (commit `2404f5a`),
Node v26.13.0, Windows 10:

| Measure                                   | Result                    |
| ----------------------------------------- | ------------------------- |
| Files, symbols                            | 3,054 files, 44,882 symbols |
| First index                               | 59 to 84 s                |
| Index again, nothing changed              | 1.2 s                     |
| `code_impact` (depth 3), median           | 134 ms                    |
| Peak memory of the process                | 338 MB                    |
| Database                                  | 25 MB                     |

These Django figures were taken before the v0.5.0 changes below.

## Speed and memory, v0.4.0 against v0.5.0 (2026-12-21)

Laptop with an Intel i5-4210U (2 cores, 2014), Windows 10, Node v26.13.0. v0.5.0 was
measured just before its release (commit `f570948`).

| What                                             | v0.4.0          | v0.5.0         | Why it changed |
| ------------------------------------------------ | --------------- | -------------- | -------------- |
| One hook call, binary (median of 12)             | 478 ms          | 336 ms         | A hook loads only the hook code, and the binary carries its compiled code |
| One hook call, with Node (`dist/cli.js`)         | 719 ms          | 313 ms         | Same |
| MCP server memory with semantic search           | about 870 MB    | about 50 MB    | The model runs in a process of its own, stopped after 5 idle minutes |
| `ctx_search` right after a 30-page crawl         | waits for every vector (over a minute) | 5 s at most, then full-text plus the vectors ready | Vectors are computed in the background as soon as text is indexed; a search's query passes ahead |
| Code graph, first index (synthetic Python project: 3,030 files, 90,000 symbols) | 94 s | 24 s | Files written 200 at a time, WAL journal |
| Code graph, peak memory (same project)           | 434 MB          | 226 MB         | References linked 5,000 at a time instead of all at once |
| Indexing 200 documents of 6 KB                   | 2.8 s           | 1.1 s          | WAL journal for the search index |

Computing one vector with the built-in model still takes about 1.3 s for a 1.5 KB passage on
this machine, and the model's process still uses about 800 MB while it works.

## Speed and memory, v0.5.2 (2026-12-22)

Same laptop. One change per line, each measured alone, without and with it, while v0.5.2 was being
made from v0.5.1.

| What | v0.5.2, without the change | v0.5.2, with it | Why it changed |
| ---- | ------ | ----- | -------------- |
| Default embedding model: size on disk | 135 MB | 68 MB | Only the vocabulary in Latin script is kept, made on the machine (`src/embeddings/latin.ts`, 1.5 s, 500 MB peak) |
| Default embedding model: memory of its process | 839 MB | 516 MB | Same |
| Default embedding model: loading | 3.0 s | 1.8 s | Same |
| One vector, passage of about 300 words | 749 ms | 716 ms | Same; the encoder itself did not change |
| One hook call, binary (median of 9) | 412 ms | 184 ms | The binary is bundled as CommonJS: a hook loads only its own code and the Node modules it uses |
| MCP server start, binary (median of 9) | 389 ms | 426 ms | Same change; paid once per session, against every hook call |
| ctx_search just after a 2 MB output was indexed (median of 5) | 5,719 ms | 945 ms | It no longer waits for passages that could not get their vector within the wait (more than 5): they are found by their words meanwhile, and the answer says so |
| Processor time for the vectors of a 2 MB command output (1,060 passages, 0.8 s each) | about 14 min | 40 s | Only its first 25 and last 25 passages get a vector; the rest is found by its words. Hard cases with `--semantic`: 4 of 14 lost before and after (their logs have fewer than 50 passages) |

Vectors of French, English, code, Spanish and German text are identical to those of the full model
(cosine similarity 1.0000); Russian, Chinese and Arabic text drop to about 0.83, hence the
`all-languages` choice.

## A whole task: do agents use these tools, and what does it save (v0.7.0, 2026-12-22)

The figures above are for one output. This one is for whole tasks: 8 questions and small changes on
this repository, given twice each to the same model in Claude Code 2.1.356, on Linux. Both columns are
v0.7.0 in development, without and with the change that tells agents when to choose these tools.

| What | v0.7.0, without the change | v0.7.0, with it |
| ---- | ------ | ----- |
| Tasks done right | 16 of 16 | 16 of 16 |
| Calls to Free-Context's tools | 10 of 122 | 27 of 120 |
| Tokens read by the model, all requests | 2,370,212 | 2,270,248 (-4%) |
| Same, the 6 short tasks | | +9% |
| Same, the 2 long tasks | | -12% |
| Cost | $1.66 | $1.81 |

So the gain comes on long tasks. On short ones, describing the tools (about 550 tokens in each
request) costs more than it saves. Two runs of the same task differ by about as much as the cost
does here: these runs do not show a lower bill.

## The same, v0.8.0 against v0.7.0 (2026-12-23)

All of this section: Claude Code 2.1.357, on Linux. v0.8.0 was measured in development, before its
release.

v0.8.0 answers for several functions or a file in one `code_context` call, gives the value of the
constants a function needs, and no longer cuts source files shown by a command. 11 tasks, 3 times
each per version, same model: 8 on this repository, and 3 on
[Hono](https://github.com/honojs/hono) 5.0.5, a project never looked at while making the change. These
runs came before the last change to `code_context`, described below.

| What | v0.7.0 | v0.8.0, before the last change |
| ---- | ------ | ------ |
| Tasks done right | 33 of 33 | 33 of 33 |
| Calls to Free-Context's tools | 65 of 274 (24%) | 108 of 212 (51%) |
| Tokens read by the model, all requests | 5,474,094 | 4,877,551 (-11%) |
| Same, the 6 tasks that explain or go through code | | -17% |
| Same, the 5 short tasks | | +9% |
| Same, the 3 tasks on Hono | | -8% |
| Cost | $4.34 | $4.29 (-1%) |
| Cost without the first run of each task | $2.74 | $2.56 (-7%) |

The first runs of v0.8.0's short tasks paid for an empty prompt cache, those of v0.7.0 did not:
hence the last row. Two runs of one task often differ by more than these cost gaps, so the lower
bill is likely, not proven. Short questions still cost a little more than they save.

On a large project, Django 5.2 (2,818 Python files), 3 other tasks, twice each per version. Before
the last change to `code_context`, a name declared in several files, a function of
more than 150 lines and an exported constant then came back without their code, or cut, and the agent
read the files again.

| What | v0.7.0 | v0.8.0, before the last change | v0.8.0 |
| ---- | ------ | ------ | ------ |
| Tasks done right | 6 of 6 | 6 of 6 | 6 of 6 |
| Calls to Free-Context's tools | 24 of 101 (24%) | 24 of 54 (44%) | 25 of 36 (69%) |
| Tokens read by the model | 1,738,588 | 1,438,915 (-17%) | 1,050,496 (-40%) |
| Cost | $1.49 | $1.37 (-8%) | $1.14 (-24%) |

That change was made after reading the Django runs. To check it elsewhere: TypeORM 0.3.20 (3,162
TypeScript and JavaScript files), 2 tasks, twice each.

| What | v0.8.0, before the last change | v0.8.0 |
| ---- | ------ | ------ |
| Tasks done right | 4 of 4 | 4 of 4 |
| Calls to Free-Context's tools | 26 of 40 (65%) | 28 of 34 (82%) |
| Tokens read by the model | 1,107,382 | 937,499 (-15%) |
| Cost | $1.01 | $1.10 (+9%) |

Fewer tokens there, but not a lower bill: the first run started with an empty prompt cache, and the
second one cost about the same as before the change.

Telling the agent, on large projects, to start with `code_context` and keep to it was tried too: more
calls, but more tokens (+22%) than without that sentence. It is not in v0.8.0. With 4 to 6 runs per
version, only large gaps mean something.

## Limits of this benchmark

- "Without (raw)" is the whole output. From 30,000 characters, Claude Code itself saves a command
  output to a file and shows its first 2 KB. Against that, Free-Context saves nothing on the first
  answer to the large log or the grep: what it adds is the line looked for, without reading the file.
- The data is generated, not taken from real projects; real logs are less repetitive.
- An agent often runs a few more searches after the first one. Each one costs about as much
  as the "With" column of the doc scenario.
- Outputs up to 20 MB per stream are indexed whole. Beyond that, the sandbox keeps the first and
  the last 10 MB and drops the middle.
- Semantic search is only measured with `--semantic`, on the hard cases.
