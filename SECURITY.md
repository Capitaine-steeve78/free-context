🇫🇷 [Version française](translation/fr/SECURITY.md)

# Security policy

## Reporting a vulnerability

Please do not open a public issue. Use GitHub's private reporting instead: the repository's
**Security** tab, then **Report a vulnerability**. Say what is affected, how to reproduce it, and
what an attacker could do. You should get an answer within a week.

## What Free-Context protects, and what it does not

**The sandbox is not a security boundary.** `ctx_execute` runs scripts as your user, in a
subprocess with a time limit, an output cap (20 MB per stream) and an environment stripped of secrets (only
an allowlist of variables such as `PATH` is passed). It does not stop a script from reading your
files, writing outside its folder or using the network. Treat what the agent runs there exactly
like what it runs in its own shell.

**Protect rules are a seatbelt, not a lock.** They catch common mistakes (`rm -rf ~`, a forced
push, reading `.env`) with regular expressions and glob patterns. A determined script can avoid
them, for example by building the command at run time.

**What is designed to resist attacks:**

- `ctx_fetch_and_index` refuses private, loopback, link-local and multicast addresses, checks
  each redirect, honours `robots.txt`, and limits time (20 s) and size (5 MB). Known gap: a DNS
  answer can change between the check and the connection (DNS rebinding).
- The gateway only listens beyond this machine when accounts are required. Tokens are stored as
  SHA-256 hashes and removed before the request is forwarded. API keys are never stored.
- The dashboard only listens beyond this machine with a token, compared in constant time, and
  sends a strict Content Security Policy. Without a token it only answers requests whose `Host`
  is this machine (against DNS rebinding). Every change needs a write key generated at each start
  and only embedded in its own page, and JSON bodies (against CSRF). Settings files are validated
  before they are written.
- The shared team server (`serve --http`) refuses every request without a valid team token and
  never runs code: commands always run on the developer's machine. Personal notes are filed per
  member. Light clients send it their command outputs and hook events, so it speaks plain HTTP
  only on a trusted network: put it behind HTTPS otherwise. The client keeps its token in
  `client.json` (readable by its user only on Linux and macOS).
- Memory notes that look like secrets are refused.
- No telemetry: a test fails if code outside the gateway, dashboard, web fetching and semantic
  search folders can open a network connection.
