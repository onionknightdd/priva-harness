#!/bin/bash
set -euo pipefail
# One ephemeral, non-root test container. No shared desktop or host volumes.
umask 077
export HOME=/tmp/native XDG_RUNTIME_DIR=/tmp/native/run DISPLAY=:100
export XAUTHORITY=$HOME/Xauthority LIBGL_ALWAYS_SOFTWARE=1
mkdir -p "$XDG_RUNTIME_DIR"
cd "$HOME"
if [[ ${1:-} != session ]]; then
  exec dbus-run-session -- bash /tmp/display.sh session
fi
touch "$XAUTHORITY"
xauth add "$DISPLAY" . "$(mcookie)"
Xvfb "$DISPLAY" -screen 0 1280x800x24 -auth "$XAUTHORITY" -nolisten tcp -noreset >x.log 2>&1 &
for i in {1..100}; do xdpyinfo >/dev/null 2>&1 && break; sleep .1; done
xdpyinfo >/dev/null
xfwm4 --compositor=off >wm.log 2>&1 &
for i in {1..100}; do xprop -root _NET_SUPPORTING_WM_CHECK | grep -q 'window id' && break; sleep .1; done
xprop -root _NET_SUPPORTING_WM_CHECK | grep 'window id'
xfconf-query -c xfwm4 -p /general/borderless_maximize -n -t bool -s true
xfconf-query -c xfwm4 -p /general/titleless_maximize -n -t bool -s true
start_stream() {
  local endpoint=$1
  shift
  x11vnc -norc -noremote -nosel -no6 -rfbport 0 -rfbportv6 0 -unixsock "$XDG_RUNTIME_DIR/$endpoint" \
    -forever -nopw -noxdamage -wait 16 -defer 16 -display "$DISPLAY" "$@" >"$endpoint.log" 2>&1 &
  for i in {1..100}; do test -S "run/$endpoint" && break; sleep .1; done
  test -S "run/$endpoint"
}
start_stream watch -viewonly
if [[ $PROBE_APP == blender ]]; then start_stream screen -input KMB; fi
if grep -Eq ' [[:xdigit:]]+:.... [[:xdigit:]]+:.... 0A ' /proc/net/tcp /proc/net/tcp6; then
  echo 'Unexpected TCP listener in private test container' >&2
  exit 1
fi
case "$PROBE_APP" in
  blender)
    blender --factory-startup --disable-autoexec -t 2 -p 0 0 1280 800 --python-exit-code 1 --python /tmp/scene.py >app.log 2>&1 &
    title=Camera
    app=Blender
    ;;
  freecad)
    env -u DISPLAY timeout 30 freecadcmd /tmp/plate.FCMacro >cad.log 2>&1 || { tail -n 8 cad.log; exit 1; }
    test -f cad.json
    freecad /tmp/gui.FCMacro >app.log 2>&1 &
    title=Mount-left
    app=FreeCAD
    ;;
  *) exit 1 ;;
esac
for i in {1..300}; do
  if wmctrl -l 2>/dev/null | grep -q "$title.*$app"; then
    wmctrl -r "$title" -b add,fullscreen
    for j in {1..50}; do wmctrl -lG | grep -Eq " 0 +0 +1280 +800 +.*$app" && break; sleep .1; done
    wmctrl -lG | grep -E " 0 +0 +1280 +800 +.*$app"
    touch ready
    wait -n
    exit 1
  fi
  sleep .1
done
cat app.log >&2
exit 1
