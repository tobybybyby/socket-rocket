"""Rules that sort the source model into fixed scenery and movable things.

The model's object names are mostly generic (Cube.035, Sketchfab_model.014), so the rules
use materials, size and position. Sizes are in metres after scaling.
"""
import bpy
from mathutils import Vector

SCALE = 22.0  # metres per model unit: 110 m site / 5.0 units (MODEL_AUDIT.md)


def root_of(ob):
    while ob.parent:
        ob = ob.parent
    return ob


def assembly_meshes():
    out = {}
    for ob in bpy.context.scene.collection.all_objects:
        if ob.type == "MESH" and not ob.hide_render:
            out.setdefault(root_of(ob).name, []).append(ob)
    return out


def world_bounds(objects):
    pts = [ob.matrix_world @ Vector(c) * SCALE for ob in objects for c in ob.bound_box]
    lo = Vector([min(p[i] for p in pts) for i in range(3)])
    hi = Vector([max(p[i] for p in pts) for i in range(3)])
    return lo, hi


def materials_of(objects):
    return {s.material.name for o in objects for s in o.material_slots if s.material}


def classify(root, objects):
    """Returns (category, detail) for one assembly."""
    mats = materials_of(objects)
    lo, hi = world_bounds(objects)
    size = hi - lo
    if mats == {"box", "pallet"} and abs(size.y - 18.5) < 1 and size.x < 3:
        return "rack_load", None
    if "yellow_light" in mats:
        return "forklift", None
    if root == "world" and any(m.startswith("DefaultMaterial") for m in mats):
        return "stacker", None
    if "PalletJack" in mats:
        return "pallet_jack", None
    if root.startswith("polySurface14_"):
        return "truck_outbound", None
    if root.startswith("polySurface376_"):
        return "truck_inbound", None
    if "worker_body" in mats:
        return "worker", None
    if root.startswith("Palette_pallet"):
        return "staging_pallet", None
    if mats == {"box"}:
        return "carton", None
    if mats & {"ground", "grass", "parking", "Carroceria", "Chassis"} or (size.z > 6 and size.x > 5 and size.x < 8):
        return "static", "site"
    if root in {"Cube.004", "Cube.005", "Cube.007", "Cube.066", "Cube.174", "Cube.175"}:
        return "static", "walls"
    if root in {"Sketchfab_model.139", "Sketchfab_model.129", "Sketchfab_model.007"} or "railing" in mats or (size.z > 4 and size.x > 6 and size.y < 1.5):
        return "static", "racks"
    if size.z < 0.15 and lo.z < 0.1:
        return "static", "markings"
    if lo.y < -6:
        return "static", "site"
    return "static", "fixtures"
