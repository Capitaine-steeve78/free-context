#!/bin/sh
# Free-Context installer for Linux and macOS (and Git Bash on Windows).
#
#   curl -fsSL https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.sh | sh
#   curl -fsSL .../install.sh | sh -s -- --server     # a team server: no agent setup
#   curl -fsSL .../install.sh | sh -s -- --connect http://server:8789 --token fc_...
#                                                      # a light client of a team server
#
# It asks two questions, each answered by an option or a variable instead:
#   - how to use it: everything on this machine (default), a team server only (--server), or a
#     light client of a team server (--connect). FREE_CONTEXT_MODE=all|server|client; for a
#     client, FREE_CONTEXT_SERVER and FREE_CONTEXT_TOKEN give the server and the token.
#   - what to install: the latest release (default), the latest pre-release, or the main branch.
#     FREE_CONTEXT_CHANNEL=stable|prerelease|main.
# With no terminal, the defaults apply (the newest pre-release when there is no full release yet).
#
# On Linux with systemd, a team server install also asks whether to run it as a service
# (FREE_CONTEXT_SERVICE=yes|no answers ahead): its own user without root rights, started at boot,
# restarted after a crash and after an update. Remove it with:
#   curl -fsSL .../install.sh | sh -s -- --uninstall-service
# FREE_CONTEXT_BINARY=<file> installs that binary instead of downloading one (tests).
#
# Where Free-Context comes from, first that works:
#   1. the standalone binary of the latest GitHub release for this system, which needs nothing
#      else; it goes to ~/.local/bin (or $FREE_CONTEXT_BIN_DIR);
#   2. with Node.js 24+ and npm: the prebuilt archive of the latest release;
#   3. the source of the latest release, or of the main branch if there is no release;
#   4. git clone, which uses your own git credentials (useful for a private repository).
# Set GITHUB_TOKEN to download from a private repository without git.
set -eu

REPO="Capitaine-steeve78/free-context"
SERVER=0
[ "${1:-}" = "--server" ] && SERVER=1 && shift

fail() { printf 'Error: %s\n' "$1" >&2; exit 1; }
step() { printf '==> %s\n' "$1"; }

# --- The team server as a systemd service ---
SERVICE_USER=free-context
SERVICE_HOME=/var/lib/free-context
# The binary lives in the service user's home: the server can then update itself without root.
SERVICE_BIN=$SERVICE_HOME/bin/free-context
UNITS=/etc/systemd/system
# Root rights for creating the user and the units only: sudo when not root already.
as_root() { if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi; }
as_service() { as_root env HOME="$SERVICE_HOME" setpriv --reuid="$SERVICE_USER" --regid="$SERVICE_USER" --init-groups "$@"; }

install_service() {
	step "Creating the $SERVICE_USER user and its service"
	id "$SERVICE_USER" >/dev/null 2>&1 ||
		as_root useradd --system --home-dir "$SERVICE_HOME" --create-home --shell /usr/sbin/nologin "$SERVICE_USER"
	as_root install -d -o "$SERVICE_USER" -g "$SERVICE_USER" -m 750 "$SERVICE_HOME" "$SERVICE_HOME/bin"
	as_root install -o "$SERVICE_USER" -g "$SERVICE_USER" -m 755 "$1" "$SERVICE_BIN"
	# Its settings, in its own data folder: reached from elsewhere, same update channel.
	as_service "$SERVICE_BIN" remote on
	as_service "$SERVICE_BIN" update channel "$CHANNEL" >/dev/null
	tty_in as_service "$SERVICE_BIN" embeddings
	# A dashboard token that stays the same across restarts, readable by the service only.
	if ! as_root test -f "$SERVICE_HOME/dashboard.env"; then
		token=$(od -An -N18 -tx1 /dev/urandom | tr -d ' \n')
		printf 'FREE_CONTEXT_DASHBOARD_TOKEN=%s\n' "$token" | as_root tee "$SERVICE_HOME/dashboard.env" >/dev/null
		as_root chown "$SERVICE_USER:$SERVICE_USER" "$SERVICE_HOME/dashboard.env"
		as_root chmod 600 "$SERVICE_HOME/dashboard.env"
	fi
	as_root tee "$UNITS/free-context.service" >/dev/null <<UNIT
[Unit]
Description=Free-Context team server
After=network-online.target
Wants=network-online.target

[Service]
User=$SERVICE_USER
Group=$SERVICE_USER
Environment=HOME=$SERVICE_HOME
EnvironmentFile=$SERVICE_HOME/dashboard.env
ExecStart=$SERVICE_BIN server --host 0.0.0.0
Restart=on-failure
RestartSec=5
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ReadWritePaths=$SERVICE_HOME

[Install]
WantedBy=multi-user.target
UNIT
	# A new binary (an update, from the server itself or from here) restarts the server.
	as_root tee "$UNITS/free-context-restart.path" >/dev/null <<UNIT
[Unit]
Description=Restart Free-Context when its binary changes

[Path]
PathChanged=$SERVICE_BIN

[Install]
WantedBy=multi-user.target
UNIT
	as_root tee "$UNITS/free-context-restart.service" >/dev/null <<UNIT
[Unit]
Description=Restart Free-Context after an update

[Service]
Type=oneshot
ExecStart=/bin/systemctl try-restart free-context.service
UNIT
	as_root systemctl daemon-reload
	as_root systemctl enable --now free-context.service free-context-restart.path
	step "Free-Context runs as a service. The first admin token is in: sudo journalctl -u free-context"
	step "Dashboard token: sudo cat $SERVICE_HOME/dashboard.env"
	step "Team accounts: sudo -u $SERVICE_USER -H $SERVICE_BIN team add <name>"
}

