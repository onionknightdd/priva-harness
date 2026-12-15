"""One private X display per interactive application, including dependent windows."""
import os
import re
import secrets
import subprocess
import time

from cua import AppRepl


class Display:
    def __init__(self, home, share):
        self.home = home
        self.share = share
        self.env = {**environment(home), "DISPLAY": ":100", "XAUTHORITY": str(home / "Xauthority"),
                    "XDG_RUNTIME_DIR": str(home / "run"), "XDG_SESSION_TYPE": "x11",
                    "DBUS_SESSION_BUS_ADDRESS": "unix:path=" + str(home / "run/bus")}
        self.processes = []
        self.preview = None
        self.repl = None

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

    def focused(self):
        return int(self.run("xdotool", "getactivewindow").strip())

    def reset_repl(self):
        if self.repl:
            self.repl.close()
            self.repl = None

    def interact(self, actions, screenshot, cancelled):
        if actions is not None and not 1 <= len(actions) <= 12:
            raise ValueError("Expected 1 to 12 actions")
        complete = False
        pending = None
        try:
            for event in actions or []:
                if cancelled.is_set():
                    raise InterruptedError("Application input interrupted")
                if not self.repl or self.repl.window != self.focused():
                    raise ValueError("The active window changed. Observe it before sending more input.")
                pending = event
                self.act(event, cancelled)
                pending = None
            if cancelled.is_set():
                raise InterruptedError("Application input interrupted")
            window = self.focused()
            if not self.repl:
                self.repl = AppRepl(self.env)
            result = self.repl.observe(window, screenshot, cancelled)
            geometry = dict(line.split("=", 1) for line in self.run(
                "xdotool", "getwindowgeometry", "--shell", str(window)).splitlines())
            self.width, self.height = int(geometry["WIDTH"]), int(geometry["HEIGHT"])
            result.update(width=self.width, height=self.height, dialog=window != int(self.window_id, 16))
            complete = True
            return result
        finally:
            if not complete:
                self.reset_repl()
                if pending:
                    # CUA may have stopped between press and release. Flush
                    # inputs before the worker allows a human input ticket.
                    keys = []
                    if pending["type"] == "key" and re.fullmatch(r"[A-Za-z0-9_]{1,16}", pending["key"]):
                        keys.append(pending["key"])
                    elif pending["type"] == "type":
                        keys.append("v")
                    self.release(*keys)

    def act(self, event, cancelled):
        kind = event["type"]
        modifiers = event.get("modifiers", [])
        if len(modifiers) > 4 or any(key not in ("ctrl", "shift", "alt", "super") for key in modifiers):
            raise ValueError("Invalid modifiers")
        button = event.get("button", "left")
        if button not in ("left", "middle", "right"):
            raise ValueError("Invalid mouse button")
        if kind == "key" and not re.fullmatch(r"[A-Za-z0-9_]{1,16}", event["key"]):
            raise ValueError("Invalid key name")
        if kind in ("click", "scroll", "move", "drag") and "element" not in event:
            self.check_point(event)
        if kind == "drag":
            self.check_point(event["to"])
        if kind == "move":
            self.move(event)
        elif kind == "drag" and (button != "left" or modifiers):
            # CUA's App.drag only supports an unmodified left drag. CAD
            # orbit and pan require other buttons on this same X display.
            start, end = event, event["to"]
            self.move(start)
            if modifiers:
                self.run("xdotool", "keydown", *modifiers)
            self.run("xdotool", "mousedown", {"left": "1", "middle": "2", "right": "3"}[button])
            for i in range(1, 13):
                if cancelled.wait(.012):
                    raise InterruptedError("Application input interrupted")
                self.move({k: start[k] + (end[k] - start[k]) * i // 12 for k in ("x", "y")})
            self.release()
        else:
            self.repl.input(event, cancelled)

    def check_point(self, target):
        x, y = target["x"], target["y"]
        if type(x) is not int or type(y) is not int or not (0 <= x < self.width and 0 <= y < self.height):
            raise ValueError("Expected coordinates inside the observed window")

    def move(self, target):
        self.run("xdotool", "mousemove", "--window", str(self.repl.window), str(target["x"]), str(target["y"]))

    def release(self, *keys):
        self.run("xdotool", "keyup", *keys, "Shift_L", "Shift_R", "Control_L", "Control_R", "Alt_L", "Alt_R",
                 "Super_L", "Super_R", "mouseup", "1", "mouseup", "2", "mouseup", "3")

    def alive(self):
        return all(p.poll() is None for p in self.processes)

    def close(self):
        self.reset_repl()
        if self.preview:
            stop(self.preview)
        for proc in reversed(self.processes):
            stop(proc)
        for name in ("preview", "watch", "input"):
            (self.share / name).unlink(missing_ok=True)
        if self.share.exists():
            self.share.rmdir()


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
