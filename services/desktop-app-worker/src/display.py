"""One private X display per interactive application, including dependent windows."""
import base64
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import tempfile
import time


class Display:
    def __init__(self, home, share):
        self.home = home
        self.share = share
        self.env = {**environment(home), "DISPLAY": ":100", "XAUTHORITY": str(home / "Xauthority"),
                    "XDG_RUNTIME_DIR": str(home / "run"), "XDG_SESSION_TYPE": "x11",
                    "DBUS_SESSION_BUS_ADDRESS": "unix:path=" + str(home / "run/bus")}
        self.processes = []
        self.preview = None

    def start(self, *args):
        self.processes.append(subprocess.Popen(args, cwd=self.home, env=self.env, stdin=subprocess.DEVNULL,
                                               stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT, start_new_session=True))

    def run(self, *args, check=True):
        result = subprocess.run(args, env=self.env, cwd=self.home, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, timeout=3, text=True, check=check)
        return result.stdout if result.returncode == 0 else ""

    def wait(self, predicate):
        end = time.monotonic() + 10
        while time.monotonic() < end:
            if not self.alive():
                raise RuntimeError("The private display exited during startup")
            if result := predicate():
                return result
            time.sleep(.08)
        raise TimeoutError("The private display did not become ready")

    def initialize(self):
        (self.home / 'run').mkdir(mode=0o700)
        (self.home / 'Xauthority').touch(mode=0o600)
        self.run("xauth", "add", ":100", ".", secrets.token_hex(16))
        self.start("dbus-daemon", "--session", "--nofork", "--address=" + self.env["DBUS_SESSION_BUS_ADDRESS"])
        self.start("Xvfb", ":100", "-screen", "0", "1280x800x24", "-auth", self.env["XAUTHORITY"],
                   "-nolisten", "tcp", "-noreset")
        self.wait(lambda: self.run("xdpyinfo", check=False))
        self.start("xfwm4", "--compositor=off")
        self.wait(lambda: "window id" in self.run("xprop", "-root", "_NET_SUPPORTING_WM_CHECK", check=False))
        for setting in ("borderless_maximize", "titleless_maximize"):
            self.run("xfconf-query", "-c", "xfwm4", "-p", "/general/" + setting, "-n", "-t", "bool", "-s", "true")

    def windows(self, app):
        for line in self.run("wmctrl", "-lx", check=False).splitlines():
            fields = line.split()
            if len(fields) >= 3 and app in fields[2].lower():
                yield fields[0]

    def capture(self, app):
        self.app = app
        self.window_id = self.wait(lambda: next(self.windows(app), None))
        # A fullscreen Chrome window hides the tabs and address bar.
        mode = "maximized_vert,maximized_horz" if app == "chrome" else "fullscreen"
        self.run("wmctrl", "-i", "-r", self.window_id, "-b", "add," + mode)
        self.share.mkdir(mode=0o770)
        self.share.chmod(0o770)
        for name, wait, options in (("watch", "16", ["-viewonly"]), ("input", "16", ["-input", "KMB"]),
                                    ("preview", "100", ["-viewonly", "-scale", "512x320"])):
            endpoint = self.share / name
            self.start("x11vnc", "-norc", "-noremote", "-nosel", "-no6", "-rfbport", "0", "-rfbportv6", "0",
                       "-unixsock", str(endpoint), "-forever", "-nopw", "-noxdamage", "-wait", wait,
                       "-defer", "16", "-display", ":100", *options)
            self.wait(endpoint.is_socket)
            endpoint.chmod(0o660)
            if name == "preview":
                # Losing an optional thumbnail must not take unsaved edits down with it.
                self.preview = self.processes.pop()

    def request_close(self):
        # A browser can outlive its original window. Ask each remaining
        # browser window to close normally so pages can still prompt.
        windows = self.windows(self.app) if self.app == "chrome" else [self.window_id]
        for window in windows:
            self.run("wmctrl", "-i", "-c", window)

    def observe(self):
        # Sky writes one JPEG under TMPDIR. Keep it outside the application's
        # writable HOME and remove it even if the client leaves during capture.
        with tempfile.TemporaryDirectory(prefix="app-frame-") as folder:
            result = subprocess.run(["/usr/local/bin/cua-sky", "get_screenshot"], input=b"{}",
                                    cwd=folder, env={**self.env, "TMPDIR": folder},
                                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=3, check=True)
            frame, = json.loads(result.stdout)
            path = Path(frame["filepath"])
            if path.parent != Path(folder) or path.is_symlink() or path.stat().st_size > 2_250_000:
                raise ValueError("Unexpected application screenshot")
            image = base64.b64encode(path.read_bytes()).decode("ascii")
        focused = self.run("xdotool", "getactivewindow", check=False).strip()
        return dict(width=1280, height=800, dialog=bool(focused and int(focused) != int(self.window_id, 16)), image=image)

    def _send(self, cancelled, command, **args):
        if cancelled.is_set():
            raise InterruptedError("Application input interrupted")
        # A short-lived Sky helper owns just this action. Never let the
        # caller select a CLI command, a display, a process or a window.
        process = subprocess.Popen(["/usr/local/bin/cua-sky", "--timeout-ms", "3000", command],
                                   cwd=self.home, env=self.env, start_new_session=True, stdin=subprocess.PIPE,
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        payload = json.dumps(args).encode()
        try:
            end = time.monotonic() + 4
            while True:
                if cancelled.is_set():
                    raise InterruptedError("Application input interrupted")
                try:
                    process.communicate(payload, timeout=.025)
                    break
                except subprocess.TimeoutExpired:
                    if time.monotonic() >= end:
                        raise TimeoutError("Application input timed out")
                    payload = None
            if process.returncode:
                raise ValueError("Sky could not perform the action. Observe the app and check the focused window.")
        finally:
            if process.poll() is None:
                stop(process)
            if process.stdin:
                process.stdin.close()

    def act(self, event, cancelled):
        kind = event["type"]
        modifiers = event.get("modifiers", [])
        if len(modifiers) > 4 or any(key not in ("ctrl", "shift", "alt", "super") for key in modifiers):
            raise ValueError("Invalid modifiers")
        chord = {"key": "+".join(modifiers)} if modifiers else {}
        button = event.get("button", "left")
        if button not in ("left", "middle", "right"):
            raise ValueError("Invalid mouse button")
        if kind == "key" and not re.fullmatch(r"[A-Za-z0-9_]{1,16}", event["key"]):
            raise ValueError("Invalid key name")
        try:
            if kind == "type":
                self._send(cancelled, "type_text", text=event["text"])
            elif kind == "key":
                self._send(cancelled, "press_key", key="+".join([*modifiers, event["key"]]))
            elif kind == "move":
                self._send(cancelled, "move", **point(event))
            elif kind == "click":
                self._send(cancelled, "click", **point(event), **chord, mouse_button=button, click_count=event.get("count", 1))
            elif kind == "scroll":
                self._send(cancelled, "scroll", **point(event), direction=event["direction"], pixels=event["steps"] * 100)
            elif kind == "drag":
                start, end = point(event), point(event["to"])
                path = [{k: v + (end[k] - v) * i // 12 for k, v in start.items()} for i in range(13)]
                if button == "left":
                    self._send(cancelled, "drag", **chord, path=path)
                else:
                    # Sky only drags with the left button. CAD orbit and pan
                    # need middle/right drag on this same private X display.
                    self._send(cancelled, "move", **start)
                    if modifiers:
                        self.run("xdotool", "keydown", *modifiers)
                    self.run("xdotool", "mousedown", "2" if button == "middle" else "3")
                    for item in path[1:]:
                        if cancelled.wait(.012):
                            raise InterruptedError("Application input interrupted")
                        self.run("xdotool", "mousemove", str(item["x"]), str(item["y"]))
            else:
                raise ValueError("Invalid input action")
        except (InterruptedError, TimeoutError, ValueError, subprocess.SubprocessError):
            # Sky may have stopped between press and release. Do this before
            # acknowledging cancellation, while the user still has no input ticket.
            keys = [event["key"]] if kind == "key" else ["v"] if kind == "type" else []
            self.release(*keys)
            raise
        if kind == "drag" and button != "left":
            self.release()

    def release(self, *keys):
        self.run("xdotool", "keyup", *keys, "Shift_L", "Shift_R", "Control_L", "Control_R", "Alt_L", "Alt_R",
                 "Super_L", "Super_R", "mouseup", "1", "mouseup", "2", "mouseup", "3")

    def alive(self):
        return all(p.poll() is None for p in self.processes)

    def close(self):
        if self.preview:
            stop(self.preview)
        for proc in reversed(self.processes):
            stop(proc)
        for name in ("preview", "watch", "input"):
            (self.share / name).unlink(missing_ok=True)
        if self.share.exists():
            self.share.rmdir()


def point(target):
    x, y = target["x"], target["y"]
    if type(x) is not int or type(y) is not int or not (0 <= x < 1280 and 0 <= y < 800):
        raise ValueError("Expected screen coordinates")
    return dict(x=x, y=y)


def environment(home):
    return {"HOME": str(home), "TMPDIR": str(home), "PATH": "/usr/bin:/bin",
            "LANG": "C.UTF-8", "PYTHONDONTWRITEBYTECODE": "1", "LIBGL_ALWAYS_SOFTWARE": "1",
            "OMP_NUM_THREADS": "2", "OPENBLAS_NUM_THREADS": "1", "QT_X11_NO_MITSHM": "1"}


def stop(process):
    for sig in (15, 9):
        try:
            os.killpg(process.pid, sig)
        except ProcessLookupError:
            pass
        try:
            process.wait(timeout=2)
        except subprocess.TimeoutExpired:
            continue
        # A terminated application can leave a renderer or a helper behind.
        try:
            os.killpg(process.pid, 9)
        except ProcessLookupError:
            pass
        break
