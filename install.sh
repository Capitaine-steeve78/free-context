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
#     FREE_CONTEXT_CHANNEL=stable|prerelease|main, or a version to build from its source (v0.7.0).
# With no terminal, the defaults apply (the newest pre-release when there is no full release yet).
#
# On Linux with systemd, a team server install also asks whether to run it as a service
# (FREE_CONTEXT_SERVICE=yes|no answers ahead): its own user without root rights, started at boot,
# restarted after a crash and after an update. It then asks who may reach it: this machine only
# (default), the network over HTTPS, or the network over plain HTTP. FREE_CONTEXT_HOST (127.0.0.1 or
# 0.0.0.0), FREE_CONTEXT_TLS_CERT and FREE_CONTEXT_TLS_KEY answer ahead. The answer is kept in
# /etc/free-context/server.env: a later install follows it. Remove the service with:
#   curl -fsSL .../install.sh | sh -s -- --uninstall-service
# It asks whether to keep the server's data (default) or to delete it too: FREE_CONTEXT_DELETE_DATA=yes|no
# answers ahead.
# FREE_CONTEXT_BINARY=<file> installs that binary instead of downloading one (tests).
#
# Where Free-Context comes from, first that works:
#   1. the standalone binary of the latest GitHub release for this system, which needs nothing
#      else; it goes to ~/.local/bin (or $FREE_CONTEXT_BIN_DIR);
#   2. with Node.js 24+ and npm: the source of that release, or of the main branch;
#   3. git clone, which uses your own git credentials (useful for a private repository).
# Set GITHUB_TOKEN to download from a private repository without git.
set -eu