uninstall_service() {
	step "Removing the Free-Context service"
	as_root systemctl disable --now free-context.service free-context-restart.path 2>/dev/null || true
	as_root rm -f "$UNITS/free-context.service" "$UNITS/free-context-restart.path" "$UNITS/free-context-restart.service"
	as_root systemctl daemon-reload
	# The data (accounts, index, settings) is kept: the user goes, its folder stays.
	id "$SERVICE_USER" >/dev/null 2>&1 && as_root userdel "$SERVICE_USER"
	step "Done. Its data is still in $SERVICE_HOME: delete that folder to remove it too."
}
if [ "${1:-}" = "--uninstall-service" ]; then
	uninstall_service
	exit 0
fi

command -v curl >/dev/null 2>&1 || fail "curl is required."

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# curl with the token when there is one. Fails (non-zero) on any HTTP error.
fetch() {
	if [ -n "${GITHUB_TOKEN:-}" ]; then
		curl -fsSL -H "Authorization: Bearer $GITHUB_TOKEN" "$@"
	else
		curl -fsSL "$@"
	fi
}

# The standalone binary: downloads it to $BIN_DIR. Fails when the release has none for this system.
install_binary() {
	# The names given by .github/workflows/release.yml.
	case "$(uname -s)-$(uname -m)" in
		Linux-x86_64) name=free-context-linux-x64 ;;
		Linux-aarch64 | Linux-arm64) name=free-context-linux-arm64 ;;
		Darwin-arm64) name=free-context-macos-arm64 ;;
		*) return 1 ;;
	esac
	if [ -n "${FREE_CONTEXT_BINARY:-}" ]; then
		cp "$FREE_CONTEXT_BINARY" "$WORK/free-context"
	else
		fetch -o "$WORK/free-context" "$DOWNLOAD/$name" 2>/dev/null || return 1
		expected=$(expected_sha256 "$name")
	[ -n "$expected" ] || fail "no SHA-256 published for $name: nothing was installed."
	[ "$(file_sha256 "$WORK/free-context")" = "$expected" ] ||
		fail "the downloaded $name does not match its published SHA-256: nothing was installed."
	fi
	step "Installing the standalone binary in $BIN_DIR"
	mkdir -p "$BIN_DIR"
	chmod +x "$WORK/free-context"
	# mv replaces the name only: a free-context still running keeps its old file until it stops.
	mv -f "$WORK/free-context" "$BIN_DIR/free-context"
	case ":$PATH:" in
		*":$BIN_DIR:"*) ;;
		*) printf 'Note: add %s to your PATH to type free-context anywhere.\n' "$BIN_DIR" ;;
	esac
}

