set -euo pipefail
test "$RUNNER_ENVIRONMENT" = github-hosted
export XDG_SESSION_TYPE=x11
export XDG_RUNTIME_DIR="$(mktemp -d)"
export GTK_A11Y=1
openbox >/dev/null 2>&1 &
sleep 1
# The GTK target registers on the real accessibility bus. Only the test app
# initially sees an unavailable socket, without stopping any system services.
export TEST_BUS="$(gdbus call --session --dest org.a11y.Bus --object-path /org/a11y/bus --method org.a11y.Bus.GetAddress | cut -d"'" -f2)"
case "$TEST_BUS" in unix:path=*) ;; *) echo 'Expected AT-SPI bus on a local path'; exit 1;; esac
node tools/check-atspi-package.mjs
