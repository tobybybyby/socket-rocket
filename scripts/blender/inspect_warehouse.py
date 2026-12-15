"""Read-only inventory of the warehouse .blend.

blender --background --factory-startup --disable-autoexec <file.blend> --python inspect_warehouse.py -- <out.json>
The file is never saved.
"""
import json
import sys
from collections import Counter

import bpy
from mathutils import Vector

out_path = sys.argv[sys.argv.index("--") + 1]


def round3(v):
    return [round(float(x), 3) for x in v]


def bounds(ob):
    if ob.type not in {"MESH", "CURVE", "FONT", "SURFACE", "META"}:
        return None
    pts = [ob.matrix_world @ Vector(c) for c in ob.bound_box]
    lo = [min(p[i] for p in pts) for i in range(3)]
    hi = [max(p[i] for p in pts) for i in range(3)]
    return lo, hi


def tris(mesh):
    return sum(len(p.vertices) - 2 for p in mesh.polygons)


scene = bpy.context.scene
in_scene = {o.name for o in scene.collection.all_objects}
mesh_tris = {m.name: tris(m) for m in bpy.data.meshes}

objects = []
for ob in bpy.data.objects:
    b = bounds(ob) if ob.name in in_scene else None
    objects.append({
        "name": ob.name,
        "type": ob.type,
        "inScene": ob.name in in_scene,
        "hiddenViewport": ob.hide_viewport or (ob.name in in_scene and ob.hide_get()),
        "hiddenRender": ob.hide_render,
        "parent": ob.parent.name if ob.parent else None,
        "collections": [c.name for c in ob.users_collection],
        "data": ob.data.name if ob.data else None,
        "instance": ob.instance_collection.name if ob.instance_type == "COLLECTION" and ob.instance_collection else None,
        "location": round3(ob.matrix_world.translation),
        "rotation": round3(ob.matrix_world.to_euler()),
        "scale": round3(ob.matrix_world.to_scale()),
        "min": round3(b[0]) if b else None,
        "max": round3(b[1]) if b else None,
        "tris": mesh_tris.get(ob.data.name) if ob.type == "MESH" else 0,
        "materials": [s.material.name for s in ob.material_slots if s.material],
        "modifiers": [m.type for m in ob.modifiers],
    })


def collection_tree(c):
    return {"name": c.name, "objects": len(c.objects), "children": [collection_tree(x) for x in c.children]}


visible = [o for o in objects if o["inScene"] and not o["hiddenRender"] and o["min"]]
lo = [min(o["min"][i] for o in visible) for i in range(3)]
hi = [max(o["max"][i] for o in visible) for i in range(3)]

images = [{
    "name": i.name, "size": list(i.size), "packed": bool(i.packed_file), "path": i.filepath,
    "missing": not i.packed_file and i.source == "FILE" and not __import__("os").path.exists(bpy.path.abspath(i.filepath)),
    "users": i.users,
} for i in bpy.data.images]

materials = []
for m in bpy.data.materials:
    nodes = Counter(n.bl_idname for n in m.node_tree.nodes) if m.node_tree else {}
    bsdf = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None) if m.node_tree else None
    materials.append({
        "name": m.name, "users": m.users, "nodes": dict(nodes),
        "baseColor": round3(bsdf.inputs["Base Color"].default_value) if bsdf else round3(m.diffuse_color),
        "alpha": round(float(bsdf.inputs["Alpha"].default_value), 3) if bsdf else 1,
        "textures": [n.image.name for n in m.node_tree.nodes if n.type == "TEX_IMAGE" and n.image] if m.node_tree else [],
    })

usage = Counter(o["data"] for o in objects if o["type"] == "MESH" and o["inScene"])
report = {
    "blender": bpy.app.version_string,
    "fileVersion": list(bpy.data.version),
    "scenes": [s.name for s in bpy.data.scenes],
    "units": {"system": scene.unit_settings.system, "scaleLength": scene.unit_settings.scale_length},
    "bounds": {"min": lo, "max": hi, "size": [round(hi[i] - lo[i], 3) for i in range(3)]},
    "counts": {
        "objects": len(bpy.data.objects), "inScene": len(in_scene), "meshes": len(bpy.data.meshes),
        "materials": len(bpy.data.materials), "images": len(bpy.data.images),
        "byType": dict(Counter(o["type"] for o in objects)),
        "trianglesAsPlaced": sum(o["tris"] or 0 for o in visible),
        "trianglesUniqueMeshes": sum(mesh_tris[m] for m in usage),
    },
    "libraries": [l.filepath for l in bpy.data.libraries],
    "collections": collection_tree(scene.collection),
    "cameras": [o["name"] for o in objects if o["type"] == "CAMERA"],
    "lights": [o["name"] for o in objects if o["type"] == "LIGHT"],
    "meshUsage": {k: v for k, v in usage.most_common() if v > 1},
    "objects": objects,
    "materials": materials,
    "images": images,
}
with open(out_path, "w", encoding="utf-8") as f:
    json.dump(report, f, ensure_ascii=False, indent=1)
print("INSPECT_DONE", json.dumps(report["counts"]), json.dumps(report["bounds"]), report["units"])
