"""Prepare material assets on a copy, or edit the part selected in Three.js."""
import bpy
from pathlib import Path
import sys

out = Path('/tmp/native')
args = sys.argv[sys.argv.index('--') + 1:]
if not args:
    for obj in bpy.context.scene.objects:
        material = bpy.data.materials.new(obj['part_id'])
        material.diffuse_color = obj.color
        material.roughness = .25
        obj.data.materials.append(material)
    name = 'Preview'
else:
    selected, = args
    target, = [obj for obj in bpy.context.scene.objects if obj.get('part_id') == selected]
    material = target.active_material
    assert material.users == 1
    material.roughness = .62
    material.diffuse_color = (.94, .18, .035, 1)
    name = 'Finish'

bpy.ops.wm.save_as_mainfile(filepath=str(out / (name + '.blend')))
bpy.ops.export_scene.gltf(filepath=str(out / (name + '.glb')), export_apply=True, export_extras=True)
