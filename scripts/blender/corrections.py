"""Corrections of the web model against the documented design (docs/digital-twin/GEOMETRY_RECONCILIATION.md).

Applied to the flattened copies only; the source file is never saved. Coordinates are metres in
the model's own frame.
"""
import bmesh
from mathutils import Vector

# Reserve rack rows: 8 bays of 2.8 m are documented; the model draws them 18.55 m long.
REAR_Y = 37.61
MODEL_RUN = 18.55
RUN = 22.4
# Beam pitch: 1.5 m documented, 1.2 m drawn.
HEIGHT = 1.25

# The wire cage follows the racks forward.
CAGE_REAR_Y = 39.44
CAGE_MODEL_FRONT_Y = 18.0
CAGE_FRONT_Y = 14.8

# The pick strip's back (flow racks, refill walkway) moves towards the front to keep a 4.5 m aisle.
PICK_SHIFT = -1.1
# The dashed centre line of the forklift aisle follows the aisle.
AXIS_SHIFT = -1.55

# Carton flow: 9 racks of 2.44 m. The model draws 12 sections of about 2.2 m in four groups.
FLOW_X0 = -18.2
RACK_PITCH = 2.44
RACK_WIDTH = 2.36
RACKS = 9
UNIT = (-18.22, -11.59)  # one group of three sections, used as the source of the racks
FLOW_PARTS = ["Object_3", "Object_2.021"]
FLOW_POSTS = "Sketchfab_model.067"
FLOW_GROUPS = ["Object_3", "Object_3.001", "Object_3.003", "Object_3.004", "Object_2.021", "Object_2.022", "Object_2.026", "Object_2.027", FLOW_POSTS]
WALKWAY = ["Cube.231", "Cube.232", "Cube.233", "Cube.234", "Cube.235", "Cube.236", "Cube.237"]

LAYOUT = {
    "faces": {"x0": -27.4, "x1": -18.3, "y": round(9.15 + PICK_SHIFT, 2)},
    "flow": {"x0": FLOW_X0, "pitch": RACK_PITCH, "width": RACK_WIDTH, "racks": RACKS, "lanes": 6, "y": round(9.6 + PICK_SHIFT, 2), "heights": [0.3, 1.5, 3.0]},
    "walkwayY": 10.27,
    "axisY": 12.5,
    "cageFrontY": CAGE_FRONT_Y,
    "rackFrontY": round(REAR_Y - RUN, 2),
}


def run_y(y):
    return REAR_Y - (REAR_Y - y) * RUN / MODEL_RUN


def cage_y(y):
    return CAGE_REAR_Y - (CAGE_REAR_Y - y) * (CAGE_REAR_Y - CAGE_FRONT_Y) / (CAGE_REAR_Y - CAGE_MODEL_FRONT_Y)


def move(mesh, fn):
    for v in mesh.vertices:
        v.co = fn(v.co)
    mesh.update()


def islands(bm):
    bm.verts.ensure_lookup_table()
    seen = set()
    for start in bm.verts:
        if start.index in seen:
            continue
        seen.add(start.index)
        stack, out = [start], []
        while stack:
            v = stack.pop()
            out.append(v)
            for e in v.link_edges:
                w = e.other_vert(v)
                if w.index not in seen:
                    seen.add(w.index)
                    stack.append(w)
        yield out


def flow_rack(mesh, number):
    """Rack `number` (0-8): the first section's frame at rack width, built from one source group."""
    section = (UNIT[1] - UNIT[0]) / 3
    x0 = FLOW_X0 + number * RACK_PITCH + (RACK_PITCH - RACK_WIDTH) / 2
    bm = bmesh.new()
    bm.from_mesh(mesh)
    drop = []
    for part in islands(bm):
        lo = min(v.co.x for v in part)
        hi = max(v.co.x for v in part)
        cx, width = (lo + hi) / 2, hi - lo
        if cx < UNIT[0] - 0.3 or cx > UNIT[1] + 0.3:
            drop += part
            continue
        boundary = round((cx - UNIT[0]) / section)
        if width > 4:  # spans the whole group: a rail or a shelf frame
            for v in part:
                v.co.x = x0 + (v.co.x - UNIT[0]) * RACK_WIDTH / (UNIT[1] - UNIT[0])
        elif width < 0.5 and abs(cx - UNIT[0] - boundary * section) < 0.3:  # an upright: kept at its own thickness
            if boundary > 1:
                drop += part
                continue
            shift = x0 + boundary * RACK_WIDTH - (UNIT[0] + boundary * section)
            for v in part:
                v.co.x += shift
        elif cx - UNIT[0] < section:  # belongs to the first section
            for v in part:
                v.co.x = x0 + (v.co.x - UNIT[0]) * RACK_WIDTH / section
        else:
            drop += part
    bmesh.ops.delete(bm, geom=drop, context="VERTS")
    out = mesh.copy()
    bm.to_mesh(out)
    bm.free()
    move(out, lambda c: Vector((c.x, c.y + PICK_SHIFT, c.z)))
    return out


def apply(flat, kinds):
    """Returns the nine racks as {number: [meshes]} and removes the parts they replace."""
    for root, parts in flat.items():
        category = kinds[root][0]
        meshes = [m for m, _ in parts]
        if root == "Sketchfab_model.139" or category == "rack_load":
            for m in meshes:
                move(m, lambda c: Vector((c.x, run_y(c.y), c.z * HEIGHT)))
        elif root == "Sketchfab_model.129":
            for m in meshes:
                move(m, lambda c: Vector((c.x, cage_y(c.y), c.z * HEIGHT)))
        elif root in ("Fencing_low_M_Fencing_0.007", "Sketchfab_model.130"):
            # Only the cage front and its door; the same assembly also holds the annex doors.
            for m in meshes:
                move(m, lambda c: Vector((c.x, c.y - (CAGE_MODEL_FRONT_Y - CAGE_FRONT_Y), c.z)) if 17.5 < c.y < 18.5 and -36 < c.x < -15 else c)
        elif root in WALKWAY:
            for m in meshes:
                move(m, lambda c: Vector((c.x, c.y + PICK_SHIFT, c.z)))
        elif root == "Plane.006":
            for m in meshes:
                move(m, lambda c: Vector((c.x, c.y + AXIS_SHIFT, c.z)))
    missing = [r for r in FLOW_GROUPS + WALKWAY if r not in flat]
    assert not missing, ("model parts not found", missing)
    sources = [m for r in FLOW_PARTS for m, _ in flat[r]] + [m for m, _ in flat[FLOW_POSTS]]
    racks = {}
    for n in range(RACKS):
        racks[n + 1] = [r for r in (flow_rack(m, n) for m in sources) if r.vertices]
    for r in FLOW_GROUPS:
        flat[r] = []
    return racks
