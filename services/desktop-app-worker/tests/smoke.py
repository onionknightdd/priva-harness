"""Exercise the actual worker as the Runner uid inside an isolated Linux container."""
from contextlib import ExitStack
from concurrent.futures import ThreadPoolExecutor
import base64
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import socket
import struct
import tempfile
import threading
import time
import uuid
from xml.etree import ElementTree
import zipfile

import mesh


ROOT = Path("/run/priva-apps")


def uid():
    return str(uuid.uuid4())


def post(path, data, expected=200):
    conn = HTTPConnection("localhost", timeout=100)
    conn.sock = socket.socket(socket.AF_UNIX)
    conn.sock.connect(str(ROOT / "worker.sock"))
    conn.request("POST", path, json.dumps(data))
    response = conn.getresponse()
    result = json.load(response)
    assert response.status == expected, result
    return result


def exercise(engine, files):
    blender = engine == "blender"
    ext = "blend" if blender else "FCStd"
    design = dict(length=80, width=30, height=5, holes=[
        dict(id=uid(), x=x, y=15, diameter=4.2, group="pair", name="安装孔") for x in (15, 65)])

    def run(action, source=None, **args):
        directory = ROOT / uid()
        directory.mkdir(mode=0o770)
        files.callback(shutil.rmtree, directory)
        if source:
            shutil.copyfile(source / ("source." + ext), directory / ("input." + ext))
            args["input"] = ext
        result = post("/run", dict(engine=engine, action=action, job=directory.name, **args))
        print(engine, action, str(result)[:140])
        return directory, result

    box = dict(op="add", shape="box", dimensions=[60, 20, 12], name="Body",
               bevel=2, material=dict(color="#F97316", roughness=.53, metallic=.27))
    folder, made = run("build", **(dict(edits=[box]) if blender else dict(design=design)))
    _, checked = run("verify", folder, **({} if blender else dict(design=design)))
    if blender:
        assert checked["objects"] == made["objects"]
        png, _ = run("render", folder, width=160, height=128, samples=1, frameAll=True)
        assert (png / "render.png").read_bytes().startswith(b"\x89PNG")
    else:
        assert checked["checks"]["solids"] == 1
    _, reopened = run("import", folder)
    if blender:
        assert reopened["objects"] == made["objects"]
    else:
        holes = reopened["design"]["holes"]
        assert [h["id"] for h in holes] == [h["id"] for h in design["holes"]]
        assert [h["name"] for h in holes] == [h["name"] for h in design["holes"]]
        assert len({h["group"] for h in holes}) == 1
        assert all(h["diameter"] == 4.2 for h in holes)
    exported, bundle = run("manufacture", folder, target="bundle")
    for target in ("check", "stl", "3mf"):
        exported_one, single = run("manufacture", folder, target=target)
        assert single["checks"] == bundle["checks"]
        assert sorted(f.name for f in exported_one.glob("mesh.*")) == ([] if target == "check" else ["mesh." + target])
    with zipfile.ZipFile(exported / "mesh.3mf") as zipped:
        assert zipped.testzip() is None
        model = ElementTree.fromstring(zipped.read("3D/3dmodel.model"))
        assert model.attrib["unit"] == "millimeter"
        xyz = [tuple(float(v.attrib[a]) for a in "xyz") for v in model.iterfind(".//{*}vertex")]
        extents = [round(max(axis) - min(axis), 4) for axis in zip(*xyz)]
        assert extents == ([60, 20, 12] if blender else [80, 30, 5]), extents
        assert len(model.findall(".//{*}triangle")) == mesh.validate(exported / "mesh.stl")["triangles"]
    session = uid()
    _, live = run("open", folder, session=session)
    try:
        assert run("observe", session=session)[1]["image"].startswith("/9j/")
        run("act", session=session, inputEvent=dict(type="move", x=480, y=350))
        for channel in ("preview", "watch", "input"):
            with socket.socket(socket.AF_UNIX) as connection:
                connection.settimeout(8)
                connection.connect(str(ROOT / session / channel))
                assert connection.recv(12).startswith(b"RFB ")
        _, state = run("status", session=session)
        assert state["pid"] == live["pid"] and state["unchanged"] is True
        if blender:
            change = dict(op="update", objectId=checked["objects"][0]["id"], position=[2, 4, 0])
            run("edit", session=session, edits=[change])
        run("release", session=session)
        snap, result = run("checkpoint", session=session, **({} if blender else dict(design=design)))
        _, checked = run("verify", snap, **({} if blender else dict(design=design)))
        if blender:
            assert [round(n, 5) for n in checked["objects"][0]["position"]] == [2, 4, 0]
        else:
            assert result["design"] == design, result
        assert run("ping", session=session)[1]["pid"] == live["pid"]
    finally:
        run("close", session=session)
    assert not (ROOT / session).exists()
    run("close", session=session)


