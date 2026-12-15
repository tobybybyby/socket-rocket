"""Turns the source model into web assets. The source file is never saved.

blender --background --factory-startup --disable-autoexec docs/warehouse-model/warehouse2.blend \
  --python scripts/blender/export_warehouse.py -- <project-root>

Writes public/models/warehouse-static.glb, public/models/warehouse-templates.glb and
src/domain/spatial-measured.json (positions measured from the model).
"""
import json
import os
import sys
import tempfile

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from classify_assets import SCALE, assembly_meshes, classify, materials_of, world_bounds  # noqa: E402
from classify_assets import materials_of, world_bounds  # noqa: E402
import corrections  # noqa: E402

ROOT = os.path.abspath(sys.argv[sys.argv.index("--") + 1])
MODELS = os.path.join(ROOT, "public", "models")
os.makedirs(MODELS, exist_ok=True)
TEXTURE_PX = 256
scene = bpy.context.scene

assemblies = assembly_meshes()
kinds = {root: classify(root, obs) for root, obs in assemblies.items()}


def view_layer(root, category, layer):
    """Splits fixed scenery by what the twin can switch off: landscaping, parked vehicles and offices."""
    if category != "static" or layer not in ("site", "fixtures"):
        return category, layer
    mats = materials_of(assemblies[root])
    lo, hi = world_bounds(assemblies[root])
    x, y = (lo.x + hi.x) / 2, (lo.y + hi.y) / 2
    if mats == {"grass"} or "Material.014" in mats:
        return category, "landscape"
    if mats & {"Carroceria", "Chassis"}:
        return category, "parked"
    # The office block of the model, the same rectangle as the OFFICE zone of the web application.
    if 29 <= x <= 49 and -4.5 <= y <= 8:
        return category, "offices"
    return category, layer


kinds = {root: view_layer(root, *kind) for root, kind in kinds.items()}

# 1. Apply modifiers, so what is exported is what Blender shows.
depsgraph = bpy.context.evaluated_depsgraph_get()
flat = {}  # root -> list of (mesh in world metres, object name)
for root, obs in assemblies.items():
    parts = []
    for ob in obs:
        ev = ob.evaluated_get(depsgraph)
        mesh = bpy.data.meshes.new_from_object(ev, depsgraph=depsgraph)
        if not mesh.polygons:
            continue
        m = Matrix.Scale(SCALE, 4) @ ob.matrix_world
        mesh.transform(m)
        if m.determinant() < 0:
            mesh.flip_normals()
        # Clearing the slots resets every face to the first one, so the assignment is kept aside.
        faces = [0] * len(mesh.polygons)
        mesh.polygons.foreach_get("material_index", faces)
        mesh.materials.clear()
        for slot in ev.material_slots:
            mesh.materials.append(slot.material)
        mesh.polygons.foreach_set("material_index", faces)
        parts.append((mesh, ob.name))
    flat[root] = parts

# 1b. Corrections against the documented design; the racks of the carton flow are rebuilt.
flow_racks = corrections.apply(flat, kinds)

# 2. Simplify materials: one flat material per colour, small textures for textured ones.
cache = {}
images = {}


def small_image(img):
    if img.name not in images:
        copy = img.copy()
        w, h = copy.size
        if max(w, h) > TEXTURE_PX:
            k = TEXTURE_PX / max(w, h)
            copy.scale(max(1, int(w * k)), max(1, int(h * k)))
            copy.pack()
        images[img.name] = copy
    return images[img.name]


def source_of(socket):
    """Follows the links into a socket to an image or vertex-colour node."""
    seen = []
    stack = [socket]
    while stack:
        s = stack.pop()
        for link in s.links:
            node = link.from_node
            if node.type == "TEX_IMAGE" and node.image:
                return "image", node.image
            if node.type == "VERTEX_COLOR":
                return "vertex", node.layer_name
            if node not in seen:
                seen.append(node)
                stack.extend(node.inputs)
    return None, None