# Everything is in one function, called on the last line: a download cut halfway runs nothing.
main() {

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
# Its settings (address, certificate): root's, read by systemd.
SERVICE_CONF=/etc/free-context
SERVICE_ENV=$SERVICE_CONF/server.env
UNITS=/etc/systemd/system
# The command of the service for every user of the machine, and what tells it from another program.
COMMAND=/usr/local/bin/free-context
COMMAND_MARK="# Added by the Free-Context installer for its service."
# Root rights for the user, the units and /etc only: sudo when not root already. Nothing is written
# as root inside $SERVICE_HOME, where the service could put links to other places.
as_root() { if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi; }
as_service() { as_root env HOME="$SERVICE_HOME" setpriv --reuid="$SERVICE_USER" --regid="$SERVICE_USER" --init-groups "$@"; }

has_tty() { [ -t 1 ] && (: </dev/tty) 2>/dev/null; }

# A setting of the service: the one of $SERVICE_ENV.
service_setting() { as_root sed -n "s/^$1=//p" "$SERVICE_ENV" 2>/dev/null | tail -n 1; }
# An option of the command line in the service's unit (installs before 0.7.0 kept them there).
unit_option() { sed -n "s/^ExecStart=.* --$1 \([^ ]*\).*/\1/p" "$UNITS/free-context.service" 2>/dev/null; }

# Who may reach the service: sets HOST, CERT and KEY from the variables, else what the last
# install kept, else the question, else this machine only.
choose_access() {
	HOST=${FREE_CONTEXT_HOST:-} CERT=${FREE_CONTEXT_TLS_CERT:-} KEY=${FREE_CONTEXT_TLS_KEY:-}
	if [ -z "$HOST$CERT$KEY" ]; then
		if as_root test -f "$SERVICE_ENV"; then
			HOST=$(service_setting FREE_CONTEXT_HOST)
			CERT=$(service_setting FREE_CONTEXT_TLS_CERT)
			KEY=$(service_setting FREE_CONTEXT_TLS_KEY)
		elif [ -f "$UNITS/free-context.service" ]; then
			HOST=$(unit_option host) CERT=$(unit_option tls-cert) KEY=$(unit_option tls-key)
		elif has_tty; then
			printf 'Who may reach the team server?
  1. this machine only (default), for example behind a reverse proxy with HTTPS
  2. the network, over HTTPS: the files of a certificate and of its key are asked next
  3. the network, over plain HTTP: tokens and command outputs can be read on the way
Your choice [1]: '
			read -r answer </dev/tty || answer=
			case "$answer" in
				2)
					HOST=0.0.0.0
					printf 'Certificate file (full path): '
					read -r CERT </dev/tty || CERT=
					printf 'Key file (full path): '
					read -r KEY </dev/tty || KEY=
					[ -n "$CERT" ] || fail "HTTPS needs a certificate and its key: the service was not installed."
					;;
				3) HOST=0.0.0.0 ;;
			esac
		fi
	fi
	HOST=${HOST:-127.0.0.1}
	[ -n "$CERT$KEY" ] || return 0
	for file in "$CERT" "$KEY"; do
		case "$file" in /*) ;; *) fail "HTTPS needs the full path of both the certificate and its key." ;; esac
		as_service test -r "$file" ||
			fail "the $SERVICE_USER user cannot read $file: give it the right to, then run this again."
	done
}

install_service() {
	step "Creating the $SERVICE_USER user and its service"
	id "$SERVICE_USER" >/dev/null 2>&1 ||
		as_root useradd --system --home-dir "$SERVICE_HOME" --create-home --shell /usr/sbin/nologin "$SERVICE_USER"
	as_root install -d -m 750 "$SERVICE_HOME"
	# Kept by an uninstall, which gave it to root: back to the service, whose number may be new.
	[ "$(as_root stat -c %U "$SERVICE_HOME")" = "$SERVICE_USER" ] ||
		as_root chown -Rh "$SERVICE_USER:$SERVICE_USER" "$SERVICE_HOME"
	choose_access
	as_service sh -c 'umask 022; mkdir -p "${1%/*}" && cat >"$1.new" && chmod 755 "$1.new" && mv -f "$1.new" "$1"' sh "$SERVICE_BIN" <"$1"
	# Its settings, in its own data folder: reached from elsewhere, same update channel.
	as_service "$SERVICE_BIN" remote on
	as_service "$SERVICE_BIN" update channel "$CHANNEL" >/dev/null
	tty_in as_service "$SERVICE_BIN" embeddings
	# The lines added by hand are kept (not the dashboard token of installs before 0.7.0, no longer used).
	others=$(as_root cat "$SERVICE_ENV" 2>/dev/null | grep -vE '^FREE_CONTEXT_(DASHBOARD_TOKEN|HOST|TLS_CERT|TLS_KEY)=') || others=
	as_root install -d -m 755 "$SERVICE_CONF"
	{
		printf 'FREE_CONTEXT_HOST=%s\n' "$HOST"
		[ -z "$CERT" ] || printf 'FREE_CONTEXT_TLS_CERT=%s\nFREE_CONTEXT_TLS_KEY=%s\n' "$CERT" "$KEY"
		[ -z "$others" ] || printf '%s\n' "$others"
	} | as_root sh -c 'umask 077; cat >"$1"' sh "$SERVICE_ENV"
	as_root tee "$UNITS/free-context.service" >/dev/null <<UNIT
[Unit]
Description=Free-Context team server
After=network-online.target
Wants=network-online.target

[Service]
User=$SERVICE_USER
Group=$SERVICE_USER
Environment=HOME=$SERVICE_HOME
EnvironmentFile=$SERVICE_ENV
ExecStart=$SERVICE_BIN server --host \${FREE_CONTEXT_HOST}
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
	# After many restarts in a few seconds, systemd refuses the next one: not here. (Unknown yet: no counter.)
	as_root systemctl reset-failed free-context.service 2>/dev/null || true
	as_root systemctl enable --now free-context.service free-context-restart.path
	# Already running before this install: with the new settings from now on.
	as_root systemctl restart free-context.service
	as_service rm -f "$SERVICE_HOME/dashboard.env"
	step "Free-Context runs as a service."
	case "$HOST$CERT" in
		127.0.0.1* | localhost* | ::1*) step "Only this machine can reach it." ;;
		*/*) step "The network can reach it, over HTTPS." ;;
		*) step "Warning: the network can reach it over plain HTTP: tokens and command outputs can be read on the way." ;;
	esac
	step "To change who can reach it: edit $SERVICE_ENV, then sudo systemctl restart free-context (see docs/team-server.md)."
	step "On a new server, the first admin token is in (read it, then delete it): sudo cat $SERVICE_HOME/.local/share/free-context/first-admin-token.txt"
	if install_command; then
		drop_own_copy "$1"
		step "Team accounts: free-context team add <name>"
	else
		step "Team accounts: sudo -u $SERVICE_USER -H $SERVICE_BIN team add <name>"
	fi
}

