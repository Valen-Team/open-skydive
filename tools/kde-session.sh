set -eu
test "$RUNNER_ENVIRONMENT" = github-hosted
export XDG_RUNTIME_DIR="$(mktemp -d)"
export XDG_CURRENT_DESKTOP=KDE XDG_SESSION_TYPE=wayland KDE_SESSION_VERSION=5
export LIBGL_ALWAYS_SOFTWARE=1 QT_LINUX_ACCESSIBILITY_ALWAYS_ON=1
export XDG_CONFIG_HOME="$XDG_RUNTIME_DIR/config"
mkdir -p "$XDG_CONFIG_HOME/xdg-desktop-portal"
printf '[preferred]\ndefault=kde\n' > "$XDG_CONFIG_HOME/xdg-desktop-portal/portals.conf"
log="$XDG_RUNTIME_DIR/log"
mkdir "$log"
trap 'for f in "$log"/*; do echo "${f##*/}"; tail -n 14 "$f"; done' EXIT
openbox >"$log/openbox" 2>&1 &
pipewire >"$log/pipewire" 2>&1 &
wireplumber >"$log/wireplumber" 2>&1 &
sleep 1
kwin_wayland --version
weston --backend=x11-backend.so --width=1280 --height=800 --shell=kiosk-shell.so --socket=outer-test --idle-time=0 --no-config >"$log/weston" 2>&1 &
for n in {1..15}; do test -S "$XDG_RUNTIME_DIR/outer-test" && break; sleep 1; done
test -S "$XDG_RUNTIME_DIR/outer-test"
WAYLAND_DISPLAY=outer-test kwin_wayland --socket wayland-test --wayland-display outer-test --width 1280 --height 800 --no-lockscreen --no-global-shortcuts >"$log/kwin" 2>&1 &
for n in {1..25}; do test -S "$XDG_RUNTIME_DIR/wayland-test" && break; sleep 1; done
test -S "$XDG_RUNTIME_DIR/wayland-test"
export GST_DEBUG=2\,pipewiresrc:4
export WAYLAND_DISPLAY=wayland-test QT_QPA_PLATFORM=wayland GDK_BACKEND=wayland
dbus-update-activation-environment DISPLAY XDG_RUNTIME_DIR XDG_CONFIG_HOME XDG_SESSION_TYPE XDG_CURRENT_DESKTOP WAYLAND_DISPLAY GDK_BACKEND QT_QPA_PLATFORM KDE_SESSION_VERSION QT_LINUX_ACCESSIBILITY_ALWAYS_ON
kde="$(dpkg-query -L xdg-desktop-portal-kde | grep '/xdg-desktop-portal-kde$' | grep -E '/(libexec|bin)/' | head -1)"
"$kde" >"$log/portal-kde" 2>&1 &
sleep 2
/usr/libexec/xdg-desktop-portal -r >"$log/portal" 2>&1 &
sleep 3
# Keep stdin open to the sample window for the entire test.
mkfifo "$log/../control"
exec 4<>"$XDG_RUNTIME_DIR/control"
/usr/bin/python3 tools/gtk-target.py <&4 >"$log/gtk" 2>&1 &
gtkpid=$!
sleep 3
cat "$log/gtk"
grep -q 'fixture ready wayland-test' "$log/gtk"
result=0
node tools/check-wayland-target.mjs || result=1
timeout 70s /usr/bin/python3 -u tools/check-portal-screen.py || result=1
kill "$gtkpid" 2>/dev/null || true
if test "$result" = 0; then
  timeout 95s node tools/check-kde-package.mjs || result=1
fi
exit "$result"