def simple_material(mat):
    if mat is None:
        key = ("flat", (0.6, 0.6, 0.6), 1.0, 0.8, 0.0)
    else:
        bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None) if mat.node_tree else None
        if bsdf:
            kind, src = source_of(bsdf.inputs["Base Color"])
            colour = tuple(round(c, 2) for c in bsdf.inputs["Base Color"].default_value[:3])
            alpha = round(bsdf.inputs["Alpha"].default_value, 2)
            rough = round(min(1.0, max(0.35, bsdf.inputs["Roughness"].default_value)), 1)
            metal = round(min(0.4, bsdf.inputs["Metallic"].default_value), 1)
        else:
            kind, src = None, None
            colour, alpha, rough, metal = tuple(round(c, 2) for c in mat.diffuse_color[:3]), 1.0, 0.8, 0.0
        fence = "fencing" in mat.name.lower() or "posts" in mat.name.lower()
        if kind == "image":
            key = ("image", src.name, alpha, rough, metal, fence)
        elif kind == "vertex":
            key = ("vertex", src, alpha, rough, metal)
        else:
            key = ("flat", colour, max(alpha, 0.25), rough, metal)
    if key in cache:
        return cache[key]
    new = bpy.data.materials.new(f"m{len(cache):03d}")
    new.use_nodes = True
    nodes, links = new.node_tree.nodes, new.node_tree.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = key[3] if key[0] != "vertex" else key[3]
    bsdf.inputs["Metallic"].default_value = key[4]
    if key[0] == "flat":
        bsdf.inputs["Base Color"].default_value = (*key[1], 1)
        bsdf.inputs["Alpha"].default_value = key[2]
        if key[2] < 1:
            new.surface_render_method = "BLENDED"
    elif key[0] == "image":
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = small_image(bpy.data.images[key[1]])
        links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        if key[5]:  # wire mesh is drawn with its transparency
            links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
            new.surface_render_method = "DITHERED"
    else:
        col = nodes.new("ShaderNodeVertexColor")
        col.layer_name = key[1]
        links.new(col.outputs["Color"], bsdf.inputs["Base Color"])
    cache[key] = new
    return new


replacement = {}
for parts in [*flat.values(), *[[(m, "") for m in r] for r in flow_racks.values()]]:
    for mesh, _ in parts:
        for i, mat in enumerate(mesh.materials):
            name = mat.name if mat else None
            if name not in replacement:
                replacement[name] = simple_material(mat)
            mesh.materials[i] = replacement[name]


def tri_count(mesh):
    return sum(len(p.vertices) - 2 for p in mesh.polygons)


def make_object(name, mesh):
    ob = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(ob)
    return ob


def decimate(mesh):
    """Heavy furniture and vehicles are far denser than a site view can show."""
    n = tri_count(mesh)
    if not n:
        return mesh
    xs = [v.co for v in mesh.vertices]
    span = max(max(c[i] for c in xs) - min(c[i] for c in xs) for i in range(3))
    target = int(min(5000, max(400, span * 500)))
    if n <= target or span > 25:
        return mesh
    ob = make_object("decimate", mesh)
    mod = ob.modifiers.new("d", "DECIMATE")
    mod.ratio = max(0.08, target / n)
    bpy.context.view_layer.update()
    out = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(ob)
    return out


def join(name, meshes, parent=None):
    """One mesh with one primitive per material: few draw calls."""
    obs = [make_object(f"{name}-{i}", m) for i, m in enumerate(meshes)]
    if len(obs) > 1:
        with bpy.context.temp_override(active_object=obs[0], selected_objects=obs, selected_editable_objects=obs):
            bpy.ops.object.join()
    ob = obs[0]
    ob.name = name
    ob.data.name = name
    if parent:
        ob.parent = parent
    return ob


def loose_parts(mesh):
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.verts.ensure_lookup_table()
    seen = set()
    groups = []
    for v in bm.verts:
        if v.index in seen:
            continue
        stack, island = [v], []
        seen.add(v.index)
        while stack:
            a = stack.pop()
            island.append(a.index)
            for e in a.link_edges:
                b = e.other_vert(a)
                if b.index not in seen:
                    seen.add(b.index)
                    stack.append(b)
        lo = Vector([min(bm.verts[i].co[k] for i in island) for k in range(3)])
        hi = Vector([max(bm.verts[i].co[k] for i in island) for k in range(3)])
        groups.append((set(island), lo, hi))
    bm.free()
    return groups


def keep_vertices(mesh, keep):
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.index not in keep], context="VERTS")
    out = mesh.copy()
    bm.to_mesh(out)
    bm.free()
    return out


