"""Kero Office — the 12 office props, rebuilt by hand in Blender (2026-12).

The Tripo props were lumpy scans (20-25k tris, decimated to 5k by build_rooftop.prop(), so they baked into
blotchy vertex colours). These are clean low-poly rebuilds of the same designs (Jason's picked concepts,
tripo-2026-12/concepts_props*.png): plain shapes, 2-segment bevels, one flat matte colour per part from
build_rooftop.py's palette, no textures. Large flat faces are pre-cut (~9 cm) so baked light has vertices
to land on. Each prop: origin at the bottom centre, Z up, front facing -Y, metres at the PROPS slot size.

    blender -b --factory-startup --python docs/art/props/build_props.py -- <glb dir> [<blend dir>] [name ...]

writes <glb dir>/<name>.glb (and <blend dir>/<name>.blend) for every prop, or just the names given.
"""
import math
import os
import sys

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

# palette: build_rooftop.py C (and the stand-in colours already used there)
C = dict(
    steel="#26262a", wood="#b9824f", wood_dark="#7a5233", wood_light="#d3a070", cream="#efe2cc", white="#f4efe6",
    leaf1="#5f9a4a", leaf2="#7bb35a", leaf3="#4a7f3d", pot="#c08a5e", pot2="#d9c7ae",
    pink="#f2a7c0", lilac="#b79be0", yellow="#f3d36a", neon_teal="#59e3d0", screen="#8ea2ff",
    chair="#6e7d58", leather="#9a5a34",
    srv_body="#3a3d46", srv_unit="#2a2c33", led_green="#6fe36a", led_amber="#ffc97a", bottle="#a9d6f2",
    cork="#c99a64", bean="#e0a96d", mint="#a8e0c0", sky="#cfe0e8",
)

CUT = 0.09          # target edge length on big flat faces (light is baked per vertex)
PARTS = []
MATS = {}


