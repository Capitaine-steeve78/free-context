🇫🇷 [Version française](translation/fr/SECURITY.md)

# Security policy

## Reporting a vulnerability

Please do not open a public issue. Use GitHub's private reporting instead: the repository's
**Security** tab, then **Report a vulnerability**. Say what is affected, how to reproduce it, and
what an attacker could do. You should get an answer within a week.

## What Free-Context protects, and what it does not

**The sandbox limits files and network where the system allows it.** `ctx_execute` runs scripts
in a subprocess with a time limit, an output cap (20 MB per stream) and an environment stripped
of secrets (only an allowlist of variables such as `PATH` is passed). On top of that, the code
sees only its temporary folder and the project folder, and has no network, unless
`sandbox.json` allows it:

- Linux with bubblewrap (`bwrap`): every language, in its own namespaces.
- macOS: every language, through `sandbox-exec` (tested by the CI on a macOS runner).
- Elsewhere, JavaScript and TypeScript only, through Node's permission model (Node 25 or newer
  for the network). Node itself warns that this model does not stop malicious code.
- Python, shell and PowerShell on Windows: not isolated yet. The processes a script leaves behind
  are stopped about a second after it ends.
- On a server, `"isolation": "docker"` runs every script in a throwaway container instead
  (no capabilities, read-only system, at most 1,024 processes and 4 GB of memory).

The project is fixed by Free-Context (`CLAUDE_PROJECT_DIR`, or the folder the agent started it
in), never by the agent: a `cwd` outside it is refused, even through a symbolic link, and a
project that is a disk root or the home folder is not opened. `ctx_index` and the code tools only
read inside the project. With bubblewrap, on macOS and with Docker, `.git`, `.claude` and
`.free-context` stay read-only inside the sandbox, because what they hold (git hooks, agent
settings, team rules) later runs outside it. Node's permission model cannot leave out a subfolder:
there, a script can change them. In every mode, one of these folders that a script creates is
removed after it ran, and the code tools do not run git on a repository whose own configuration
starts programs. With
bubblewrap and on macOS, a script runs with lower limits (processes, file size, and memory
except for Node), and every process it started is stopped at the end, even one that left its
process group. On macOS, it cannot open apps (`open`), send Apple Events or read the clipboard.

`test/escape.test.ts` tries to get out in each isolated language: reading a file outside by its
path, through `../` and through a symbolic link, writing outside, a child process that reads,
and a request to a local server; and the cases of the pentest of 2026-12-21: a `cwd` or path
outside the project, a planted git hook, a process that outlives the run, a nested user
namespace, opening an app on macOS. Each attempt is first run without isolation to prove it
works, where it can, then must fail with it. The CI runs it on Linux (bubblewrap) and macOS.

`free-context doctor` shows what applies on your machine. Treat what the agent runs there like
what it runs in its own shell until doctor shows full isolation.

**Protect rules are a seatbelt, not a lock.** They catch common mistakes (`rm -rf ~`, a forced
push, reading `.env`) with regular expressions and glob patterns. A determined script can avoid
them, for example by building the command or the file name at run time: they test the text of a
script, whatever its language, not what it does.

**What is designed to resist attacks:**

- `ctx_fetch_and_index` and each page of `ctx_crawl` refuse private, loopback, link-local and
  multicast addresses, and those of the networks this machine's cards are on, check each redirect, honour `robots.txt`, and limit time (20 s) and size (5
  MB). The connection is made to the address that was checked, so a DNS answer that changes in
  between (DNS rebinding) cannot redirect it.
- Browser rendering (team server, off by default) runs the site's scripts in a headless browser:
  every connection they make (redirects and WebSockets included) goes through a local proxy that
  applies the same address check and connects to the address it checked; service workers,
  downloads and pop-ups are refused.
- The gateway only listens beyond this machine when accounts are required. Tokens are stored as
  SHA-256 hashes and removed before the request is forwarded. API keys are never stored. A web
  page cannot use it: requests with an `Origin` or without a JSON body are refused, and on this
  machine the `Host` must be this machine (against DNS rebinding).
- The dashboard only listens beyond this machine with a token, compared in constant time, and sends
  a strict Content Security Policy. Without a token it only answers requests whose `Host` is this
  machine (against DNS rebinding). Every change needs a write key generated at each start and only
  embedded in its own page, and JSON bodies (against CSRF). Settings files are validated before they
  are written. A team server's own dashboard is off by default; when on, each member signs in with
  their own token, and the server checks their role at every request. On a light client, the
  dashboard needs a sign-in too: the link the command opens works once.
- The shared team server (`serve --http`) refuses every request without a valid team token and never
  runs code: commands always run on the developer's machine. Personal notes are filed per member.
  Light clients send it their command outputs and hook events, and what was indexed while it was
  away, so it speaks plain HTTP only on a trusted network: put it behind HTTPS otherwise. The client
  keeps its token in `client.json` (readable by its user only on Linux and macOS). Its administration
  can be kept to the local network, and the text each account indexes is limited:
  [docs/team-server.md](docs/team-server.md#limits-of-remote-access).
- Memory notes that look like secrets are refused.
- No telemetry: a test fails if code outside the folders that need it (gateway, dashboard, web
  fetching, semantic search, team server, light client, skill repositories) and the updater can open a network
  connection. Semantic search downloads its model once. The updater reads GitHub: every five minutes
  a public file that says which version is the newest ([docs/install.md](docs/install.md#updates)),
  and the releases. It sends nothing about you.
- A skill from a repository is an order given to the agent. It is installed only once you have seen its
  text; an update installs by itself only from a repository verified by the project or by you (or if
  you ask for it), three days after it was seen, and never when it brings a script, a site, a package
  or hidden characters. These checks read the text and cannot judge an instruction: see
  [docs/skills.md](docs/skills.md#updates).
- Dev mode ([docs/development.md](docs/development.md#finding-a-bug-dev-mode)), off by default, writes
  a detailed log on this machine only, for its user alone, with the secrets of known shapes masked.

## Release integrity

What an update or an install script relies on today:

- Binaries are built by the public release workflow of this repository, from the tag's source,
  not on a developer's machine. The actions it uses are pinned to a commit.
- From v0.7.0, each binary has a signed attestation of the workflow run that built it. To
  check one: `gh attestation verify <file> --repo Capitaine-steeve78/free-context`. Updates and
  install scripts do not check it themselves.
- They are downloaded over HTTPS from the GitHub release, and checked against the SHA-256 digest
  GitHub computes for each file (the install scripts read it in `docs/updates.json`). A binary that
  does not match is not installed.
- Release tags (`v*`) are protected: they cannot be moved or deleted. From v0.7.0, a release has
  all its files before it is published, and nothing changes them afterwards.

Releases are not signed with a separate key held by a person: trust rests on this GitHub repository and its
release workflow. This choice will be looked at again if the project grows.
