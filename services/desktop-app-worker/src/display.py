"""One private X display per interactive application, including dependent windows."""
import os
from pathlib import Path
import secrets
import subprocess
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
            if predicate():
                return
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

    def capture(self, app):
        def window():
            for line in self.run("wmctrl", "-lx", check=False).splitlines():
                fields = line.split()
                if len(fields) >= 3 and app in fields[2].lower():
                    return fields[0]
            return None
        self.wait(window)
        self.window_id = window()
        self.run("wmctrl", "-i", "-r", self.window_id, "-b", "add,fullscreen")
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
        self.run("wmctrl", "-i", "-c", self.window_id)

    def release(self):
        self.run("xdotool", "keyup", "Shift_L", "Shift_R", "Control_L", "Control_R", "Alt_L", "Alt_R",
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
