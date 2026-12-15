"""Installed apps and fixed launch arguments. No user-supplied executable or flags."""
import shutil

APPS = {
    "mousepad": dict(name="Mousepad", kind="file", description="Read or edit plain text, Markdown, JSON or CSV.",
                     extensions=["txt", "md", "json", "csv", "log", "xml", "yaml", "yml"]),
    "chrome": dict(name="Google Chrome", kind="file", extensions=[],
                   description="Browse HTTP/HTTPS sites in a new temporary Chrome profile on the container network. No local files or shared desktop logins. Navigate via Ctrl+L."),
    "blender": dict(name="Blender", kind="project", description="Edit mesh assets and 3D scenes. Specify units for OBJ, STL and PLY.",
                    extensions=["blend", "glb", "gltf", "ply", "obj", "stl"]),
    "freecad": dict(name="FreeCAD", kind="project", description="Inspect and edit precise CAD parts and solids.",
                    extensions=["FCStd", "step", "stp", "igs", "iges"]),
}


def catalog():
    return [dict(app, id=key, extensions=[ext.lower() for ext in app["extensions"]])
            for key, app in APPS.items() if shutil.which(key)]


def command(engine, root, interactive, document):
    if engine == "mousepad" and interactive:
        return ["mousepad", "--disable-server", "--opening-mode=window"] + ([str(document)] if document else [])
    if engine == "chrome" and interactive and not document:
        # Like the desktop, this non-privileged Pod cannot create user namespaces.
        # The worker still restricts files and process access before exec.
        return ["chrome", "--no-sandbox", "--no-first-run", "--no-default-browser-check",
                "--password-store=basic", "--disable-background-networking", "--disable-sync",
                "--disable-extensions", "--disable-component-extensions-with-background-pages",
                "--renderer-process-limit=2", "--disable-gpu", "--force-renderer-accessibility", "about:blank"]
    if engine == "blender":
        args = ["blender", "--factory-startup", "--disable-autoexec", "-t", "2"]
        args += ["-p", "0", "0", "1280", "800"] if interactive else ["-b"]
        return args + ["--python-exit-code", "1", "--python", str(root / "blender.py")]
    if engine == "freecad":
        return ["freecad" if interactive else "freecadcmd", str(root / "entry.FCMacro")]
    raise ValueError("Unsupported application")