def bounds_of(meshes):
    lo = Vector([min(v.co[k] for m in meshes for v in m.vertices) for k in range(3)])
    hi = Vector([max(v.co[k] for m in meshes for v in m.vertices) for k in range(3)])
    return lo, hi


def template(name, meshes, extra=None):
    """A movable thing, centred on its own footprint with its base at height 0."""
    lo, hi = bounds_of(meshes)
    offset = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
    copies = []
    for m in meshes:
        c = m.copy()
        c.transform(Matrix.Translation(-offset))
        copies.append(decimate(c) if name not in ("load", "carton") else c)
    ob = join(f"tpl-{name}", copies)
    measured["templates"][name] = {"size": [round(hi[k] - lo[k], 3) for k in range(3)], **(extra or {})}
    return ob


def rounded(v):
    return [round(float(x), 3) for x in v]


def meshes_of(category):
    return [[m for m, _ in flat[root]] for root, (c, _) in kinds.items() if c == category]


def cluster(groups, axis, gap):
    """Groups assemblies (or islands) whose centres are close along one axis."""
    items = sorted(groups, key=lambda g: (g[0][axis] + g[1][axis]) / 2)
    out = []
    for g in items:
        c = (g[0][axis] + g[1][axis]) / 2
        if out and c - out[-1][0] <= gap:
            out[-1][1].append(g)
            out[-1][0] = c
        else:
            out.append([c, [g]])
    return [members for _, members in out]


measured = {"source": "docs/warehouse-model/warehouse2.blend", "scale": SCALE, "layout": corrections.LAYOUT, "templates": {}, "removed": {}}
for _, (category, _d) in kinds.items():
    measured["removed"][category] = measured["removed"].get(category, 0) + 1
templates = []

# 3. Rack loads: measure the 1,440 positions, then keep one pallet unit as the template.
loads = []
for group in meshes_of("rack_load"):
    lo, hi = bounds_of(group)
    loads.append((lo, hi, group))
face_x = sorted({round((lo.x + hi.x) / 2, 1) for lo, hi, _ in loads})
level_z = [round(z, 3) for z in sorted({round(lo.z / corrections.HEIGHT, 1) * corrections.HEIGHT for lo, hi, _ in loads})]
assert len(face_x) == 18 and len(level_z) == 5 and len(loads) == 90, (len(face_x), len(level_z), len(loads))
y0 = min(lo.y for lo, _, _ in loads)
y1 = max(hi.y for _, hi, _ in loads)
measured["reserve"] = {
    "faceX": face_x, "levelZ": level_z, "y0": round(y0, 3), "y1": round(y1, 3),
    "faceWidth": round(loads[0][1].x - loads[0][0].x, 3), "slotsPerFace": 16,
    "levelHeight": round(loads[0][1].z - loads[0][0].z, 3),
}
first = loads[0][2][0]
pitch = (y1 - y0) / 16
lo0 = loads[0][0]
unit = [i for isl, lo, hi in loose_parts(first) if (lo.y + hi.y) / 2 < lo0.y + pitch for i in isl]
templates.append(template("load", [keep_vertices(first, set(unit))]))

# 4. Forklifts and dock stackers are one mesh holding several machines: split them.
def split_machines(category, gap_x, gap_y):
    islands = []
    for group in meshes_of(category):
        for mesh in group:
            islands += [(lo, hi, mesh, ids) for ids, lo, hi in loose_parts(mesh)]
    machines = []
    for row in cluster(islands, 1, gap_y):
        machines += cluster(row, 0, gap_x)
    return machines


def machine_meshes(members):
    by_mesh = {}
    for lo, hi, mesh, ids in members:
        by_mesh.setdefault(mesh.name, (mesh, set()))[1].update(ids)
    return [keep_vertices(mesh, ids) for mesh, ids in by_mesh.values()]


for category, name, gx, gy in (("forklift", "forklift", 1.2, 0.8), ("stacker", "stacker", 1.2, 3.0)):
    machines = split_machines(category, gx, gy)
    boxes = []
    for members in machines:
        lo = Vector([min(m[0][k] for m in members) for k in range(3)])
        hi = Vector([max(m[1][k] for m in members) for k in range(3)])
        boxes.append([round((lo.x + hi.x) / 2, 2), round((lo.y + hi.y) / 2, 2), *rounded(hi - lo)])
    for box in boxes:
        # Reach trucks drawn where the corrected racks now stand are parked in the aisle instead.
        if name == "forklift" and box[1] > 13:
            box[1] = corrections.LAYOUT["axisY"]
    measured[name + "s"] = sorted(boxes)
    if machines:
        best = max(range(len(machines)), key=lambda i: boxes[i][2] * boxes[i][3])
        templates.append(template(name, machine_meshes(machines[best])))

