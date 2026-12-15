"""FreeCAD adapter. Geometric values and feature positions use mm."""
from pathlib import Path
import math
import os
import re
import uuid

import FreeCAD as App
import Part

import mesh
from bridge import HOME, OUTPUT, SOURCE, request, respond, tick


def validate_design(p):
    length, width, height = p["length"], p["width"], p["height"]
    if min(length, width, height) <= 0:
        raise ValueError("The plate dimensions must be positive")
    holes = p["holes"]
    for i, hole in enumerate(holes):
        x, y, radius = hole["x"], hole["y"], hole["diameter"] / 2
        if min(x, length - x, y, width - y) <= radius:
            raise ValueError(f"Hole {i+1} intersects the edge of the plate")
        for other in holes[:i]:
            if math.hypot(x - other["x"], y - other["y"]) <= radius + other["diameter"] / 2:
                raise ValueError("Holes overlap or touch")


def build(p):
    validate_design(p)
    doc = App.newDocument('Part')
    vars = doc.addObject('App::VarSet', 'Dimensions')
    base = doc.addObject('Part::Box', 'Base')
    for field in ("Length", "Width", "Height"):
        name = "Plate" + field
        vars.addProperty("App::PropertyLength", name)
        setattr(vars, name, p[field.lower()])
        base.setExpression(field, "Dimensions." + name)
    cutters = []
    groups = {}
    for index, hole in enumerate(p["holes"]):
        group = hole["group"]
        if group not in groups:
            name = "Diameter" + str(index + 1)
            groups[group] = name
            vars.addProperty("App::PropertyLength", name)
            setattr(vars, name, hole["diameter"])
        radius = groups[group]
        if not math.isclose(getattr(vars, radius).Value, hole["diameter"]):
            raise ValueError("A linked hole group needs a single diameter")
        tool = doc.addObject("Part::Cylinder", "Drill")
        tool.addProperty("App::PropertyString", "FeatureId")
        tool.FeatureId = hole["id"]
        tool.Placement = App.Placement(App.Vector(hole["x"], hole["y"], -1), App.Rotation())
        tool.setExpression("Radius", "Dimensions." + radius + " / 2")
        tool.setExpression("Height", "Dimensions.PlateHeight + 2 mm")
        tool.Visibility = False
        cutters.append(tool)
    base.Visibility = not cutters
    if cutters:
        # validate_design excludes touching or intersecting tools. One cut
        # retains each cylinder's ID and expressions without a chain of solids.
        tool = cutters[0]
        if len(cutters) > 1:
            tool = doc.addObject("Part::Compound", "Cutters")
            tool.Links = cutters
            tool.Visibility = False
        cut = doc.addObject("Part::Cut", "Hole")
        cut.Base, cut.Tool = base, tool
        cut.Visibility = True
        # FeatureId is the identity. FreeCAD would otherwise append a numeric
        # suffix to repeated labels or names shared with generated features.
        preferences = App.ParamGet("User parameter:BaseApp/Preferences/Document")
        duplicate_labels = preferences.GetBool("DuplicateLabels", False)
        try:
            preferences.SetBool("DuplicateLabels", True)
            for cylinder, hole in zip(cutters, p["holes"], strict=True):
                cylinder.Label = hole["name"]
        finally:
            preferences.SetBool("DuplicateLabels", duplicate_labels)
    doc.recompute()
    return doc


def open_input(data):
    ext = data.get("input")
    if ext in ("step", "stp", "iges", "igs"):
        doc = App.newDocument('Imported')
        part = doc.addObject("Part::Feature", "Imported")
        part.Shape = Part.read(str(SOURCE.with_suffix("." + ext)))
        doc.recompute()
        return doc
    if ext == "FCStd":
        return App.openDocument(str(SOURCE.with_suffix(".FCStd")))
    raise ValueError("This operation needs a CAD model")


def tips(doc):
    doc.recompute()
    candidates = [item for item in doc.Objects if hasattr(item, "Shape") and not item.Shape.isNull()
                  and item.Shape.Solids and not any(hasattr(o, "Shape") and not o.Shape.isNull()
                                                   and o.Shape.Solids for o in item.InList)]
    if not candidates:
        raise ValueError("No solid to export. Check the last feature in FreeCAD.")
    return candidates


