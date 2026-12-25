#!/bin/sh
# Tries `install.sh --server` with systemd, for real: it creates a user, a service and files in /etc
# and /var/lib. For the CI, or a machine that can be thrown away.
# Usage: FREE_CONTEXT_MODE=server FREE_CONTEXT_SERVICE=yes FREE_CONTEXT_CHANNEL=stable \
#          sh scripts/test-service.sh <standalone binary>
set -eu
chmod +x "$1"
FREE_CONTEXT_BINARY=$(realpath "$1")
export FREE_CONTEXT_BINARY
DATA=/var/lib/free-context
ENV_FILE=/etc/free-context/server.env

step() { echo "=== $1"; }
die() {
	echo "FAILED: $1" >&2
	sudo journalctl -u free-context --no-pager | tail -n 30 >&2
	exit 1
}
install() { sh install.sh </dev/null; }
setting() { sudo sed -n "s/^$1=//p" "$ENV_FILE"; }
pid() { systemctl show -p MainPID --value free-context; }
answers() {
	for _ in $(seq 30); do
		curl -fs http://127.0.0.1:8789/health >/dev/null && return
		sleep 1
	done
	die "the server does not answer"
}
# The address the shared server listens on.
listens_on() { ss -Hltn 'sport = :8789' | awk '{ print $4 }' | grep -Fxq "$1:8789" || die "not listening on $1"; }
# Everything the service ever wrote to its log.
logged() { sudo journalctl -u free-context --no-pager | grep -Fq "$1"; }

step "New install: its own user, this machine only, no token in the logs"
install
answers
[ "$(ps -o uid= -p "$(pid)" | tr -d ' ')" = "$(id -u free-context)" ] || die "not its own user"
listens_on 127.0.0.1
first=$DATA/.local/share/free-context/first-admin-token.txt
[ "$(sudo stat -c '%a %U' "$first")" = "600 free-context" ] || die "rights of $first"
if logged "$(sudo cat "$first")"; then die "admin token in the logs"; fi
[ "$(sudo stat -c '%a %U' "$ENV_FILE")" = "600 root" ] || die "rights of $ENV_FILE"

step "One command for every user, on the server's data, that never runs the service's binary as someone else"
[ "$(stat -c '%a %U' /usr/local/bin/free-context)" = "755 root" ] || die "rights of the command"
if [ -e "$HOME/.local/bin/free-context" ]; then die "the user's own copy hides the command"; fi
free-context team add someone >/dev/null
free-context team list | grep -q someone || die "account not added"
if free-context uninstall 2>/dev/null; then die "uninstalled from inside"; fi

step "A new binary (as an update writes it) restarts it"
before=$(pid)
sudo -u free-context cp "$DATA/bin/free-context" "$DATA/bin/new"
sudo -u free-context mv "$DATA/bin/new" "$DATA/bin/free-context"
for _ in $(seq 30); do
	now=$(pid)
	[ "$now" != 0 ] && [ "$now" != "$before" ] && break
	sleep 1
done
[ "$now" != "$before" ] || die "not restarted"

step "Opened to the network, then installed again without a word: same address and added line"
echo "ADDED_BY_HAND=1" | sudo tee -a "$ENV_FILE" >/dev/null
FREE_CONTEXT_HOST=0.0.0.0 install
answers
listens_on 0.0.0.0
install
answers
listens_on 0.0.0.0
[ "$(setting ADDED_BY_HAND)" = 1 ] || die "line added by hand lost"

step "An install from before 0.7.0 keeps its address, not its old dashboard token"
sudo mv /etc/free-context /etc/free-context.aside
sudo sed -i 's/^\(ExecStart=.*\) --host .*/\1 --host 0.0.0.0/' /etc/systemd/system/free-context.service
echo "FREE_CONTEXT_DASHBOARD_TOKEN=old" | sudo -u free-context tee "$DATA/dashboard.env" >/dev/null
install
answers
listens_on 0.0.0.0
if sudo test -e "$DATA/dashboard.env"; then die "old dashboard.env still there"; fi

step "Links left in its folder lead nowhere"
sudo mkdir /srv/other
echo untouched | sudo tee /srv/other/free-context >/dev/null
sudo -u free-context mv "$DATA/bin" "$DATA/bin.real"
sudo -u free-context ln -s /srv/other "$DATA/bin"
if install; then die "installed through a link"; fi
[ "$(ls /srv/other)" = free-context ] || die "file added outside"
[ "$(stat -c %U /srv/other/free-context):$(cat /srv/other/free-context)" = root:untouched ] || die "file changed outside"
sudo -u free-context unlink "$DATA/bin"
sudo -u free-context mv "$DATA/bin.real" "$DATA/bin"

step "Its own program does not uninstall the service"
if sudo -u free-context -H "$DATA/bin/free-context" uninstall; then die "uninstalled from inside"; fi
answers

step "Removed: service and user gone, data kept, then found again by a new install"
sh install.sh --uninstall-service
if systemctl is-active free-context; then die "still running"; fi
if id free-context 2>/dev/null; then die "user still there"; fi
if [ -e /usr/local/bin/free-context ]; then die "command still there"; fi
[ "$(sudo stat -c '%a %U' "$DATA")" = "700 root" ] || die "data folder open to others"
install
answers
listens_on 0.0.0.0

step "Removed with its data, when asked to"
FREE_CONTEXT_DELETE_DATA=yes sh install.sh --uninstall-service
if sudo test -e "$DATA" || sudo test -e /etc/free-context; then die "data left"; fi
echo "All good."