# "free-context ..." for everyone, acting on the server's own data. A script of root, not a link: the
# service can replace its own binary, which must then never run as another user. Fails when another
# program has the name.
install_command() {
	if [ -e "$COMMAND" ] && ! grep -qF "$COMMAND_MARK" "$COMMAND"; then
		step "Note: $COMMAND is another program, left alone. For the server, use: sudo -u $SERVICE_USER -H $SERVICE_BIN"
		return 1
	fi
	as_root install -d -m 755 "${COMMAND%/*}"
	as_root sh -c 'umask 022; cat >"$1.new" && chmod 755 "$1.new" && mv -f "$1.new" "$1"' sh "$COMMAND" <<SCRIPT
#!/bin/sh
$COMMAND_MARK
cd / # the service cannot read the folders of the users
if command -v sudo >/dev/null 2>&1; then exec sudo -u $SERVICE_USER -H $SERVICE_BIN "\$@"; fi
exec env HOME=$SERVICE_HOME setpriv --reuid=$SERVICE_USER --regid=$SERVICE_USER --init-groups $SERVICE_BIN "\$@"
SCRIPT
	step "free-context now works for every user who may use sudo, and acts on the team server."
}

# The copy just installed for this user ($1) would be found before the server's command, and work on
# its own empty data. Kept when an agent uses it.
drop_own_copy() {
	if grep -qs free-context "$HOME/.claude.json" "$HOME/.claude/settings.json" "$HOME/.openclaw/openclaw.json"; then
		step "Note: your agent uses your own free-context ($1), so it is kept. For the server, type $COMMAND."
	else
		rm -f "$1"
	fi
}

uninstall_service() {
	delete=${FREE_CONTEXT_DELETE_DATA:-}
	if [ -z "$delete" ] && has_tty; then
		printf 'What should be removed?
  1. the service only: its data stays, for a later install (default)
  2. everything: its data too (team accounts, index, memory notes, skills, settings), in
     %s
     %s
Your choice [1]: ' "$SERVICE_HOME" "$SERVICE_CONF"
		read -r answer </dev/tty || fail "no answer: nothing was removed."
		case "$answer" in
			"" | 1) ;;
			2)
				printf 'These folders are deleted whole, for good. Type "yes" to delete everything: '
				read -r delete </dev/tty || delete=
				[ "$delete" = yes ] || fail "not confirmed: nothing was removed."
				;;
			*) fail "unknown choice: nothing was removed." ;;
		esac
	fi
	case "$delete" in "" | yes | no) ;; *) fail "FREE_CONTEXT_DELETE_DATA must be yes or no." ;; esac
	step "Removing the Free-Context service"
	as_root systemctl disable --now free-context.service free-context-restart.path 2>/dev/null || true
	as_root rm -f "$UNITS/free-context.service" "$UNITS/free-context-restart.path" "$UNITS/free-context-restart.service"
	as_root systemctl daemon-reload
	if grep -qsF "$COMMAND_MARK" "$COMMAND"; then as_root rm -f "$COMMAND"; fi
	id "$SERVICE_USER" >/dev/null 2>&1 && as_root userdel "$SERVICE_USER"
	if [ "$delete" = yes ]; then
		as_root rm -rf "$SERVICE_HOME" "$SERVICE_CONF"
		step "Done. The service, its data and its settings are deleted."
		return
	fi
	# The data (accounts, index, settings) is kept: the user is gone, its folder stays, given to root so
	# that a later user with the same number cannot read it.
	if as_root test -d "$SERVICE_HOME"; then
		as_root chown root:root "$SERVICE_HOME"
		as_root chmod 700 "$SERVICE_HOME"
		as_root chown -Rh root:root "$SERVICE_HOME"
	fi
	step "Done. Its data is still in $SERVICE_HOME and its settings in $SERVICE_CONF: delete both to remove them too."
}
if [ "${1:-}" = "--uninstall-service" ]; then
	uninstall_service
	exit 0
