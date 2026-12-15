"""Trusted Blender entry point. Commands come from the Runner's typed operation list."""
from pathlib import Path
import math
import os
import sys
import uuid

import bpy
from mathutils import Vector, Euler

sys.path.insert(0, str(Path(__file__).parent))
from bridge import HOME, OUTPUT, SOURCE, request, respond, tick
import mesh


def srgb(value):
    def convert(v):
        return v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4
    return tuple(convert(int(value[i:i+2], 16) / 255) for i in (1, 3, 5)) + (1,)


def hex_color(values):
    def convert(v):
        x = min(1, max(0, v))
        return round(255 * (12.92 * x if x < .0031308 else 1.055 * x ** (1 / 2.4) - .055))
    return "#" + "".join(f"{convert(v):02X}" for v in values[:3])


def shader_for(mat):
    if mat and mat.use_nodes:
        return next((node for node in mat.node_tree.nodes if node.type == 'BSDF_PRINCIPLED'), None)
    return None


def paint(obj, params):
    if not params:
        return
    if len(obj.data.materials) > 1:
        raise ValueError("Choose a material slot in Blender for this multi-material object")
    if obj.data.users > 1:
        obj.data = obj.data.copy()
    material = obj.active_material
    if not material:
        material = bpy.data.materials.new(obj.name)
        obj.data.materials.append(material)
    elif material.users > 1:
        material = material.copy()
        obj.active_material = material
    material.use_nodes = True
    node = shader_for(material)
    if not node:
        raise ValueError("This material uses a custom shader. Open it in Blender.")
    for key, socket, attr in (("color", "Base Color", "diffuse_color"),
                              ("roughness", "Roughness", "roughness"), ("metallic", "Metallic", "metallic")):
        if key not in params:
            continue
        if node.inputs[socket].is_linked:
            raise ValueError(f"{socket} is driven by a node. Edit it in Blender.")
        value = srgb(params[key]) if key == "color" else params[key]
        setattr(material, attr, value)
        node.inputs[socket].default_value = value


def identify():
    seen = set()
    objects = []
    for obj in bpy.context.scene.objects:
        if obj.type != 'MESH':
            continue
        key = obj.get("priva_id")
        if not isinstance(key, str) or len(key) != 36 or key in seen:
            key = str(uuid.uuid4())
            obj["priva_id"] = key
        try:
            uuid.UUID(key)
        except ValueError:
            key = str(uuid.uuid4())
            obj["priva_id"] = key
        seen.add(key)
        node = shader_for(obj.active_material)
        material = {}
        if node:
            for field, socket in (("color", "Base Color"), ("roughness", "Roughness"), ("metallic", "Metallic")):
                value = node.inputs[socket]
                if not value.is_linked:
                    material[field] = hex_color(value.default_value) if field == "color" else value.default_value
        objects.append(dict(id=key, name=obj.name, material=material, position=[n * 1000 for n in obj.location],
                            rotation=[math.degrees(a) for a in obj.rotation_euler], scale=list(obj.scale),
                            dimensions=[n * 1000 for n in obj.dimensions],
                            bevel=next((m.width * 1000 for m in obj.modifiers if m.type == 'BEVEL'), 0)))
    if not objects:
        raise ValueError("The scene has no mesh objects")
    if len(objects) > 1000:
        raise ValueError("The scene exceeds the 1,000 object limit")
    return objects


def primitive(item):
    kind = item['shape']
    if kind == 'box':
        bpy.ops.mesh.primitive_cube_add(size=1)
    elif kind == 'cylinder':
        bpy.ops.mesh.primitive_cylinder_add(vertices=80, radius=.5, depth=1)
    elif kind == 'sphere':
        bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=32, radius=.5)
    elif kind == 'torus':
        # Preserve a round tube for a thin, circular profile. With a thick
        # profile keep a central opening and let the dimensions control depth.
        x, y, depth = item["dimensions"]
        tube = min(.2, max(.001, depth / (2 * min(x, y))))
        bpy.ops.mesh.primitive_torus_add(major_radius=.5 - tube, minor_radius=tube, major_segments=80, minor_segments=16)
    elif kind == 'cone':
        bpy.ops.mesh.primitive_cone_add(vertices=64, radius1=.5, depth=1)
    else:
        raise ValueError("Unknown primitive")
    obj = bpy.context.object
    obj.name = item["name"]
    obj["priva_id"] = str(uuid.uuid4())
    if kind in ['sphere', 'torus']:
        for poly in obj.data.polygons:
            poly.use_smooth = True
    obj.dimensions = [n * .001 for n in item["dimensions"]]
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return obj