def _lin(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


def mat(color, emit=0.0):
    hexc = C.get(color, color)
    key = (hexc, emit)
    if key not in MATS:
        name = next((k for k, v in C.items() if v == hexc), hexc) + ("_glow" if emit else "")
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        p = m.node_tree.nodes["Principled BSDF"]
        rgb = _lin(hexc)
        p.inputs["Base Color"].default_value = (*rgb, 1)
        p.inputs["Roughness"].default_value = 0.8
        p.inputs["Metallic"].default_value = 0.0
        if emit:
            p.inputs["Emission Color"].default_value = (*rgb, 1)
            p.inputs["Emission Strength"].default_value = emit
        m.diffuse_color = (*rgb, 1)
        MATS[key] = m
    return MATS[key]


def _obj(name, bm, color, emit=0.0, bevel=0.0, seg=2, angle=40):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    me.materials.append(mat(color, emit))
    if bevel > 0:
        b = o.modifiers.new("bevel", "BEVEL")
        b.width, b.segments, b.limit_method, b.angle_limit = bevel, seg, "ANGLE", math.radians(angle)
        dg = bpy.context.evaluated_depsgraph_get()
        new = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
        o.modifiers.clear()
        o.data = new
        bpy.data.meshes.remove(me)
    PARTS.append(o)
    return o


def _place(o, x=0, y=0, z=0, rot=(0, 0, 0)):
    o.matrix_world = Matrix.Translation((x, y, z)) @ Euler(rot).to_matrix().to_4x4()
    return o


def _grid(bm, dims, cut):
    """Subdivide a centred box so no edge is longer than `cut`."""
    for ax in range(3):
        n = max(0, math.ceil(dims[ax] / cut) - 1)
        if n:
            edges = [e for e in bm.edges if abs((e.verts[1].co - e.verts[0].co)[ax]) > dims[ax] * 0.5]
            bmesh.ops.subdivide_edges(bm, edges=edges, cuts=n, use_grid_fill=True)


def box(name, w, d, h, x=0, y=0, z=0, color="cream", bevel=0.015, rot=(0, 0, 0), cut=CUT, seg=2, emit=0.0):
    """Rounded box, (x, y) = centre of its bottom, z = bottom."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co = Vector((v.co.x * w, v.co.y * d, v.co.z * h + h / 2))
    if cut:
        for v in bm.verts:
            v.co.z -= h / 2
        _grid(bm, (w, d, h), cut)
        for v in bm.verts:
            v.co.z += h / 2
    bevel = min(bevel, 0.3 * min(w, d, h))
    return _place(_obj(name, bm, color, emit, bevel, seg), x, y, z, rot)


def cyl(name, r, h, x=0, y=0, z=0, color="cream", seg=16, bevel=0.01, r2=None, rot=(0, 0, 0), rings=0, emit=0.0):
    """Cylinder / cone standing on z, axis Z (before rot)."""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=h)
    for v in bm.verts:
        v.co.z += h / 2
    if rings:
        side = [e for e in bm.edges if abs(e.verts[0].co.z - e.verts[1].co.z) > h * 0.5]
        bmesh.ops.subdivide_edges(bm, edges=side, cuts=rings)
    bevel = min(bevel, 0.3 * min(r, h))
    return _place(_obj(name, bm, color, emit, bevel), x, y, z, rot)


def ball(name, r, x=0, y=0, z=0, color="cream", scale=(1, 1, 1), sub=2, emit=0.0, rot=(0, 0, 0)):
    """Ellipsoid centred on (x, y, z)."""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
    for v in bm.verts:
        v.co = Vector((v.co.x * scale[0], v.co.y * scale[1], v.co.z * scale[2]))
    return _place(_obj(name, bm, color, emit), x, y, z, rot)


def beam(name, p0, p1, t, color="wood", bevel=0.01, t2=None, round_=False, seg=8):
    """Square (or round) bar from p0 to p1."""
    p0, p1 = Vector(p0), Vector(p1)
    L = (p1 - p0).length
    o = cyl(name, t / 2, L, color=color, seg=seg, bevel=bevel) if round_ else box(name, t, t2 or t, L, color=color, bevel=bevel)
    q = Vector((0, 0, 1)).rotation_difference((p1 - p0).normalized())
    o.matrix_world = Matrix.Translation(p0) @ q.to_matrix().to_4x4()
    return o


def group(objs, M):
    for o in objs:
        o.matrix_world = M @ o.matrix_world


def since(n):
    return PARTS[n:]


def finish(name):
    """Join the parts into one mesh (world transforms baked), smooth with sharp edges over 32 deg."""
    bm = bmesh.new()
    mats = []
    for o in PARTS:
        me = o.data
        me.transform(o.matrix_world)
        n0 = len(bm.faces)
        bm.from_mesh(me)
        bm.faces.ensure_lookup_table()
        m = me.materials[0]
        if m not in mats:
            mats.append(m)
        for f in bm.faces[n0:]:
            f.material_index = mats.index(m)
    for o in PARTS:
        me = o.data
        bpy.data.objects.remove(o)
        bpy.data.meshes.remove(me)
    PARTS.clear()
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        f.smooth = True
    for e in bm.edges:
        if len(e.link_faces) == 2 and e.calc_face_angle(0) > math.radians(32):
            e.smooth = False
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


# ── the props ────────────────────────────────────────────────────────────────

def easel():
    """0.8 x 0.7, h 1.55. Concept pick 1: square legs, ledge, cream canvas with paint blobs."""
    lean = math.atan2(0.2, 1.45)
    for s in (-1, 1):
        beam("leg", (s * 0.3, -0.16, 0), (s * 0.12, 0.04, 1.42), 0.05, "wood")
    beam("back_leg", (0, 0.34, 0), (0, 0.03, 1.2), 0.045, "wood")
    beam("mast", (0, -0.084, 0.55), (0, 0.054, 1.55), 0.045, "wood")     # in the legs' plane, behind the canvas
    beam("cross", (-0.24, -0.1, 0.32), (0.24, -0.1, 0.32), 0.035, "wood_dark")
    n = len(PARTS)
    # ledge + canvas + clamp + paint, built upright then leaned back with the legs
    box("ledge", 0.66, 0.13, 0.035, 0, -0.07, 0, "wood_dark", bevel=0.01)
    box("lip", 0.66, 0.02, 0.03, 0, -0.125, 0.035, "wood_dark", bevel=0.006)
    box("canvas", 0.6, 0.045, 0.64, 0, -0.03, 0.035, "cream", bevel=0.012)
    box("clamp", 0.12, 0.08, 0.05, 0, -0.03, 0.675, "wood_dark", bevel=0.012)
    for k, (c, u, v, r) in enumerate((("pink", -0.15, 0.45, 0.09), ("lilac", 0.12, 0.47, 0.08),
                                      ("yellow", -0.1, 0.22, 0.08), ("neon_teal", 0.14, 0.2, 0.075),
                                      ("pink", 0.02, 0.33, 0.035), ("yellow", 0.2, 0.36, 0.03))):
        ball("paint", r, u, -0.055, 0.035 + v, c, scale=(1.15, 0.12, 0.85), sub=2)
    group(since(n), Matrix.Translation((0, -0.0915, 0.62)) @ Matrix.Rotation(-lean, 4, "X"))   # canvas back on the legs' front


def server_cabinet():
    """0.6 x 0.6, h 0.95. Pick 1: rounded dark cabinet, 5 rack units with LEDs, top grille."""
    for sx in (-1, 1):
        for sy in (-1, 1):
            cyl("foot", 0.035, 0.05, sx * 0.22, sy * 0.22, 0, "steel", seg=10, bevel=0.008)
    box("body", 0.6, 0.56, 0.88, 0, 0.02, 0.05, "srv_body", bevel=0.05, cut=0.12)
    box("bay", 0.5, 0.02, 0.72, 0, -0.26, 0.13, "srv_unit", bevel=0.015)
    colors = ("wood_light", "cream", "chair", "wood_light", "cream")
    leds = ("neon_teal", "led_green", "led_amber", "neon_teal", "led_green")
    for k in range(5):
        z = 0.155 + k * 0.137
        box("unit", 0.44, 0.03, 0.115, 0, -0.275, z, colors[k], bevel=0.012, cut=0.11)
        for j in range(4):
            box("slot", 0.012, 0.01, 0.05, -0.17 + j * 0.03, -0.292, z + 0.032, "srv_unit", bevel=0.0, cut=0, seg=1)
        ball("led", 0.014, 0.15, -0.292, z + 0.058, leds[k], sub=1, emit=3.0)
    for j in range(4):
        box("grille", 0.36, 0.035, 0.025, 0, -0.12 + j * 0.08, 0.93, "srv_unit", bevel=0.01, cut=0.12)
    for s in (-1, 1):
        for j in range(3):
            box("vent", 0.012, 0.22, 0.03, s * 0.302, 0.02, 0.62 + j * 0.06, "srv_unit", bevel=0.0, cut=0.12)


def desk_monitor():
    """0.7 x 0.3 x 0.5, <= 2500 tris (10 copies). Pick 4: rounded monitor, stand, flat keyboard."""
    box("base", 0.22, 0.13, 0.02, 0, 0.09, 0, "pot2", bevel=0.008, cut=0.12)
    box("neck", 0.07, 0.04, 0.12, 0, 0.11, 0.02, "pot2", bevel=0.01, cut=0)
    box("bezel", 0.58, 0.06, 0.36, 0, 0.09, 0.12, "cream", bevel=0.025, cut=0.12)
    box("screen", 0.5, 0.012, 0.28, 0, 0.058, 0.16, "screen", bevel=0.01, cut=0.1, emit=0.4)
    box("keyboard", 0.5, 0.14, 0.022, 0, -0.08, 0, "cream", bevel=0.008, cut=0.12)
    for r, c in enumerate(("wood_light", "pot2", "wood_light")):
        box("keys", 0.44, 0.03, 0.012, 0, -0.04 - r * 0.04, 0.022, c, bevel=0.004, cut=0)
    box("space", 0.18, 0.02, 0.012, 0, -0.135, 0.022, "pink", bevel=0.004, cut=0)
    box("enter", 0.05, 0.03, 0.012, 0.19, -0.12, 0.022, "neon_teal", bevel=0.004, cut=0)


def espresso_machine():
    """0.45 x 0.4 x 0.45. Pick 2: tower + overhanging head, drip tray, cup."""
    box("plinth", 0.42, 0.38, 0.045, 0, 0, 0, "pot2", bevel=0.015, cut=0.1)
    box("tower", 0.4, 0.17, 0.4, 0, 0.1, 0.045, "cream", bevel=0.03, cut=0.1)
    box("head", 0.4, 0.22, 0.1, 0, -0.07, 0.335, "lilac", bevel=0.03, cut=0.1)
    box("top", 0.3, 0.14, 0.025, 0, 0.1, 0.435, "pot2", bevel=0.01, cut=0.1)
    box("tray", 0.26, 0.15, 0.02, 0, -0.1, 0.045, "steel", bevel=0.006, cut=0)
    cyl("group", 0.05, 0.05, 0, -0.1, 0.285, "steel", seg=14, bevel=0.008)
    box("handle", 0.03, 0.12, 0.025, 0.07, -0.17, 0.27, "wood_dark", bevel=0.01, cut=0, rot=(0, 0, -0.5))
    cyl("cup", 0.042, 0.065, 0, -0.1, 0.065, "pink", seg=14, bevel=0.008)
    cyl("coffee", 0.034, 0.004, 0, -0.1, 0.128, "wood_dark", seg=14, bevel=0.0)
    box("cup_handle", 0.03, 0.012, 0.035, 0.05, -0.1, 0.08, "pink", bevel=0.005, cut=0)
    for k, c in enumerate(("pink", "neon_teal")):
        cyl("knob", 0.025, 0.02, -0.1 + k * 0.2, -0.18, 0.37, c, seg=12, bevel=0.006, rot=(math.pi / 2, 0, 0))
    beam("wand", (0.16, -0.12, 0.34), (0.17, -0.15, 0.18), 0.014, "steel", round_=True)


def water_cooler():
    """0.4 x 0.4, h 1.15. Pick 3: white body, tap recess, two taps, upside-down pale blue bottle."""
    box("body", 0.34, 0.34, 0.76, 0, 0, 0, "white", bevel=0.04, seg=3)
    box("panel", 0.24, 0.02, 0.28, 0, -0.17, 0.3, "pot2", bevel=0.015)
    box("drip", 0.2, 0.09, 0.03, 0, -0.2, 0.31, "wood_light", bevel=0.01, cut=0)
    for s, c in ((-1, "pink"), (1, "neon_teal")):
        cyl("tap", 0.022, 0.05, s * 0.055, -0.175, 0.5, c, seg=10, bevel=0.006, rot=(math.pi / 2, 0, 0))
        cyl("tap_nose", 0.012, 0.04, s * 0.055, -0.215, 0.46, c, seg=8, bevel=0.004)
    cyl("collar", 0.13, 0.04, 0, 0, 0.76, "pot2", seg=20, bevel=0.012)
    cyl("neck", 0.05, 0.05, 0, 0, 0.8, "bottle", seg=16, bevel=0.0)
    cyl("shoulder", 0.05, 0.06, 0, 0, 0.85, "bottle", seg=20, r2=0.145, bevel=0.0)
    cyl("bottle", 0.145, 0.2, 0, 0, 0.91, "bottle", seg=20, bevel=0.035, rings=2)
    cyl("ridge", 0.15, 0.02, 0, 0, 0.98, "bottle", seg=20, bevel=0.008)


def mail_tray():
    """0.35 x 0.3 x 0.2. Pick 2: two stacked wooden trays with papers and envelopes."""
    for t, z in enumerate((0.0, 0.1)):
        box("floor", 0.34, 0.28, 0.015, 0, 0, z, "wood", bevel=0.006, cut=0.1)
        box("back", 0.34, 0.02, 0.06, 0, 0.13, z, "wood", bevel=0.008, cut=0.1)
        for s in (-1, 1):
            box("side", 0.02, 0.28, 0.06, s * 0.16, 0, z, "wood", bevel=0.008, cut=0.1)
        box("lip", 0.3, 0.02, 0.025, 0, -0.13, z, "wood", bevel=0.007, cut=0.1)
        for k in range(3):
            box("paper", 0.25, 0.2, 0.006, 0.005 * k, 0.01, z + 0.015 + k * 0.007, ("white", "cream", "white")[k], bevel=0.0, cut=0.1, rot=(0, 0, 0.04 * (k - 1)))
        box("envelope", 0.22, 0.14, 0.008, 0.01, -0.005, z + 0.037, ("pink", "yellow")[t], bevel=0.003, cut=0.1, rot=(0, 0, 0.12 - 0.2 * t))
    for sx in (-1, 1):
        for sy in (-1, 1):
            box("post", 0.025, 0.025, 0.04, sx * 0.155, sy * 0.115, 0.06, "wood_dark", bevel=0.006, cut=0)


def printer():
    """0.6 x 0.5 x 0.35. Pick 2: rounded body, lilac lid, paper in at the back, out at the front."""
    box("body", 0.52, 0.36, 0.17, 0, 0.02, 0.02, "cream", bevel=0.035, seg=3)
    box("foot", 0.48, 0.32, 0.02, 0, 0.02, 0, "pot2", bevel=0.008)
    box("lid", 0.4, 0.28, 0.035, 0, 0.0, 0.18, "lilac", bevel=0.015)
    box("slot", 0.36, 0.02, 0.025, 0, -0.16, 0.06, "steel", bevel=0.005, cut=0)
    box("out_tray", 0.34, 0.12, 0.012, 0, -0.2, 0.04, "wood_light", bevel=0.004)
    box("out_sheet", 0.26, 0.11, 0.004, 0, -0.205, 0.052, "white", bevel=0.0)
    n = len(PARTS)
    box("in_tray", 0.36, 0.015, 0.16, 0, 0.0, 0.0, "wood_light", bevel=0.005)
    for k in range(4):
        box("in_paper", 0.3, 0.004, 0.15, 0, -0.012 - k * 0.005, 0.01, "white", bevel=0.0)
    group(since(n), Matrix.Translation((0, 0.17, 0.17)) @ Matrix.Rotation(-0.45, 4, "X"))
    for k, c in enumerate(("pink", "neon_teal", "yellow")):
        cyl("button", 0.014, 0.012, 0.2, -0.15 + k * 0.04, 0.19, c, seg=10, bevel=0.004)


def _leaf(name, L, W, color, notches=(0.4, 0.66)):
    """Flat monstera leaf in its own frame: stem at the origin, tip along +Y, top face +Z, with V notches."""
    N = 16
    def hw(u):
        return W / 2 * (math.sin(math.pi * min(1.0, u * 0.92 + 0.08)) ** 0.75) * (1.0 - 0.25 * u)
    right = []
    for i in range(N + 1):
        u = i / N
        right.append((hw(u), u * L))
        for nu in notches:
            if abs(u - nu) < 0.5 / N and 0 < i < N:
                right.append((hw(u) * 0.45, (u + 0.03) * L))
                right.append((hw(u + 0.07), (u + 0.07) * L))
    right = sorted(right, key=lambda p: p[1])
    outline = [(0.0, -0.02 * L)] + right + [(-x, y) for x, y in reversed(right)]
    # heart base: pull the first points back into two lobes
    bm = bmesh.new()
    vs = [bm.verts.new((x, y - (0.06 * L if y < 0.1 * L and abs(x) > 0.01 else 0), 0)) for x, y in outline]
    f = bm.faces.new(vs)
    ret = bmesh.ops.extrude_face_region(bm, geom=[f])
    for v in [g for g in ret["geom"] if isinstance(g, bmesh.types.BMVert)]:
        v.co.z += 0.012
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    for v in bm.verts:        # droop towards the tip, cup slightly across
        u = max(0.0, v.co.y) / L
        v.co.z -= 0.28 * L * u * u - 0.06 * (v.co.x / (W / 2)) ** 2 * L * 0.3
    return _obj(name, bm, color)


def monstera_pot():
    """0.9 x 0.9, h 1.4. Pick 1: round terracotta pot, 9 split leaves with thickness (no alpha cards)."""
    cyl("pot", 0.2, 0.36, 0, 0, 0, "pot", seg=20, r2=0.24, bevel=0.02, rings=2)
    cyl("rim", 0.255, 0.06, 0, 0, 0.34, "pot", seg=20, bevel=0.02)
    cyl("soil", 0.225, 0.02, 0, 0, 0.38, "wood_dark", seg=20, bevel=0.0)
    leaves = [  # yaw (deg), stem tip height, radial offset, pitch up (deg), length, colour
        (0, 1.05, 0.10, 25, 0.38, "leaf1"), (40, 0.86, 0.13, 15, 0.36, "leaf2"), (80, 1.18, 0.07, 35, 0.36, "leaf3"),
        (125, 0.92, 0.12, 20, 0.37, "leaf1"), (165, 1.12, 0.09, 30, 0.35, "leaf2"), (205, 0.8, 0.14, 12, 0.34, "leaf3"),
        (245, 1.0, 0.11, 24, 0.38, "leaf2"), (290, 1.2, 0.06, 38, 0.34, "leaf1"), (330, 0.88, 0.13, 16, 0.36, "leaf3"),
    ]
    for yaw, h, rad, pitch, L, c in leaves:
        a = math.radians(yaw)
        d = Vector((math.sin(a), -math.cos(a), 0))
        tip = d * rad + Vector((0, 0, h))
        beam("stem", (d.x * 0.03, d.y * 0.03, 0.38), tip, 0.022, "leaf3", round_=True, seg=6, bevel=0.0)
        lf = _leaf("leaf", L, L * 1.05, c)
        lf.matrix_world = (Matrix.Translation(tip) @ Matrix.Rotation(a + math.pi, 4, "Z")
                           @ Matrix.Rotation(math.radians(pitch), 4, "X"))


def whiteboard_stand():
    """1.2 x 0.5, h 1.7. Pick 2: steel frame on casters, framed white board, marker tray, sticky notes."""
    for s in (-1, 1):
        box("upright", 0.045, 0.045, 1.62, s * 0.57, 0, 0.06, "steel", bevel=0.012, cut=0.2)
        box("foot", 0.05, 0.46, 0.04, s * 0.57, 0, 0.04, "steel", bevel=0.012, cut=0.12)
        for t in (-1, 1):
            ball("caster", 0.03, s * 0.57, t * 0.2, 0.03, "steel", sub=1)
        ball("cap", 0.03, s * 0.57, 0, 1.69, "steel", sub=1)
    box("bar", 1.1, 0.035, 0.035, 0, 0, 0.3, "steel", bevel=0.01, cut=0.12)
    box("frame", 1.06, 0.045, 0.8, 0, 0, 0.82, "lilac", bevel=0.02, cut=0.12)
    box("board", 0.98, 0.012, 0.72, 0, -0.023, 0.86, "white", bevel=0.005)
    box("tray", 0.6, 0.08, 0.025, 0, -0.045, 0.79, "cream", bevel=0.008)
    for k, c in enumerate(("pink", "neon_teal", "steel")):
        cyl("marker", 0.011, 0.13, -0.15 + k * 0.12, -0.055, 0.83, c, seg=8, bevel=0.003, rot=(0, math.pi / 2, 0))
    for k, (u, v, r, c) in enumerate(((-0.33, 1.38, 0.08, "yellow"), (-0.12, 1.33, -0.06, "pink"),
                                      (0.12, 1.4, 0.05, "lilac"), (0.32, 1.32, -0.1, "mint"))):
        box("note", 0.14, 0.006, 0.14, u, -0.031, v, c, bevel=0.0, cut=0, rot=(0, r, 0))


def bean_bag():
    """0.9 x 0.9 x 0.7. Pick 2: plump teardrop, sitting dent, raised back; smooth, no wrinkles."""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=4, radius=0.45)
    for v in bm.verts:
        x, y, z = v.co
        z *= 0.72
        if z < -0.17:                                  # flat bottom
            z = -0.17 + (z + 0.17) * 0.15
        if z > 0:
            z += 0.32 * max(0.0, (y + 0.05) / 0.5) ** 1.6     # backrest at +Y
            z -= 0.12 * math.exp(-(x * x + (y + 0.1) ** 2) / 0.04)    # seat dent
        x *= 1.0 + 0.04 * math.cos(3 * math.atan2(y, x)) * max(0.0, -z) / 0.2   # a little sag
        v.co = Vector((x, y, z))
    zmin = min(v.co.z for v in bm.verts)
    for v in bm.verts:
        v.co.z -= zmin
    _obj("bean_bag", bm, "bean")


def coat_rack():
    """0.5 x 0.5, h 1.7. Pick 3: round pole and base, 4 hooks, bucket hat, striped scarf."""
    cyl("base", 0.2, 0.04, 0, 0, 0, "wood_dark", seg=20, bevel=0.015)
    cyl("dome", 0.12, 0.05, 0, 0, 0.04, "wood", seg=20, r2=0.05, bevel=0.01)
    cyl("pole", 0.028, 1.58, 0, 0, 0.05, "wood", seg=12, bevel=0.006, rings=4)
    cyl("collar", 0.04, 0.04, 0, 0, 0.25, "wood_dark", seg=12, bevel=0.01)
    ball("knob", 0.045, 0, 0, 1.66, "wood_dark", sub=2)
    tips = []
    for k in range(4):
        a = math.radians(45 + 90 * k)
        d = Vector((math.cos(a), math.sin(a), 0))
        p0 = Vector((0, 0, 1.47)) + d * 0.02
        p1 = p0 + d * 0.15 + Vector((0, 0, 0.09))
        beam("hook", p0, p1, 0.026, "wood", round_=True, seg=8, bevel=0.0)
        ball("hook_tip", 0.022, *p1, "wood_dark", sub=1)
        tips.append(p1)
    # hat on the front-left hook, scarf over the front-right one (front = -Y)
    h = tips[2]
    n = len(PARTS)
    cyl("brim", 0.13, 0.015, 0, 0, 0, "yellow", seg=18, r2=0.115, bevel=0.006)
    cyl("crown", 0.085, 0.08, 0, 0, 0.012, "yellow", seg=18, r2=0.07, bevel=0.02)
    cyl("band", 0.083, 0.02, 0, 0, 0.02, "pink", seg=18, bevel=0.004)
    group(since(n), Matrix.Translation(h + Vector((-0.04, -0.04, -0.06))) @ Matrix.Rotation(-0.5, 4, "Y") @ Matrix.Rotation(0.3, 4, "X"))
    s = tips[3]
    n = len(PARTS)
    box("scarf_loop", 0.08, 0.05, 0.025, 0, 0, 0.0, "pink", bevel=0.01, cut=0)
    for side, L in ((-1, 0.5), (1, 0.4)):
        box("scarf", 0.075, 0.018, L, 0, side * 0.03, -L, "pink", bevel=0.008, cut=0.1)
        for j in range(2):
            box("stripe", 0.078, 0.021, 0.03, 0, side * 0.03, -L + 0.04 + j * 0.06, "cream", bevel=0.004, cut=0)
    group(since(n), Matrix.Translation(s + Vector((0, 0, 0.0))) @ Matrix.Rotation(math.radians(-45), 4, "Z") @ Matrix.Rotation(0.06, 4, "X"))


def corkboard():
    """1.2 x 0.06 x 0.85, flat on the wall (back at +Y). Pick 1: wood frame, cork, 6 tilted notes with pins."""
    W, H, D = 1.2, 0.85, 0.06
    box("cork", W - 0.1, 0.03, H - 0.1, 0, 0.0, 0.05, "cork", bevel=0.005)
    box("frame_b", W, D, 0.07, 0, 0, 0, "wood", bevel=0.018)
    box("frame_t", W, D, 0.07, 0, 0, H - 0.07, "wood", bevel=0.018)
    for s in (-1, 1):
        box("frame_s", 0.07, D, H - 0.12, s * (W / 2 - 0.035), 0, 0.06, "wood", bevel=0.018)
    notes = ((-0.36, 0.55, 0.12, "yellow"), (-0.08, 0.6, -0.08, "pink"), (0.25, 0.56, 0.05, "mint"),
             (-0.3, 0.2, -0.1, "lilac"), (0.0, 0.24, 0.07, "sky"), (0.3, 0.2, -0.04, "cream"))
    pins = ("pink", "neon_teal", "yellow", "lilac", "pink", "neon_teal")
    for k, (u, v, r, c) in enumerate(notes):
        box("note", 0.17, 0.006, 0.17, u, -0.018, v, c, bevel=0.0, cut=0, rot=(0, r, 0))
        ball("pin", 0.014, u - math.sin(r) * 0.06, -0.03, v + 0.06 + 0.07, pins[k], sub=1)


PROPS = dict(easel=easel, server_cabinet=server_cabinet, desk_monitor=desk_monitor, espresso_machine=espresso_machine,
             water_cooler=water_cooler, mail_tray=mail_tray, printer=printer, monstera_pot=monstera_pot,
             whiteboard_stand=whiteboard_stand, bean_bag=bean_bag, coat_rack=coat_rack, corkboard=corkboard)


def build(name):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    MATS.clear()
    PARTS.clear()
    PROPS[name]()
    o = finish(name)
    tris = sum(len(p.vertices) - 2 for p in o.data.polygons)
    lo = [min(v.co[i] for v in o.data.vertices) for i in range(3)]
    hi = [max(v.co[i] for v in o.data.vertices) for i in range(3)]
    return o, {"tris": tris, "size": [round(hi[i] - lo[i], 3) for i in range(3)], "zmin": round(lo[2], 4)}


def export(o, glb_dir, blend_dir):
    for x in bpy.context.scene.objects:
        x.select_set(x == o)
    bpy.context.view_layer.objects.active = o
    bpy.ops.export_scene.gltf(filepath=os.path.join(glb_dir, o.name + ".glb"), export_format="GLB", use_selection=True,
                              export_apply=True, export_image_format="NONE", export_yup=True)
    if blend_dir:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(blend_dir, o.name + ".blend"), compress=True)


if __name__ == "__main__":
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    glb_dir = argv[0] if argv else os.getcwd()
    blend_dir = argv[1] if len(argv) > 1 and argv[1] != "-" else None
    names = argv[2:] or list(PROPS)
    report = {}
    for n in names:
        o, info = build(n)
        export(o, glb_dir, blend_dir)
        report[n] = info
    print("PROPS_REPORT", report)