fi

command -v curl >/dev/null 2>&1 || fail "curl is required."

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# curl with the token when there is one, then without: the repository is public, so an expired token
# must not stop the install. Fails (non-zero) on any HTTP error.
fetch() {
	if [ -n "${GITHUB_TOKEN:-}" ] && curl -fsSL -H "Authorization: Bearer $GITHUB_TOKEN" "$@" 2>/dev/null; then
		return
	fi
	curl -fsSL "$@"
}

# The same for a big file ($1, from $2), with curl's progress bar when the messages go to a terminal.
fetch_big() {
	if [ -t 2 ] && curl -fL -# -o "$1" "$2"; then return; fi
	fetch -o "$1" "$2" 2>/dev/null
}

# Runs a long command that says nothing. In a terminal, the seconds going by show that it still works.
busy() {
	[ -t 2 ] || { "$@"; return; }
	# Ctrl+C does not reach a background loop: it ends with the installer.
	(
		seconds=0
		while kill -0 $$ 2>/dev/null; do
			printf '\r    working... %s s' "$seconds"
			sleep 1
			seconds=$((seconds + 1))
		done
	) >&2 &
	ticker=$!
	status=0
	"$@" || status=$?
	kill "$ticker" 2>/dev/null || true
	wait "$ticker" 2>/dev/null || true
	printf '\r\033[K' >&2
	return "$status"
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
		fetch_big "$WORK/free-context" "$DOWNLOAD/$name" || return 1
		expected=$(announced "$name")
		[ -n "$expected" ] || fail "no SHA-256 published for $name: nothing was installed."
		[ "$(file_sha256 "$WORK/free-context")" = "$expected" ] ||
			fail "the downloaded $name does not match its published SHA-256: nothing was installed."
	fi
	step "Installing the standalone binary in $BIN_DIR"
	mkdir -p "$BIN_DIR"
	chmod +x "$WORK/free-context"
	# mv replaces the name only: a free-context still running keeps its old file until it stops.
	mv -f "$WORK/free-context" "$BIN_DIR/free-context"
}

# So that "free-context" works in the next terminals: one line in the shell's own settings, which
# free-context uninstall finds by its comment and takes out (src/uninstall.ts). Only in a terminal:
# a script is only told.
add_to_path() {
	case ":$PATH:" in *":$BIN_DIR:"*) return ;; esac
	mark="# added by the Free-Context installer"
	line="export PATH=\"$BIN_DIR:\$PATH\" $mark"
	shell=${SHELL:-}
	case "${shell##*/}" in
		bash) file=$HOME/.bashrc ;;
		zsh) file=${ZDOTDIR:-$HOME}/.zshrc ;;
		fish)
			file=${XDG_CONFIG_HOME:-$HOME/.config}/fish/conf.d/free-context.fish
			line="set -gx PATH \"$BIN_DIR\" \$PATH $mark"
			;;
		*) file= ;;
	esac
	# A folder the line could not hold as it is.
	case "$BIN_DIR" in [!/]* | *[\"\$\`\\]*) file= ;; esac
	if [ -n "$file" ] && grep -qsxF "$line" "$file"; then
		step "free-context works in new terminals."
	elif [ -n "$file" ] && has_tty && mkdir -p "${file%/*}" && printf '\n%s\n' "$line" 2>/dev/null >>"$file"; then
		step "Added $BIN_DIR to your PATH in $file: free-context works in new terminals. In this one, first type:"
		printf '    . "%s"\n' "$file"
	else
		printf 'Note: add %s to your PATH to type free-context anywhere.\n' "$BIN_DIR"
	fi
}