for group in meshes_of("pallet_jack")[:1]:
    templates.append(template("palletJack", group))

# 5. Trucks are several assemblies side by side.
for category, name in (("truck_outbound", "truckOutbound"), ("truck_inbound", "truckInbound")):
    parts = []
    for group in meshes_of(category):
        lo, hi = bounds_of(group)
        parts.append((lo, hi, group))
    trucks = cluster(parts, 0, 2.0)
    spots = []
    for members in trucks:
        lo, hi = bounds_of([m for p in members for m in p[2]])
        spots.append([round((lo.x + hi.x) / 2, 2), round((lo.y + hi.y) / 2, 2)])
    measured[name + "s"] = spots
    templates.append(template(name, [m for p in trucks[0] for m in p[2]]))

# 6. One worker, one staging pallet, one carton; record where the model put each.
def spots_of(category):
    out = []
    for group in meshes_of(category):
        lo, hi = bounds_of(group)
        out.append([round((lo.x + hi.x) / 2, 2), round((lo.y + hi.y) / 2, 2), round(lo.z, 2), *rounded(hi - lo)])
    return sorted(out)


measured["workers"] = spots_of("worker")
measured["stagingPallets"] = spots_of("staging_pallet")
measured["cartons"] = spots_of("carton")
if meshes_of("worker"):
    templates.append(template("worker", meshes_of("worker")[0]))
if meshes_of("staging_pallet"):
    templates.append(template("pallet", meshes_of("staging_pallet")[0]))
small = [g for g in meshes_of("carton") if bounds_of(g)[1].x - bounds_of(g)[0].x < 1.3]
templates.append(template("carton", small[0]))

# 7. Fixed scenery, merged by layer.
layers = {}
for root, (category, layer) in kinds.items():
    if category == "static":
        layers.setdefault(layer, []).extend((m, root) for m, _ in flat[root])
measured["layers"] = {}
measured["assemblies"] = []
static = []
for number, meshes in flow_racks.items():
    static.append(join(f"static-flow-rack-{number}", meshes))
for layer, parts in layers.items():
    parts = [p for p in parts if p[0].vertices]
    meshes = [decimate(m) if layer != "racks" else m for m, _ in parts]
    ob = join(f"static-{layer}", meshes)
    static.append(ob)
    measured["layers"][layer] = {"meshes": len(parts), "triangles": tri_count(ob.data)}
for root, (category, layer) in sorted(kinds.items()):
    if category == "static" and flat.get(root):
        lo, hi = bounds_of([m for m, _ in flat[root]])
        size = hi - lo
        if max(size.x, size.y) >= 3:
            measured["assemblies"].append({"ref": root, "layer": layer, "centre": rounded((lo + hi) / 2), "size": rounded(size)})


def export(path, objects):
    bpy.ops.object.select_all(action="DESELECT")
    for ob in objects:
        ob.hide_set(False)
        ob.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=True, export_apply=False,
        export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
        export_draco_position_quantization=15, export_draco_texcoord_quantization=12,
        export_image_format="AUTO", export_animations=False, export_cameras=False, export_lights=False,
        export_yup=True,
    )


# The first export (warehouse-static.glb) is kept unchanged; this is the corrected variant.
export(os.path.join(MODELS, "warehouse-static-r2.glb"), static)
export(os.path.join(MODELS, "warehouse-templates.glb"), templates)
measured["files"] = {n: os.path.getsize(os.path.join(MODELS, n)) for n in ("warehouse-static-r2.glb", "warehouse-templates.glb")}
measured["triangles"] = {
    "static": sum(v["triangles"] for v in measured["layers"].values()),
    "templates": {o.name[4:]: tri_count(o.data) for o in templates},
}
measured["materials"] = len(cache)
with open(os.path.join(ROOT, "src", "domain", "spatial-measured.json"), "w", encoding="utf-8") as f:
    json.dump(measured, f, indent=1)
print("EXPORT_DONE", json.dumps({k: measured[k] for k in ("files", "triangles", "materials", "removed", "layers")}))
