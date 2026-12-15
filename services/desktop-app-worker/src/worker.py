"""Private Unix-socket engine worker. The Runner alone can submit a job."""
from collections import deque
from contextlib import suppress
from http.server import BaseHTTPRequestHandler
import json
import os
from pathlib import Path
import re
import shutil
import signal
import socket
import socketserver
import stat
import struct
import subprocess
import sys
import tempfile
import threading
import time

ROOT = Path(__file__).parent
sys.path.insert(0, str(ROOT))
from apps import APPS, catalog, command
from display import Display, environment, stop
from sandbox import isolate_display

SHARED = Path("/run/priva-apps")
SOCKET = SHARED / 'worker.sock'
MAX_SIZE = 128 * 1024 * 1024
FILES = {"blender": ["source.blend", "preview.glb"], "freecad": ["source.FCStd", "preview.step"]}
MESH_FILES = {"check": [], "stl": ["mesh.stl"], "3mf": ["mesh.3mf"], "bundle": ["mesh.stl", "mesh.3mf"]}
active = None
lock = threading.Lock()
current = None
# /cancel and /run arrive on different connections. A cancellation can reach
# the worker before the input job has acquired the lock and installed its event.
cancelled_jobs = deque(maxlen=32)


def identifier(s):
    if not isinstance(s, str) or not re.fullmatch(r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}", s):
        raise ValueError("Invalid identifier")
    return s


