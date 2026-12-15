"""One private Computer Use REPL for the lifetime of an observed app."""
from contextlib import suppress
import json
import os
from pathlib import Path
import select
import signal
import subprocess
import tempfile
import time

NODE = "/opt/cua_node/bin/node"
MODULES = "/opt/cua_node/lib/node_modules"


class AppRepl:
    def __init__(self, env):
        # The app can write its own HOME. Keep REPL state outside it.
        self.directory = tempfile.TemporaryDirectory(prefix="app-cua-")
        home = self.directory.name
        self.process = subprocess.Popen(
            [NODE, MODULES + "/@oai/cua-repl/bin/cua-repl.mjs"],
            env={**env, "HOME": home, "TMPDIR": home, "NODE_REPL_NODE_PATH": NODE,
                 "NODE_REPL_NODE_MODULE_DIRS": MODULES, "NODE_REPL_TRUSTED_CODE_PATHS": MODULES,
                 "CUA_REPL_ENABLED_SURFACES": "computer", "CUA_REPL_NODE_REPL_PATH": NODE + "_repl"},
            cwd=home, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            start_new_session=True)
        self.buffer = bytearray()
        self.sequence = 0
        self.window = None

    def close(self):
        # A pending Sky operation can outlive the REPL itself. Stop the entire
        # group before acknowledging a takeover or releasing pressed inputs.
        with suppress(ProcessLookupError):
            os.killpg(self.process.pid, signal.SIGKILL)
        self.process.wait()
        self.process.stdin.close()
        self.process.stdout.close()
        self.directory.cleanup()

    def _rpc(self, cancelled, method, params):
        if cancelled.is_set():
            raise InterruptedError("Application input interrupted")
        message = dict(jsonrpc="2.0", method=method, params=params)
        if method != "notifications/initialized":
            self.sequence += 1
            message["id"] = self.sequence
        self.process.stdin.write(json.dumps(message).encode() + b"\n")
        self.process.stdin.flush()
        if "id" not in message:
            return
        deadline = time.monotonic() + 15
        while True:
            if cancelled.is_set():
                raise InterruptedError("Application input interrupted")
            if time.monotonic() >= deadline:
                raise TimeoutError("CUA timed out. Observe the application before continuing.")
            end = self.buffer.find(b"\n")
            if end < 0:
                if not select.select([self.process.stdout], [], [], .025)[0]:
                    continue
                chunk = os.read(self.process.stdout.fileno(), 65536)
                if not chunk or len(self.buffer) + len(chunk) > 8 * 1024 * 1024:
                    raise RuntimeError("Unexpected CUA response. Observe the application again.")
                self.buffer.extend(chunk)
                continue
            response = json.loads(self.buffer[:end])
            del self.buffer[:end + 1]
            if "id" not in response:
                continue
            if response["id"] != self.sequence or "result" not in response:
                raise RuntimeError("CUA request failed. Observe the application again.")
            return response["result"]

    def _js(self, cancelled, code):
        result = self._rpc(cancelled, "tools/call", dict(name="js", arguments=dict(
            code=code, title="Controlling the application window")))
        if result.get("isError"):
            raise ValueError("CUA could not use the observed window or element. Observe again before continuing.")
        return result["content"]

    def observe(self, window, screenshot, cancelled):
        if not self.sequence:
            self._rpc(cancelled, "initialize", dict(protocolVersion="2025-06-18", capabilities={},
                      clientInfo=dict(name="application-control", version="1.0")))
            self._rpc(cancelled, "notifications/initialized", {})
        if self.window != window:
            # getApp emits API documentation followed by the initial AX tree.
            content = self._js(cancelled, f"var app = await cua.getApp({{windowId:{window}}})")
            self.window = window
            content = content[-1:]
            if screenshot:
                content.extend(self._js(cancelled, "await app.getScreenshot()"))
        elif screenshot:
            content = self._js(cancelled, "await app.getAXStateAndScreenshot({disableDiffing:true})")
        else:
            content = self._js(cancelled, "await app.getAXState({disableDiffing:true})")
        ax = "\n".join(item["text"] for item in content if item["type"] == "text")
        if len(ax) > 30_000:
            ax = ax[:20_000] + "\n[Tree truncated. Use a screenshot for missing controls.]\n" + ax[-9800:]
        result = {"ax": ax or "No accessible controls. Request a screenshot."}
        if screenshot:
            # Sky leaves a copy in TMPDIR even though the REPL returns the bytes.
            for path in Path(self.directory.name).glob("*.jpg"):
                path.unlink()
            images = [c["data"] for c in content if c.get("mimeType") == "image/jpeg"]
            if len(images) != 1 or len(images[0]) > 3_000_000:
                raise ValueError("Unexpected application screenshot")
            result["image"] = images[0]
        return result

    def input(self, event, cancelled):
        # Only fixed API calls reach the REPL. Arguments are JSON data, never
        # statements, environment settings, app names or window selectors.
        kind = event["type"]
        modifiers = event.get("modifiers", [])
        if kind == "key":
            method, args = "pressKey", ["+".join([*modifiers, event["key"]])]
        elif kind == "type":
            method, args = "typeText", [event["text"]]
            if "element" in event:
                args.append(event["element"])
        elif kind == "drag":
            method, args = "drag", [point(event), point(event["to"])]
        elif kind in ("click", "scroll"):
            target = event["element"] if "element" in event else point(event)
            if kind == "scroll":
                method, args = "scroll", [target, event["direction"], {"pixels": event["steps"] * 100}]
            else:
                options = dict(mouseButton=event.get("button", "left"), clickCount=event.get("count", 1))
                if modifiers:
                    options["key"] = "+".join(modifiers)
                method, args = "click", [target, options]
        else:
            raise ValueError("Invalid input action")
        self._js(cancelled, f"await app.{method}(...{json.dumps(args)})")


def point(target):
    return [target["x"], target["y"]]