# The SHA-256 the release publishes for a file: the digest GitHub computes for it, or else the
# .sha256 file next to it (releases before GitHub gave digests, or the API out of reach).
expected_sha256() {
	sum=
	[ -n "$TAG" ] && sum=$(fetch "$API/tags/$TAG" 2>/dev/null | tr ',' '\n' |
		awk -v name="\"name\":\"$1\"" '/"name":"/ { hit = index($0, name) > 0 }
			hit && /"digest":"sha256:/ { sub(/.*sha256:/, ""); sub(/".*/, ""); print; exit }')
	[ -n "$sum" ] || sum=$(fetch "$DOWNLOAD/$1.sha256" 2>/dev/null | awk '{ print $1; exit }')
	printf '%s' "$sum" | tr 'A-F' 'a-f'
}
file_sha256() {
	if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | awk '{ print $1 }'
}

# Without a binary: npm installs the release archive, or the source it builds.
install_with_npm() {
	command -v node >/dev/null 2>&1 || fail "no binary to download: Node.js 24 or newer is required to build Free-Context: https://nodejs.org"
	command -v npm >/dev/null 2>&1 || fail "npm is required (it comes with Node.js)."
	NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
	[ "$NODE_MAJOR" -ge 24 ] || fail "Node.js 24 or newer is required (found $(node -v))."
	if [ "$CHANNEL" != main ] && fetch -o "$WORK/free-context.tgz" "$DOWNLOAD/free-context.tgz" 2>/dev/null; then
		PACKAGE="$WORK/free-context.tgz"
		step "Using the prebuilt archive of the latest release"
	else
		# The tag of the chosen release, or main.
		REF=${TAG:-main}
		step "No prebuilt archive: building from source ($REF)"
		mkdir "$WORK/src"
		if fetch -o "$WORK/source.tgz" "https://api.github.com/repos/$REPO/tarball/$REF" 2>/dev/null; then
			tar -xzf "$WORK/source.tgz" -C "$WORK/src" --strip-components=1
		elif command -v git >/dev/null 2>&1 &&
			git clone --quiet --depth 1 --branch "$REF" "https://github.com/$REPO.git" "$WORK/src" 2>/dev/null; then
			:
		else
			fail "cannot download $REPO. If the repository is private, either set GITHUB_TOKEN
(a token that can read it) or make sure 'git clone https://github.com/$REPO.git' works."
		fi
		step "Building"
		(cd "$WORK/src" && npm install --silent --no-audit --no-fund && npm pack --silent --pack-destination "$WORK" >/dev/null) ||
			fail "the build failed (see the messages above)."
		PACKAGE=$(ls "$WORK"/free-context-*.tgz)
	fi
	step "Installing the free-context command"
	npm install -g --silent --no-audit --no-fund "$PACKAGE" ||
		fail "npm could not install globally. On Linux, try with sudo or set an npm prefix you own."
}

BIN_DIR=${FREE_CONTEXT_BIN_DIR:-$HOME/.local/bin}

# With "curl | sh" the script itself is on stdin: questions are read from the terminal instead.
# No terminal (CI, scripts): nothing is asked and the defaults apply.
tty_in() {
	if [ -t 1 ] && (: </dev/tty) 2>/dev/null; then "$@" </dev/tty; else "$@" </dev/null; fi
}
has_tty() { [ -t 1 ] && (: </dev/tty) 2>/dev/null; }

MODE=${FREE_CONTEXT_MODE:-}
[ "$SERVER" -eq 1 ] && MODE=server
case " $* " in *" --connect "*) MODE=connected ;; esac
if [ -z "$MODE" ] && has_tty; then
	printf 'How will you use Free-Context?
  1. everything on this machine: plugged into your agents (default)
  2. a team server only: no agent setup here
  3. a light client of a team server (its address and your token are asked next)
Your choice [1]: '
	read -r answer </dev/tty || answer=
	case "$answer" in 2) MODE=server ;; 3) MODE=client ;; *) MODE=all ;; esac
fi
MODE=${MODE:-all}
case "$MODE" in all | server | client | connected) ;; *) fail "FREE_CONTEXT_MODE must be all, server or client." ;; esac
if [ "$MODE" = client ]; then
	TEAM_SERVER=${FREE_CONTEXT_SERVER:-}
	TEAM_TOKEN=${FREE_CONTEXT_TOKEN:-}
	if [ -z "$TEAM_SERVER" ] && has_tty; then
		printf 'Team server address (http://<server>:8789): '
		read -r TEAM_SERVER </dev/tty || TEAM_SERVER=
	fi
	if [ -z "$TEAM_TOKEN" ] && has_tty; then
		printf 'Your team token (fc_..., not shown): '
		stty -echo </dev/tty 2>/dev/null || true
		read -r TEAM_TOKEN </dev/tty || TEAM_TOKEN=
		stty echo </dev/tty 2>/dev/null || true
		printf '\n'
	fi
	[ -n "$TEAM_SERVER" ] && [ -n "$TEAM_TOKEN" ] ||
		fail "a light client needs the server and a token: FREE_CONTEXT_SERVER and FREE_CONTEXT_TOKEN."