file_sha256() {
	if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | awk '{ print $1 }'
}

# From the source in $WORK/src to a package in $WORK.
build_package() {
	# npm-shrinkwrap.json goes into the package: the global install then takes the locked versions.
	(cd "$WORK/src" && npm pkg set "builtFrom=$BUILT_FROM" &&
		# Tags before v0.7.0 carry the previous number.
		{ [ "$REF" = main ] || [ ! -f scripts/set-version.mjs ] || node scripts/set-version.mjs "$REF" >/dev/null; } &&
		npm ci --silent --no-audit --no-fund && cp package-lock.json npm-shrinkwrap.json && npm pack --silent --pack-destination "$WORK" >/dev/null)
}

# Without a binary: npm installs the release archive, or the source it builds.
install_with_npm() {
	command -v node >/dev/null 2>&1 || fail "building Free-Context from source needs Node.js 24 or newer: https://nodejs.org"
	command -v npm >/dev/null 2>&1 || fail "npm is required (it comes with Node.js)."
	NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
	[ "$NODE_MAJOR" -ge 24 ] || fail "Node.js 24 or newer is required (found $(node -v))."
	# The tag of the chosen release, or main.
	REF=${TAG:-main}
	step "Building from source ($REF)"
	mkdir "$WORK/src"
	if fetch -o "$WORK/source.tgz" "https://api.github.com/repos/$REPO/tarball/$REF" 2>/dev/null; then
		tar -xzf "$WORK/source.tgz" -C "$WORK/src" --strip-components=1
		# GitHub names the folder of the archive after the commit.
		COMMIT=$(tar -tzf "$WORK/source.tgz" | sed -n '1s/.*-\([0-9a-f]\{7\}\)[0-9a-f]*\/$/\1/p')
	elif command -v git >/dev/null 2>&1 &&
		git clone --quiet --depth 1 --branch "$REF" "https://github.com/$REPO.git" "$WORK/src" 2>/dev/null; then
		COMMIT=$(git -C "$WORK/src" rev-parse --short=7 HEAD)
	else
		fail "cannot download the source of $REF. Check that this version exists:
https://github.com/$REPO/tags. If the repository is private, set GITHUB_TOKEN (a token that can read it)."
	fi
	# Shown by Free-Context (dashboard, ctx_update): it does not update itself in this mode.
	BUILT_FROM=$REF
	[ "$REF" != main ] || BUILT_FROM="main, $COMMIT"
	busy build_package || fail "the build failed (see the messages above)."
	PACKAGE=$(ls "$WORK"/free-context-*.tgz)
	step "Installing the free-context command"
	# The binary of an earlier install (npm's own command is a link) would be found first.
	old="$BIN_DIR/free-context"
	if [ -f "$old" ] && [ ! -L "$old" ]; then mv -f "$old" "$old.old"; else old=; fi
	if ! busy npm install -g --silent --no-audit --no-fund "$PACKAGE"; then
		[ -z "$old" ] || mv -f "$old.old" "$old"
		fail "npm could not install globally. On Linux, try with sudo or set an npm prefix you own."
	fi
	[ -z "$old" ] || rm -f "$old.old"
	FC="$(npm prefix -g)/bin/free-context"
	[ -x "$FC" ] || FC=free-context # found through PATH
}

BIN_DIR=${FREE_CONTEXT_BIN_DIR:-$HOME/.local/bin}

