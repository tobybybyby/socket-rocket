"""Re-imports the exported GLB files, counts them and renders them for comparison.

blender --background --factory-startup --python scripts/blender/validate_export.py -- <project-root> <out-dir>
"""
import json
import math
import os
import sys

import bpy
from mathutils import Vector

root, out_dir = (os.path.abspath(a) for a in sys.argv[sys.argv.index("--") + 1:][:2])
for ob in list(bpy.data.objects):
    bpy.data.objects.remove(ob)
report = {}
for name in ("warehouse-static-r2", "warehouse-templates"):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(root, "public", "models", name + ".glb"))
    new = [o for o in set(bpy.data.objects) - before if o.type == "MESH"]
    pts = [o.matrix_world @ Vector(c) for o in new for c in o.bound_box]
    report[name] = {
        "bytes": os.path.getsize(os.path.join(root, "public", "models", name + ".glb")),
        "objects": sorted(o.name for o in new),
        "triangles": sum(len(p.vertices) - 2 for o in new for p in o.data.polygons),
        "materials": len({m.name for o in new for m in o.data.materials if m}),
        "primitives": sum(max(1, len(o.data.materials)) for o in new),
        "min": [round(min(p[i] for p in pts), 2) for i in range(3)],
        "max": [round(max(p[i] for p in pts), 2) for i in range(3)],
    }
    if name == "warehouse-templates":
        for o in new:
            o.hide_render = True
report["images"] = [[i.name, list(i.size)] for i in bpy.data.images if i.users and i.size[0]]

scene = bpy.context.scene
scene.render.engine = "BLENDER_WORKBENCH"
scene.display.shading.light = "STUDIO"
scene.display.shading.color_type = "MATERIAL"
scene.render.resolution_x, scene.render.resolution_y = 1600, 1100
scene.view_settings.view_transform = "Standard"
cam = bpy.data.objects.new("c", bpy.data.cameras.new("c"))
scene.collection.objects.link(cam)
scene.camera = cam
cam.data.clip_end = 1000
for name, offset, ortho in (("export-top", (0, -0.01, 200), 118), ("export-isometric", (80, -80, 75), None)):
    cam.location = Vector(offset)
    cam.rotation_euler = (-cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.type = "ORTHO" if ortho else "PERSP"
    if ortho:
        cam.data.ortho_scale = ortho
    cam.data.lens = 40
    scene.render.filepath = os.path.join(out_dir, name + ".png")
    bpy.ops.render.render(write_still=True)
with open(os.path.join(root, "docs", "digital-twin", "export-validation.json"), "w", encoding="utf-8") as f:
    json.dump(report, f, indent=1)
print("VALID", json.dumps({k: {x: v[x] for x in ("bytes", "triangles", "materials", "primitives", "min", "max")} for k, v in report.items() if k != "images"}), len(report["images"]))