def edit(item):
    if item['op'] == 'add':
        obj = primitive(item)
    else:
        obj = next((o for o in bpy.context.scene.objects if o.get("priva_id") == item["objectId"]), None)
        if not obj:
            raise ValueError("The selected object is no longer in the scene")
        if item['op'] == 'remove':
            bpy.data.objects.remove(obj, do_unlink=True)
            return
    if "name" in item:
        obj.name = item["name"]
    if "rotation" in item:
        obj.rotation_mode = 'XYZ'
        obj.rotation_euler = [math.radians(n) for n in item["rotation"]]
    if "position" in item:
        obj.location = [n * .001 for n in item["position"]]
    if "scale" in item:
        obj.scale = item['scale']
    if "bevel" in item:
        modifier = next((m for m in obj.modifiers if m.type == 'BEVEL'), None)
        if item["bevel"]:
            if item["bevel"] * .002 >= min(obj.dimensions):
                raise ValueError("The bevel must be smaller than half the shortest dimension")
            modifier = modifier or obj.modifiers.new("Edge radius", 'BEVEL')
            modifier.width = item["bevel"] * .001
            modifier.segments = 6
            modifier.harden_normals = True
            if not any(m.type == 'WEIGHTED_NORMAL' for m in obj.modifiers):
                obj.modifiers.new("Finish", 'WEIGHTED_NORMAL')
        elif modifier:
            obj.modifiers.remove(modifier)
    paint(obj, item.get("material"))
    bpy.context.view_layer.update()


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.length_unit = "MILLIMETERS"
    scene.world = bpy.data.worlds.new('Studio')
    scene.world.color = (.47, .48, .52)


def open_source(data):
    ext = data.get("input")
    if not ext:
        reset()
        return
    path = str(SOURCE.with_suffix("." + ext))
    if ext == "blend":
        bpy.ops.wm.open_mainfile(filepath=path, load_ui=False, use_scripts=False)
        return
    reset()
    if ext in ("glb", "gltf"):
        bpy.ops.import_scene.gltf(filepath=path)
    elif ext in ("obj", "stl", "ply"):
        operator = {"obj": bpy.ops.wm.obj_import, "stl": bpy.ops.wm.stl_import, "ply": bpy.ops.wm.ply_import}[ext]
        operator(filepath=path, global_scale=data["unitScale"])
    else:
        raise ValueError("Unsupported Blender import")
    bpy.context.view_layer.update()


def frame(scene):
    points = [obj.matrix_world @ Vector(corner) for obj in scene.objects if obj.type == 'MESH' for corner in obj.bound_box]
    lo = Vector(min(p[i] for p in points) for i in range(3))
    hi = Vector(max(p[i] for p in points) for i in range(3))
    return (lo + hi) / 2, max(.001, (hi - lo).length)


def render(data):
    scene = bpy.context.scene
    target, span = frame(scene)
    if not scene.camera or data.get("frameAll", True):
        bpy.ops.object.camera_add(location=target + Vector((.85, -1.8, .65)) * span)
        camera = bpy.context.object
        camera.data.type = 'ORTHO'
        camera.data.ortho_scale = span * 1.12 * max(1, data["width"] / data["height"])
        camera.data.clip_start = span * .001
        camera.data.clip_end = span * 20
        camera.rotation_euler = (target - camera.location).to_track_quat('-Z', 'Y').to_euler()
        scene.camera = camera
    if not any(o.type == 'LIGHT' for o in scene.objects):
        for location, power in [((-1, -1, 1.6), 56), ((1, -1, .3), 21), ((.25, .9, 1.2), 40)]:
            bpy.ops.object.light_add(type='AREA', location=target + Vector(location) * span)
            light = bpy.context.object
            light.data.energy = power * span ** 2
            light.data.size = span
            light.rotation_euler = (target - light.location).to_track_quat('-Z', 'Y').to_euler()
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = data["samples"]
    scene.cycles.max_bounces = 4
    scene.cycles.use_denoising = False
    scene.render.resolution_x, scene.render.resolution_y = data["width"], data["height"]
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.film_transparent = True
    scene.render.filepath = str(OUTPUT / 'render.png')
    bpy.ops.render.render(write_still=True)
    return {"engineVersion": bpy.app.version_string}


