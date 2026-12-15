"""Reference renders of the unmodified model.

blender --background --factory-startup --disable-autoexec <file.blend> --python render_reference.py -- <out-dir> [only]
"""
import math
import os
import sys

import bpy
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1:]
out_dir = os.path.abspath(args[0])
only = args[1] if len(args) > 1 else None
S = 1 / 22.0  # model units per metre

scene = bpy.context.scene
scene.render.engine = "BLENDER_WORKBENCH"
shade = scene.display.shading
shade.light = "STUDIO"
shade.color_type = "MATERIAL"
shade.show_shadows = False
shade.show_cavity = True
scene.render.resolution_x, scene.render.resolution_y = 1600, 1100
scene.render.film_transparent = False
scene.view_settings.view_transform = "Standard"

cam_data = bpy.data.cameras.new("ref")
cam = bpy.data.objects.new("ref", cam_data)
scene.collection.objects.link(cam)
scene.camera = cam

# name: (target metres, offset metres, orthographic width in metres or None)
VIEWS = {
    "top": ((0, 0, 0), (0, -0.01, 200), 118),
    "front": ((0, 0, 0), (0, -95, 70), None),
    "isometric": ((0, 5, 0), (80, -80, 75), None),
    "reserve": ((-5, 28, 2), (0, -38, 26), None),
    "picking": ((-5, 3, 1), (0, -22, 18), None),
    "inbound": ((20, -10, 1), (14, -28, 22), None),
    "outbound": ((-22, -10, 1), (-14, -28, 22), None),
    "annex": ((-42, 17, 1), (22, -18, 34), None),
}
for name, (target, offset, ortho) in VIEWS.items():
    if only and name not in only.split(","):
        continue
    t = Vector(target) * S
    cam.location = t + Vector(offset) * S
    cam.rotation_euler = (t - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam_data.type = "ORTHO" if ortho else "PERSP"
    if ortho:
        cam_data.ortho_scale = ortho * S
    cam_data.lens = 40
    cam_data.clip_start, cam_data.clip_end = 0.01, 1000
    scene.render.filepath = os.path.join(out_dir, name + ".png")
    bpy.ops.render.render(write_still=True)
    print("RENDERED", name)