def copy_file(source, dest, empty=False):
    if not source.parent.is_dir() or source.parent.is_symlink():
        raise ValueError("Missing working directory")
    with os.fdopen(os.open(source, os.O_NOFOLLOW | os.O_RDONLY | os.O_NONBLOCK), "rb") as reader:
        info = os.fstat(reader.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or (not empty and info.st_size == 0) or info.st_size > MAX_SIZE:
            raise ValueError("A project file is not a regular file or exceeds 128 MiB")
        with open(dest, "xb") as writer:
            shutil.copyfileobj(reader, writer, 256 * 1024)
            if writer.tell() != info.st_size:
                raise ValueError("Source changed during export")
            os.fchmod(writer.fileno(), 0o640)


class Application:
    def __init__(self, engine, session=None):
        self.engine = engine
        self.session = session
        self.home = Path(tempfile.mkdtemp(prefix="desktop-app-"))
        self.document = None
        self.display = Display(self.home, SHARED / session) if session else None
        self.process = None
        self.last = time.monotonic()

    def alive(self):
        return self.process and self.process.poll() is None and (not self.display or self.display.alive())

    def start(self, data):
        if self.display:
            self.display.initialize()
            if self.engine == "chrome":
                # Sky uses Chrome's AT-SPI provider to type into the address bar.
                self.display.env["ACCESSIBILITY_ENABLED"] = "1"
        args = ["python3", "-I", "-B", str(ROOT / 'sandbox.py')]
        args += command(self.engine, ROOT, self.display is not None, self.document)
        self.process = subprocess.Popen(args, env=self.display.env if self.display else environment(self.home),
                                        cwd=self.home, start_new_session=True, stdin=subprocess.DEVNULL,
                                        stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)

    def run(self, data, folder, cancelled):
        self.last = time.monotonic()
        if data["action"] in ("observe", "act"):
            actions = data["actions"] if data["action"] == "act" else None
            return self.display.interact(actions, data.get("screenshot", False), cancelled)
        if data["action"] == 'release':
            self.display.reset_repl()
            self.display.release()
            return {}
        if data["action"] == "ping":
            if not self.alive():
                raise RuntimeError("The native process exited")
            return {"pid": self.process.pid}
        if self.process is None and data.get("input"):
            ext = data["input"]
            if ext not in APPS[self.engine]["extensions"]:
                raise ValueError("Unsupported input")
            self.document = self.home / ("input." + ext)
            copy_file(folder / self.document.name, self.document, APPS[self.engine]["kind"] == "file")
        if APPS[self.engine]["kind"] == "file":
            if data["action"] == "open":
                self.start(data)
                self.display.capture(self.engine)
                return {"pid": self.process.pid}
            if data["action"] == "export" and self.document:
                copy_file(self.document, folder / "saved", empty=True)
                return {}
            if data["action"] == "quit":
                self.display.request_close()
                try:
                    self.process.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    raise ValueError("Resolve the save dialog in the application, then close it again.")
                return {}
            raise ValueError("Unsupported application operation")
        if data["action"] in ("quit", "export"):
            raise ValueError("Use a project checkpoint")
        response = self.home / "reply.json"
        if response.exists() or (self.home / "request.json").exists():
            raise RuntimeError("Unconfirmed previous operation. Close the application and recover the last checkpoint.")
        pending = self.home / "request.tmp"
        pending.write_text(json.dumps(data))
        pending.replace(self.home / "request.json")
        if self.process is None:
            self.start(data)
        timeout = 180 if data["action"] == "render" else 60
        end = time.monotonic() + timeout
        while not response.exists():
            if cancelled.wait(.04):
                raise InterruptedError("Job cancelled")
            if not self.alive() and not response.exists():
                raise RuntimeError("The application stopped before returning a result")
            if time.monotonic() > end:
                raise TimeoutError("Timed out waiting for the application. Check for a dialog or reduce complexity.")
        result = json.loads(response.read_text())
        response.unlink()
        if "error" in result:
            raise ValueError(result["error"])
        if data["action"] == "open":
            self.display.capture(self.engine)
        if not self.session:
            if self.process.wait(timeout=8) != 0:
                raise RuntimeError("The application failed to finish the job")
        if data["action"] in ("build", "edit", "checkpoint", "import", "render", "manufacture"):
            filenames = MESH_FILES[data["target"]] if data["action"] == "manufacture" else (
                ["render.png"] if data["action"] == "render" else FILES[self.engine])
            for name in filenames:
                copy_file(self.home / "result" / name, folder / name)
        return result

    def close(self):
        if self.process:
            stop(self.process)
        if self.display:
            self.display.close()
        shutil.rmtree(self.home)


def submit(data):
    global current, active
    engine, action = data["engine"], data["action"]
    if action == "manufacture" and data.get("target") not in MESH_FILES:
        raise ValueError("Choose a manufacturing output")
    desktop = ("open", "close", "ping", "release", "quit", "export", "observe", "act")
    if engine in APPS and APPS[engine]["kind"] == "file" and action not in desktop:
        raise ValueError("Unsupported file application operation")
    if engine not in APPS or action not in (*desktop, "build", "edit", "import", "verify", "render", "manufacture", "status", "checkpoint"):
        raise ValueError("Unsupported engine operation")
    folder = SHARED / identifier(data["job"])
    session = identifier(data["session"]) if data.get("session") else None
    with lock:
        if active and not active.alive():
            active.close()
            active = None
        if action == "open":
            if active or not session:
                raise ValueError("An application already owns this worker")
            active = Application(engine, session)
        if session:
            if action == "close" and not active:
                return {}
            if not active or active.session != session or active.engine != engine:
                raise ValueError("No matching application session")
            if action == "close":
                active.close()
                active = None
                return {}
            application = active
        else:
            if action not in ("build", "edit", "import", "verify", "render", "manufacture"):
                raise ValueError("Expected a session")
            application = Application(engine)
        cancel = threading.Event()
        current = (data["job"], cancel)
        try:
            if action in ("observe", "act") and data["job"] in cancelled_jobs:
                raise InterruptedError("Application input interrupted")
            return application.run(data, folder, cancel)
        except Exception as error:
            # Interrupting GUI input hands the same live document to the user.
            if session and (action == 'open' or action not in ('observe', 'act') and isinstance(error, (InterruptedError, TimeoutError))):
                application.close()
                active = None
            raise
        finally:
            current = None
            if not session:
                application.close()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        try:
            size = int(self.headers["Content-Length"])
            if not 0 < size < 1024 * 1024:
                raise ValueError("Invalid request length")
            data = json.loads(self.rfile.read(size))
            if self.path == "/cancel":
                job = identifier(data["job"])
                cancelled_jobs.append(job)
                pending = current
                if pending and job == pending[0]:
                    pending[1].set()
                result = {}
            elif self.path == "/run":
                result = submit(data)
            elif self.path == "/health":
                result = {"apps": catalog()}
            else:
                raise ValueError("Unknown route")
            body = json.dumps(result, allow_nan=False).encode()
            self.send_response(200)
        except Exception as error:
            # Native stderr can contain project data. Return a bounded error
            # to the caller and keep file details out of the container logs.
            if not isinstance(error, InterruptedError):
                print("Application request failed:", type(error).__name__, file=sys.stderr)
            self.send_response(400)
            body = json.dumps({"error": str(error)[:500]}).encode()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        with suppress(BrokenPipeError):
            self.wfile.write(body)


class Worker(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True

    def verify_request(self, request, address):
        peer = request.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12)
        return struct.unpack("3i", peer)[1] == 1000

    def service_actions(self):
        global active
        if lock.acquire(blocking=False):
            try:
                if active and (not active.alive() or time.monotonic() - active.last > 600):
                    active.close()
                    active = None
            finally:
                lock.release()


if __name__ == "__main__":
    isolate_display()
    os.umask(0o007)
    SOCKET.unlink(missing_ok=True)
    # emptyDir survives a single container restart. Retire only our stale
    # private display sockets, never directories owned by a live Runner job.
    for directory in SHARED.iterdir():
        if (directory.is_symlink() or not directory.is_dir() or directory.stat().st_uid != os.getuid()
                or not re.fullmatch(r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}", directory.name)):
            continue
        for name in ("input", "watch", "preview"):
            endpoint = directory / name
            if endpoint.is_socket():
                endpoint.unlink()
        if not any(directory.iterdir()):
            directory.rmdir()
    with Worker(str(SOCKET), Handler) as server:
        SOCKET.chmod(0o660)
        print("Ready for private application jobs")
        signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
        try:
            server.serve_forever()
        finally:
            if current:
                current[1].set()
            with lock:
                if active:
                    active.close()
            SOCKET.unlink(missing_ok=True)