def get_shape(doc):
    candidates = tips(doc)
    if len(candidates) == 1:
        return candidates[0].Shape
    return Part.makeCompound([part.Shape for part in candidates])


def validate(shape):
    if not shape.isValid() or shape.Volume <= 0 or not shape.Solids:
        raise ValueError("FreeCAD could not rebuild a valid solid")
    bounds = shape.BoundBox
    return dict(solids=len(shape.Solids), volume=shape.Volume, faces=len(shape.Faces),
                bounds=[[bounds.XMin, bounds.YMin, bounds.ZMin], [bounds.XMax, bounds.YMax, bounds.ZMax]],
                cylinders=[dict(center=[f.Surface.Center.x, f.Surface.Center.y, f.Surface.Center.z],
                                diameter=2 * f.Surface.Radius, axis=list(f.Surface.Axis))
                           for f in shape.Faces if isinstance(f.Surface, Part.Cylinder)][:500])


def close(a, b):
    return math.isclose(a, b, abs_tol=1.e-5, rel_tol=1.e-7)


def check_plate(report, p):
    if len(report["cylinders"]) != len(p["holes"]) or report["solids"] != 1:
        raise ValueError("The exported holes differ from the design")
    lo, hi = report["bounds"]
    if any(not close(x, 0) for x in lo) or any(not close(v, p[a]) for v, a in zip(hi, ("length", "width", "height"))):
        raise ValueError("The plate bounds differ from the requested design")
    volume = p["length"] * p["width"] * p["height"]
    for hole in p["holes"]:
        if not any(close(hole["diameter"], face["diameter"]) and close(hole["x"], face["center"][0])
                   and close(hole["y"], face["center"][1]) and close(abs(face["axis"][2]), 1)
                   for face in report["cylinders"]):
            raise ValueError("The hole positions or diameters changed during recompute")
        volume -= math.pi * (hole["diameter"] / 2) ** 2 * p["height"]
    if not close(volume, report["volume"]):
        raise ValueError("The volume differs from the requested design")


def plate_from_document(doc, shape, previous):
    # Recover only the graph this adapter writes. A STEP cylinder by itself
    # provides no evidence of an editable feature or a shared diameter.
    base = doc.getObject("Base")
    dims = doc.getObject("Dimensions")
    if not base or base.TypeId != 'Part::Box' or not base.Placement.isIdentity():
        return None
    if not dims or dims.TypeId != 'App::VarSet' or dims.ExpressionEngine:
        return None
    if dict(base.ExpressionEngine) != {a: "Dimensions.Plate" + a for a in ("Length", "Width", "Height")}:
        return None
    p = dict(length=base.Length.Value, width=base.Width.Value, height=base.Height.Value, holes=[])
    tools = [o for o in doc.Objects if o.TypeId == 'Part::Cylinder']
    if len(tools) > 64 or len(doc.Objects) != 2 + len(tools) + min(len(tools), 2):
        return None
    if tools:
        cut = doc.getObject("Hole")
        if (not cut or cut.TypeId != 'Part::Cut' or cut.Base != base or cut.ExpressionEngine
                or not cut.Placement.isIdentity()):
            return None
        if len(tools) == 1:
            if cut.Tool != tools[0]:
                return None
        else:
            compound = doc.getObject("Cutters")
            if (not compound or compound.TypeId != 'Part::Compound' or cut.Tool != compound
                    or compound.ExpressionEngine or not compound.Placement.isIdentity()
                    or compound.Links != tools):
                return None
    known = {h["id"]: h for h in previous["holes"]} if previous else {}
    if previous and len(known) != len(tools):
        return None
    bindings = {}
    seen = set()
    for tool in tools:
        key = getattr(tool, "FeatureId", None)
        if not isinstance(key, str) or key in seen or previous and key not in known:
            return None
        try:
            if str(uuid.UUID(key)) != key:
                return None
        except ValueError:
            return None
        seen.add(key)
        expressions = dict(tool.ExpressionEngine)
        match = re.fullmatch(r"Dimensions\.(Diameter[1-9][0-9]*) / 2", expressions.get("Radius", ""))
        if not match or len(expressions) != 2 or expressions.get("Height") != "Dimensions.PlateHeight + 2 mm":
            return None
        if not tool.Placement.Rotation.isIdentity() or not close(tool.Placement.Base.z, -1):
            return None
        group = match.group(1)
        if group not in bindings:
            name = known[key]["group"] if previous else group
            bindings[group] = str(uuid.uuid4()) if name in bindings.values() else name
        title = tool.Label.strip()
        if not 0 < len(title) <= 100:
            return None
        p["holes"].append(dict(id=key, name=title, x=tool.Placement.Base.x, y=tool.Placement.Base.y,
                               diameter=tool.Radius.Value * 2, group=bindings[group]))
    try:
        validate_design(p)
        check_plate(validate(shape), p)
    except ValueError:
        return None
    return p