# With "curl | sh" the script itself is on stdin: questions are read from the terminal instead.
# No terminal (CI, scripts): nothing is asked and the defaults apply.
tty_in() { if has_tty; then "$@" </dev/tty; else "$@" </dev/null; fi; }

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
	printf 'What to install?\n  1. the latest release (default)\n  2. the latest pre-release\n  3. the main branch (built from source, needs Node.js 24+)\n  4. a version of your choice (built from source, needs Node.js 24+)\nYour choice [1]: '
	read -r answer </dev/tty || answer=
	case "$answer" in
		2) CHANNEL=prerelease ;;
		3) CHANNEL=main ;;
		4)
			printf 'Which version (for example v0.7.0)? '
			read -r CHANNEL </dev/tty || CHANNEL=
			;;
		*) CHANNEL=stable ;;
	esac
fi
CHANNEL=${CHANNEL:-stable}

# What docs/updates.json says of the chosen channel: its "version", or the SHA-256 GitHub computed for
# one of its files. The release workflow writes it, one field per line. Unlike GitHub's API, it has no
# limit of requests per hour.
announced() {
	printf '%s\n' "$UPDATES" | awk -v channel="\"$CHANNEL\":" -v field="\"$1\":" '
		$1 == channel { found = 1 }
		found && /^\t}/ { exit } # the end of this channel: never the SHA-256 of the other one
		found && $1 == field { gsub(/[",]/, "", $2); print $2; exit }'
}
SOURCE=0
case "$CHANNEL" in
	stable | prerelease)
		UPDATES=$(fetch "https://raw.githubusercontent.com/$REPO/main/docs/updates.json") ||
			fail "cannot read the list of versions from GitHub: check your connection, then try again."
		TAG=v$(announced version)
		;;
	main) TAG='' SOURCE=1 ;;
	# A version to build from source. For the updates it is as main: never installed by itself.
	v[0-9]*.[0-9]*.[0-9]*) TAG=$CHANNEL SOURCE=1 CHANNEL=main ;;
	*) fail "FREE_CONTEXT_CHANNEL must be stable, prerelease, main or a version such as v0.7.0." ;;
esac
step "Installing ${TAG:-the main branch}"
DOWNLOAD="https://github.com/$REPO/releases/download/$TAG"
if [ "$SOURCE" -eq 0 ] && install_binary; then
	FC="$BIN_DIR/free-context"
	SERVICE=${FREE_CONTEXT_SERVICE:-}
else
	install_with_npm # sets FC
	SERVICE=no       # the service needs the standalone binary, which updates itself
fi

# The daily update follows the same channel.
"$FC" update channel "$CHANNEL" >/dev/null 2>&1 || true

if [ "$MODE" = server ]; then
	# Linux with systemd running.
	if [ "$(uname -s)" = Linux ] && [ -d /run/systemd/system ] && [ "$SERVICE" != no ]; then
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
		[ "$FC" != "$BIN_DIR/free-context" ] || add_to_path
		# A "server only" install is meant to be reached from elsewhere (Claude.ai, mobile).
		"$FC" remote on
		tty_in "$FC" embeddings
		step "Done. Start the team server with: free-context server"
		step "To open it to the network: --host 0.0.0.0 --tls-cert <file> --tls-key <file>"
	fi
else
	[ "$FC" != "$BIN_DIR/free-context" ] || add_to_path
	step "Plugging Free-Context into your agents"
	if [ "$MODE" = client ]; then
		# Given as a variable: an argument can be read in the list of processes.
		export FREE_CONTEXT_TOKEN="$TEAM_TOKEN"
		# Releases before 0.7.0 only know the option.
		"$FC" --help 2>&1 | grep -q FREE_CONTEXT_TOKEN || set -- --token "$TEAM_TOKEN" "$@"
		tty_in "$FC" install --connect "$TEAM_SERVER" "$@"
	else
		tty_in "$FC" install "$@"
	fi
fi

}
main "$@"
