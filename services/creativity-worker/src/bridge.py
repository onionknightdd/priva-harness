"""Single-consumer inbox polled from the application's main thread."""
import json
import os
from pathlib import Path
import traceback

HOME = Path(os.environ["HOME"])
SOURCE = HOME / "input"
OUTPUT = HOME / "result"
OUTPUT.mkdir(exist_ok=True)


def request():
    return json.loads((HOME / "request.json").read_text())


def respond(result):
    path = HOME / "pending-reply"
    path.write_text(json.dumps(result, allow_nan=False))
    path.replace(HOME / "reply.json")


def tick(execute):
    if not (HOME / "request.json").exists():
        return
    try:
        data = request()
        (HOME / "request.json").unlink()
        respond(execute(data))
    except Exception as error:
        traceback.print_exc()
        respond({"error": str(error)[:500] or type(error).__name__})
