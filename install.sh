#!/bin/sh
# Free-Context installer for Linux and macOS (and Git Bash on Windows).
#
#   curl -fsSL https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.sh | sh
#   curl -fsSL .../install.sh | sh -s -- --server     # a team server: no agent setup
#   curl -fsSL .../install.sh | sh -s -- --connect http://server:8789 --token fc_...
#                                                      # a light client of a team server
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
	fetch -o "$WORK/free-context" "https://github.com/$REPO/releases/latest/download/$name" 2>/dev/null || return 1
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

# Without a binary: npm installs the release archive, or the source it builds.
install_with_npm() {
	command -v node >/dev/null 2>&1 || fail "no binary for this system yet: Node.js 24 or newer is required: https://nodejs.org"
	command -v npm >/dev/null 2>&1 || fail "npm is required (it comes with Node.js)."
	NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
	[ "$NODE_MAJOR" -ge 24 ] || fail "Node.js 24 or newer is required (found $(node -v))."
	if fetch -o "$WORK/free-context.tgz" "https://github.com/$REPO/releases/latest/download/free-context.tgz" 2>/dev/null; then
		PACKAGE="$WORK/free-context.tgz"
		step "Using the prebuilt archive of the latest release"
	else
		# The tag of the latest release, or main when there is none.
		REF=$(fetch "https://api.github.com/repos/$REPO/releases/latest" 2>/dev/null |
			sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -n 1) || true
		REF=${REF:-main}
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
step "Looking for the latest release"
if install_binary; then
	FC="$BIN_DIR/free-context"
else
	install_with_npm
	FC=free-context
fi

if [ "$SERVER" -eq 1 ]; then
	# A "server only" install is meant to be reached from elsewhere (Claude.ai, mobile).
	"$FC" remote on
	tty_in "$FC" embeddings
	step "Done. Start the team server with: free-context server --host 0.0.0.0"
else
	step "Plugging Free-Context into your agents"
	tty_in "$FC" install "$@"
fi