fi

CHANNEL=${FREE_CONTEXT_CHANNEL:-}
if [ -z "$CHANNEL" ] && has_tty; then
	printf 'What to install?\n  1. the latest release (default)\n  2. the latest pre-release\n  3. the main branch (built from source, needs Node.js 24+)\nYour choice [1]: '
	read -r answer </dev/tty || answer=
	case "$answer" in 2) CHANNEL=prerelease ;; 3) CHANNEL=main ;; *) CHANNEL=stable ;; esac
fi
CHANNEL=${CHANNEL:-stable}

# The highest version tag (v1.2.3) in a GitHub API answer, whatever GitHub's order, empty when
# there is none or the API is out of reach. Other releases hold files Free-Context downloads, such
# as its embedding model. Sorted by numbers, a final version after its test ones (-dev001).
release_tag() {
	# The API answers on one line: one field per line first.
	fetch "$1" 2>/dev/null | tr ',' '\n' | sed -n 's/.*"tag_name": *"\(v[0-9][^"]*\)".*/\1/p' |
		awk '{ t = substr($0, 2); n = split(t, p, /[.-]/); d = p[4]; gsub(/[^0-9]/, "", d)
			printf "%d %d %d %d %d %s\n", p[1], p[2], p[3], (n > 3 ? 0 : 1), d, $0 }' |
		sort -n -k1,1 -k2,2 -k3,3 -k4,4 -k5,5 | tail -n 1 | cut -d' ' -f6
}
API="https://api.github.com/repos/$REPO/releases"
case "$CHANNEL" in
	# releases/latest skips pre-releases; with none, the newest pre-release.
	stable) TAG=$(release_tag "$API/latest"); [ -n "$TAG" ] || TAG=$(release_tag "$API?per_page=30") ;;
	prerelease) TAG=$(release_tag "$API?per_page=30") ;; # the newest, pre-releases included
	main) TAG= ;;
	*) fail "FREE_CONTEXT_CHANNEL must be stable, prerelease or main." ;;
esac
if [ -n "$TAG" ]; then
	step "Installing $TAG"
	DOWNLOAD="https://github.com/$REPO/releases/download/$TAG"
else
	# API out of reach (rate limit): GitHub's own link to the latest full release.
	[ "$CHANNEL" = main ] && step "Installing the main branch"
	DOWNLOAD="https://github.com/$REPO/releases/latest/download"
fi
if [ "$CHANNEL" != main ] && install_binary; then
	FC="$BIN_DIR/free-context"
else
	install_with_npm
	FC=free-context
fi

# The daily update follows the same channel.
"$FC" update channel "$CHANNEL" >/dev/null 2>&1 || true

if [ "$MODE" = server ]; then
	SERVICE=${FREE_CONTEXT_SERVICE:-}
	# Linux with systemd running, and the standalone binary (it updates itself).
	if [ "$(uname -s)" = Linux ] && [ -d /run/systemd/system ] && [ "$FC" != free-context ]; then
		if [ -z "$SERVICE" ] && has_tty; then
			printf 'Run the team server as a systemd service (its own user, started at boot)? [Y/n]: '
			read -r answer </dev/tty || answer=
			case "$answer" in n | N | no) SERVICE=no ;; *) SERVICE=yes ;; esac
		fi
	else
		SERVICE=no
	fi
	if [ "$SERVICE" = yes ]; then
		install_service "$FC"
	else
		# A "server only" install is meant to be reached from elsewhere (Claude.ai, mobile).
		"$FC" remote on
		tty_in "$FC" embeddings
		step "Done. Start the team server with: free-context server --host 0.0.0.0"
	fi
else
	step "Plugging Free-Context into your agents"
	if [ "$MODE" = client ]; then
		tty_in "$FC" install --connect "$TEAM_SERVER" --token "$TEAM_TOKEN" "$@"
	else
		tty_in "$FC" install "$@"
	fi
fi