class DocumentChanges:
    """A GUI save may clear FreeCAD's modified flag without publishing a draft."""
    def __init__(self, document):
        self.document = document
        self.changed = False

    def mark(self, *args):
        self.changed = True

    slotChangedObject = slotCreatedObject = slotDeletedObject = mark
    slotChangedDocument = slotCreatedDocument = slotDeletedDocument = mark
    slotStartSaveDocument = slotFinishSaveDocument = mark
    slotUndoDocument = slotRedoDocument = slotOpenTransaction = mark


changes = None


def execute(data):
    doc = App.ActiveDocument
    if doc is None:
        raise ValueError("Open the project in FreeCAD first")
    action = data["action"]
    if action == "status":
        return dict(pid=os.getpid(), unchanged=changes is not None and
                    doc is changes.document and not changes.changed)
    shape = get_shape(doc)
    report = validate(shape)
    if action == 'manufacture':
        import MeshPart
        path = OUTPUT / 'mesh.stl'
        MeshPart.meshFromShape(Shape=shape, LinearDeflection=.05, AngularDeflection=.3,
                               Relative=False).write(str(path))
        return dict(checks=mesh.manufacture(path, data["target"]))
    design = data.get("design")
    if action == "verify":
        if design:
            check_plate(report, design)
        return dict(checks=report)
    if action == "checkpoint" or action == "import" and data.get("input") == "FCStd":
        design = plate_from_document(doc, shape, design)
    if design:
        check_plate(report, design)
    path = str(OUTPUT / 'source.FCStd')
    doc.saveCopy(path) if App.GuiUp else doc.saveAs(path)
    step = str(OUTPUT / 'preview.step')
    shape.exportStep(step)
    back = validate(Part.read(step))
    if not close(back["volume"], report["volume"]) or back["solids"] != report["solids"]:
        raise ValueError("STEP round trip changed the solid")
    if design:
        check_plate(back, design)
    if changes is not None and action == "checkpoint":
        changes.document = doc
        changes.changed = False
    return dict(engineVersion=".".join(App.Version()[:3]), checks=report, design=design)


def main():
    global changes
    data = request()
    (HOME / 'request.json').unlink()
    if data["action"] == "build":
        doc = build(data["design"])
    else:
        doc = open_input(data)
    if App.GuiUp:
        import FreeCADGui as Gui
        from PySide import QtCore
        Gui.getMainWindow().showFullScreen()
        # Files saved by freecadcmd need explicit view-provider visibility.
        leaves = tips(doc)
        if not any(obj.ViewObject.Visibility for obj in leaves):
            for obj in leaves:
                obj.ViewObject.Visibility = True
        doc.recompute()
        Gui.updateGui()
        view = Gui.activeDocument().activeView()
        view.viewAxonometric()
        view.fitAll()
        QtCore.QTimer.singleShot(450, view.fitAll)
        changes = DocumentChanges(doc)
        App.addDocumentObserver(changes)
        Gui.addDocumentObserver(changes)
        timer = QtCore.QTimer(Gui.getMainWindow())
        timer.timeout.connect(lambda: tick(execute))
        timer.start(120)
        Gui.priva_timer = timer
        respond(dict(pid=os.getpid(), engineVersion=".".join(App.Version()[:3])))
    else:
        respond(execute(data))
        App.closeDocument(doc.Name)