def snapshot():
    bpy.context.view_layer.update()
    objects = identify()
    if bpy.data.libraries:
        raise ValueError("Make linked libraries local before saving this project")
    if any(image.source == 'FILE' and image.filepath and not image.packed_file for image in bpy.data.images):
        bpy.ops.file.pack_all()
        if any(image.source == 'FILE' and image.filepath and not image.packed_file for image in bpy.data.images):
            raise ValueError("Pack missing images into the Blender file before import")
    bpy.context.preferences.filepaths.save_version = 0
    if 'FINISHED' not in bpy.ops.wm.save_as_mainfile(filepath=str(OUTPUT / 'source.blend'), copy=True):
        raise ValueError("Blender could not create the checkpoint")
    bpy.ops.export_scene.gltf(filepath=str(OUTPUT / 'preview.glb'), export_format='GLB',
                              export_extras=True, export_apply=True, use_visible=True,
                              export_cameras=False, export_lights=False)
    return {"engineVersion": bpy.app.version_string, "objects": objects}


# Ctrl+S can clear is_dirty without creating a Priva checkpoint. Keep a
# separate marker for saves, file replacements and undo/redo operations.
changed = False


@bpy.app.handlers.persistent
def mark_changed(*args):
    global changed
    changed = True


def execute(data):
    global changed
    if data["action"] == "status":
        return {"dirty": bpy.data.is_dirty, "pid": os.getpid(), "mode": bpy.context.mode,
                "unchanged": not changed and not bpy.data.is_dirty and bpy.context.mode == 'OBJECT'}
    if bpy.context.mode != 'OBJECT':
        raise ValueError("Switch to Object Mode before saving or editing the scene")
    if data["action"] == "render":
        return render(data)
    if data["action"] == "manufacture":
        path = OUTPUT / 'mesh.stl'
        bpy.ops.wm.stl_export(filepath=str(path), global_scale=1000, ascii_format=False,
                              use_scene_unit=False, apply_modifiers=True)
        return {"checks": mesh.manufacture(path, data["target"])}
    if data['action'] == "verify":
        return {"objects": identify(), "engineVersion": bpy.app.version_string}
    edits = data.get("edits", [])
    if edits and not bpy.app.background:
        bpy.ops.ed.undo_push(message="Before Priva edit")
    try:
        for item in edits:
            edit(item)
        result = snapshot()
        changed = False
        if edits and not bpy.app.background:
            bpy.ops.ed.undo_push(message="Priva edit")
        return result
    except Exception:
        if edits and not bpy.app.background:
            bpy.ops.ed.undo_push(message="Rejected Priva edit")
            bpy.ops.ed.undo()
        raise


data = request()
(HOME / 'request.json').unlink()
open_source(data)
if bpy.app.background:
    try:
        respond(execute(data))
    except Exception as error:
        respond({"error": str(error)[:500]})
        raise
else:
    bpy.context.preferences.view.show_splash = False
    bpy.context.preferences.system.viewport_aa = 'FXAA'
    target, span = frame(bpy.context.scene)
    for area in bpy.context.window_manager.windows[0].screen.areas:
        if area.type == 'VIEW_3D':
            view = area.spaces.active
            view.shading.color_type = 'MATERIAL'
            view.region_3d.view_location = target
            view.region_3d.view_distance = span * 1.55
            view.region_3d.view_rotation = Euler((1.24, 0, .44), 'XYZ').to_quaternion()
    def run():
        tick(execute)
        return .1
    for handlers in (bpy.app.handlers.save_pre, bpy.app.handlers.load_pre, bpy.app.handlers.undo_pre,
                     bpy.app.handlers.redo_pre):
        handlers.append(mark_changed)
    bpy.app.timers.register(run, persistent=True)
    respond({"pid": os.getpid(), "engineVersion": bpy.app.version_string})