def test_mesh():
    with tempfile.TemporaryDirectory() as temp:
        stl = Path(temp) / "flat.stl"
        stl.write_bytes(bytes(80) + struct.pack("<I12fH", 1, 0, 0, 1, 0, 0, 0, 1, 1, 1, 2, 2, 2, 0))
        report = mesh.validate(stl)
        assert report["degenerate"] == 1 and report["openEdges"] == 3
        abc = (0., 0., 0., 1., 0., 0., 0., 1., 0.)
        acb = (-0., 0., 0., 0., 1., 0., 1., 0., 0.)
        for faces, opened, winding in [([abc, acb], 0, 0), ([abc, abc], 0, 3), ([abc, acb, acb], 3, 3),
                                       ([abc, acb, abc, acb], 3, 0), ([(0.,) * 9], 1, 1)]:
            stl.write_bytes(bytes(80) + struct.pack("<I", len(faces)) +
                            b"".join(struct.pack("<12fH", 0., 0., 1., *face, 0) for face in faces))
            report = mesh.validate(stl)
            assert report["openEdges"] == opened and report["windingErrors"] == winding, report


test_mesh()
os.umask(0o007)
assert os.getuid() == 1000
assert {app["id"] for app in post("/health", {})["apps"]} == {"freecad", "blender", "mousepad", "chrome"}


def test_chrome():
    # The probe has --network none. A page on its own loopback exercises
    # direct HTTP and real cookies without depending on an external site.
    visits = {}
    visited = threading.Event()

    class Page(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.send_header("Set-Cookie", "visit=1; Path=/; Max-Age=3600")
            self.end_headers()
            self.wfile.write(b"<title>Streaming Apps</title><p>Chrome test</p>")
            if self.path in ("/first", "/same", "/fresh"):
                visits[self.path] = self.headers.get("Cookie")
                visited.set()

    with ThreadingHTTPServer(("127.0.0.1", 0), Page) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            for paths in (("/first", "/same"), ("/fresh",)):
                session = uid()

                def browser(action, **extra):
                    return post("/run", dict(engine="chrome", action=action, job=uid(), session=session, **extra))

                opened = browser("open")
                try:
                    for path in paths:
                        visited.clear()
                        browser("act", inputEvent=dict(type="key", modifiers=["ctrl"], key="l"))
                        browser("act", inputEvent=dict(type="type", text=f"http://127.0.0.1:{server.server_port}{path}"))
                        browser("act", inputEvent=dict(type="key", key="Return"))
                        assert visited.wait(8), path
                        assert browser("ping")["pid"] == opened["pid"]
                        assert base64.b64decode(browser("observe")["image"]).startswith(b"\xff\xd8\xff")
                    if "/same" in paths:
                        browser("act", inputEvent=dict(type="key", modifiers=["ctrl"], key="n"))
                        deadline = time.monotonic() + 5
                        while not browser("observe")["dialog"]:
                            assert time.monotonic() < deadline, "Expected a second browser window"
                            time.sleep(.1)
                    browser("quit")
                finally:
                    browser("close")
                assert not (ROOT / session).exists()
        finally:
            server.shutdown()
    assert visits == {"/first": None, "/same": "visit=1", "/fresh": None}, visits


def test_editor():
    directory = ROOT / uid()
    directory.mkdir(mode=0o770)
    try:
        session = uid()
        text = "Streaming Apps 测试".encode("utf-8")
        (directory / "input.txt").write_bytes(text)

        def editor(action, **extra):
            return post("/run", dict(engine="mousepad", action=action, job=directory.name, session=session, **extra))

        opened = editor("open", input="txt")
        for channel in ("preview", "watch", "input"):
            with socket.socket(socket.AF_UNIX) as stream:
                stream.settimeout(8)
                stream.connect(str(ROOT / session / channel))
                assert stream.recv(12).startswith(b"RFB ")
        frame = editor("observe")
        assert (frame["width"], frame["height"]) == (1280, 800)
        assert base64.b64decode(frame["image"]).startswith(b"\xff\xd8\xff")
        cancelled = uid()
        post("/cancel", dict(job=cancelled))
        result = post("/run", dict(engine="mousepad", action="act", job=cancelled, session=session,
                                   inputEvent=dict(type="type", text="stale")), 400)
        assert "interrupted" in result["error"]

        # Revoke a drag while the helper is running. This must leave the
        # working copy and display alive and accept subsequent keyboard input.
        job = uid()
        with ThreadPoolExecutor(1) as pool:
            drag = dict(type="drag", x=10, y=150, to=dict(x=900, y=650), modifiers=["shift"])
            running = pool.submit(post, "/run", dict(engine="mousepad", action="act", job=job,
                                                      session=session, inputEvent=drag), 400)
            time.sleep(.07)
            post("/cancel", dict(job=job))
            assert "interrupted" in running.result()["error"]
        assert editor("ping")["pid"] == opened["pid"]
        editor("act", inputEvent=dict(type="click", x=150, y=155))
        editor("act", inputEvent=dict(type="key", modifiers=["ctrl"], key="a"))
        text = "Streaming Apps\n用户接管后交还".encode()
        editor("act", inputEvent=dict(type="type", text=text.decode()))
        editor("act", inputEvent=dict(type="key", modifiers=["ctrl"], key="s"))
        time.sleep(.3)
        editor("release")
        editor("export")
        assert (directory / "saved").read_bytes() == text
        editor("quit")
        editor("close")
        assert not (ROOT / session).exists()
    finally:
        shutil.rmtree(directory)


test_editor()
test_chrome()
for engine in ("blender", "freecad"):
    with ExitStack() as files:
        exercise(engine, files)
