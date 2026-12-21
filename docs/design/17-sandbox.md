🇫🇷 [Version française](../../translation/fr/docs/design/17-sandbox.md)

# Idea 17: an isolated sandbox

## Goal
Code run by `ctx_execute` sees only its temporary folder and the project folder, and has no
network, unless the user allows it. Maintainer's decision: network blocked by default, access
limited to the project folder.

## Settings
`sandbox.json` in the data folder, read at each run (dashboard settings, or by hand):
`{ "network": false, "isolation": "auto" }`. `"isolation": "off"` goes back to a plain
subprocess.

## What each system offers (checked in the current docs, December 2026)
- **Linux: bubblewrap (`bwrap`).** New mount, PID, IPC and network namespaces; system folders
  read-only, the two folders read-write, an empty `/tmp`. Needs unprivileged user namespaces:
  Ubuntu 24.04's AppArmor rule can forbid them, so Free-Context tries `bwrap` once and falls
  back when it fails. Source: github.com/containers/bubblewrap.
- **JavaScript and TypeScript, every system: Node's permission model** (stable since Node 23.5;
  `--allow-net` since Node 25). Node warns that it "does not protect against malicious code":
  symbolic links are followed. Source: nodejs.org/api/permissions.html.
- **macOS: `sandbox-exec`**, deprecated by Apple but still working, with a profile that denies
  the network and writes outside the two folders.
- **Windows:** limiting a process (restricted token, AppContainer, low integrity) needs native
  code (`CreateProcessAsUser`), and a firewall rule per program needs admin rights. Nothing
  usable from a plain CLI: Python, shell and PowerShell stay unisolated there for now.
- **Docker** (servers): `--network none` and the project as the only volume; one image per
  language.

## Steps
1. **Done.** `src/core/isolation.ts`: settings, bubblewrap on Linux, Node permissions for
   JavaScript/TypeScript elsewhere; `free-context doctor` says what applies. Tested on
   Windows (JavaScript cannot read outside the project nor reach the network); the CI installs
   bubblewrap on Linux to test every language.
2. **Done.** macOS: a `sandbox-exec` profile per run: no network, writes only in the two
   folders, no reading the content of user files elsewhere (`/Users`, other disks, temporary
   folders). Not tried on a Mac yet: the CI now has one, which runs the same tests.
3. **Done.** Docker as an option for servers: `"isolation": "docker"` runs each script in a
   throwaway container (`--network none`, the two folders mounted at the same path, the user's
   own ids, `timeout` inside so it stops even if the client is killed). Images per language,
   replaceable with `"images": { "python": "..." }`. Linux and macOS hosts only. Tested by the
   Linux CI, not on this PC (no Docker here).
4. **Done.** On timeout, the whole process tree stops (process group on Unix, `taskkill /T` on
   Windows), not only the main process.

## Limits
- The project folder is the folder of `cwd`, or the folder the agent started Free-Context in.
  If that is your home folder, the code sees all of it.
- On Windows only JavaScript and TypeScript are limited.
