"""Small offline Blender fixture. Only fixed probe operations are accepted."""
import bpy
from mathutils import Euler
import json
import os
from pathlib import Path

home = Path('/tmp/native')
bpy.context.preferences.system.viewport_aa = os.environ['PROBE_AA']
bpy.context.preferences.view.show_splash = False
bpy.context.preferences.view.show_tooltips = False
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)


def part(name, coords, size, color, width):
    bpy.ops.mesh.primitive_cube_add(size=1, location=coords)
    obj = bpy.context.object
    obj.name = name
    obj.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.color = color
    bevel = obj.modifiers.new('Edge radius', 'BEVEL')
    bevel.width = width
    bevel.segments = 8
    obj['part_id'] = name
    return obj


ink = (.055, .072, .095, 1)
cream = (.91, .85, .73, 1)
apricot = (1, .26, .05, 1)
body = part('Body', (0, 0, 0), (3.7, 1.18, 2.3), cream, .27)
part('Grip', (-1.23, -.42, 0), (.94, .57, 2.14), ink, .16)
part('Shutter', (-1.24, 0, 1.18), (.52, .55, .18), apricot, .085)
part('Finder', (.92, -.605, .77), (.85, .13, .39), ink, .06)
for name, y, radius, color in [('Mount', -.62, .9, ink), ('Ring', -.8, .79, apricot),
                                ('Barrel', -.99, .72, ink), ('Glass', -1.13, .54, (.025, .17, .24, 1))]:
    bpy.ops.mesh.primitive_cylinder_add(vertices=80, radius=radius, depth=.24,
                                        location=(.28, y, -.14), rotation=(1.57079633, 0, 0))
    obj = bpy.context.object
    obj.name, obj.color = name, color
    obj['part_id'] = name
    bevel = obj.modifiers.new('Rim', 'BEVEL')
    bevel.width, bevel.segments = .04, 4
bpy.ops.object.select_all(action='DESELECT')
body.select_set(True)
bpy.context.view_layer.objects.active = body
area = next(a for a in bpy.context.screen.areas if a.type == 'VIEW_3D')
view = area.spaces.active
view.shading.color_type = 'OBJECT'
view.region_3d.view_distance = 7.2
view.region_3d.view_rotation = Euler((1.24, 0, .44), 'XYZ').to_quaternion()
bpy.ops.wm.save_as_mainfile(filepath=str(home / 'Camera.blend'))


def tick():
    command = home / 'request'
    if command.exists():
        op = command.read_text()
        command.unlink()
        if op == 'finish':
            body.color = (.13, .5, .79, 1)
            area.tag_redraw()
        elif op == 'preferences':
            bpy.ops.screen.userpref_show()
        elif op == 'save':
            bpy.ops.wm.save_as_mainfile(filepath=str(home / 'Camera.blend'))
        elif op != 'inspect':
            raise ValueError(op)
        result = dict(pid=os.getpid(), mode=body.mode, color=list(body.color),
                      antialiasing=bpy.context.preferences.system.viewport_aa,
                      windows=len(bpy.context.window_manager.windows),
                      rotation=list(view.region_3d.view_rotation), meshes=len(bpy.data.objects))
        (home / 'next').write_text(json.dumps(result))
        (home / 'next').rename(home / 'reply')
    return .1


bpy.app.timers.register(tick)
