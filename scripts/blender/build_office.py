"""Kero Office — build, bake and export the rooftop office in Blender.

Run inside Blender (Scripting tab, or through the Blender MCP), with the Kero Office
repo checked out locally:

    import runpy; runpy.run_path(r"<repo>/scripts/blender/build_office.py",
                                 init_globals={"REPO": r"<repo>", "STEP": "all"})

STEP: "build" (scene only, for a look in the viewport), "bake", "export", or
"all". Output:
    public/live/scenes/office.glb   one baked, unlit mesh + glass, ~a few MB
    public/live/scenes/office.json  desks / seats / spots / obstacles / walkable

Style target: Skydive-like soft low-poly (matte colours, bevelled edges,
light and ambient occlusion baked in). Coordinates: the three.js world of
components/live/world.ts, i.e. three (x, y, z) == Blender (x, -z, y).
"""
import json
import math
import os

import bpy

REPO = globals().get("REPO") or os.environ.get("KERO_REPO") or os.getcwd()
STEP = globals().get("STEP", "all")
ASSETS = globals().get("ASSETS") or os.path.join(REPO, "public", "live")  # holds furniture/
OUT = globals().get("OUT") or os.path.join(ASSETS, "scenes")
BAKE_SIZE = int(globals().get("BAKE_SIZE", 4096))
BAKE_SAMPLES = int(globals().get("BAKE_SAMPLES", 384))

# ── layout (metres, three.js coordinates) ────────────────────────────────────
FLOOR_W, FLOOR_D, WALL_H = 44.0, 22.0, 3.0
LOFT_X1 = 4.0
DESK_X = [-18.5, -14, -9.5, -5, -0.5]
DESK_Z = [-7.6, -3.4]
PODS = [(x, z) for z in DESK_Z for x in DESK_X]
TEAM_POD = [1, 2, 3, 6, 7, 8]
MEET = dict(x0=-10.5, x1=1.5, z0=2.4, z1=10.4, tx=-4.5, tz=6.4, door=(-1.6, 0.2))
INBOX = (2.2, 0.9)  # Jason's inbox desk: finished work is delivered here
LOUNGE = [
    (-18.3, 5.3, 0), (-16.7, 5.3, 0), (-19.7, 6.6, math.pi / 2), (-15.3, 6.8, -math.pi / 2),
    (-15.6, 8.8, 0), (-13.9, 8.8, 0),
    (12, -0.3, 0), (14, -0.3, 0), (12, 2.4, math.pi), (14, 2.4, math.pi),
    (10.6, 7.1, 0.3), (13.6, 7.1, -0.3),
    (17.6, -4.4, math.pi), (17.2, 1.6, 2.2), (7.2, -6.2, -0.6),
]

# Skydive-ish palette: muted, matte
PAL = dict(
    floor="#c79a6a", deck="#b48b63", brick="#a95a43", brick2="#8f4a37", mortar="#d7c4b0",
    steel="#2f2f33", white="#f3efe6", cream="#efe3cf", wood="#a8784f", wood_dark="#7e5638",
    leaf="#6fae5c", leaf2="#88c06a", pot="#5d6168", city=["#c9b8a6", "#a7b4c4", "#b98d78", "#d6cbbd", "#8f9fb3"],
    glass="#cfe8ff", bulb="#ffd27a", screen="#9b8cff",
)

spots = {"desks": [], "lounge": [list(s) for s in LOUNGE], "meetSeats": [], "inbox": list(INBOX)}
obstacles = []  # [x0, z0, x1, z1] in three coords


def P(x, z, y=0.0):
    """three.js (x, y, z) -> Blender location."""
    return (x, -z, y)


def hexrgb(h):
    h = h.lstrip("#")
    srgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb]
    return (*lin, 1.0)


_mats = {}


def mat(color, rough=0.9, emit=0.0, alpha=1.0, name=None):
    key = (color, rough, emit, alpha)
    if key in _mats:
        return _mats[key]
    m = bpy.data.materials.new(name or f"m_{color.strip('#')}_{int(emit*10)}")
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = hexrgb(color)
    b.inputs["Roughness"].default_value = rough
    if emit:
        b.inputs["Emission Color"].default_value = hexrgb(color)
        b.inputs["Emission Strength"].default_value = emit
    if alpha < 1:
        b.inputs["Alpha"].default_value = alpha
        m.blend_method = "BLEND" if hasattr(m, "blend_method") else None
    _mats[key] = m
    return m


def brick_mat():
    m = bpy.data.materials.new("brick")
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Roughness"].default_value = 0.95
    tex = nt.nodes.new("ShaderNodeTexBrick")
    tex.inputs["Color1"].default_value = hexrgb(PAL["brick"])
    tex.inputs["Color2"].default_value = hexrgb(PAL["brick2"])
    tex.inputs["Mortar"].default_value = hexrgb(PAL["mortar"])
    tex.inputs["Scale"].default_value = 2.2
    tex.inputs["Mortar Size"].default_value = 0.02
    tex.inputs["Row Height"].default_value = 0.35
    tex.inputs["Brick Width"].default_value = 0.9
    coord = nt.nodes.new("ShaderNodeTexCoord")
    nt.links.new(coord.outputs["Object"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], b.inputs["Base Color"])
    return m


def plank_mat(name, c1, c2, seam):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Roughness"].default_value = 0.85
    tex = nt.nodes.new("ShaderNodeTexBrick")
    tex.inputs["Color1"].default_value = hexrgb(c1)
    tex.inputs["Color2"].default_value = hexrgb(c2)
    tex.inputs["Mortar"].default_value = hexrgb(seam)
    tex.inputs["Scale"].default_value = 1.0
    tex.inputs["Mortar Size"].default_value = 0.012
    tex.inputs["Brick Width"].default_value = 2.4
    tex.inputs["Row Height"].default_value = 0.22
    tex.offset = 0.37
    coord = nt.nodes.new("ShaderNodeTexCoord")
    nt.links.new(coord.outputs["Object"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], b.inputs["Base Color"])
    return m


def solid(o, block=True):
    if block:
        bb = [o.matrix_world @ __import__("mathutils").Vector(c) for c in o.bound_box]
        xs = [v.x for v in bb]
        zs = [-v.y for v in bb]
        obstacles.append([round(min(xs), 2), round(min(zs), 2), round(max(xs), 2), round(max(zs), 2)])
    return o


import bmesh  # noqa: E402

_SC = {}


def _link(o):
    sc = _SC.get("scene") or bpy.context.scene
    sc.collection.objects.link(o)
    return o


def _mesh_obj(name, bm, smooth=False):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if smooth:
        for poly in me.polygons:
            poly.use_smooth = True
    return _link(bpy.data.objects.new(name, me))


def box(name, w, d, h, x, z, y=0.0, color="#ffffff", bevel=0.04, material=None, block=False, ry=0.0):
    """w along x, d along three z, h up; (x, z) centre, y = bottom. Built from mesh data (fast)."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(w, d, h), verts=bm.verts)
    o = _mesh_obj(name, bm)
    o.location = P(x, z, y + h / 2)
    o.rotation_euler[2] = ry
    if bevel > 0:
        mod = o.modifiers.new("bevel", "BEVEL")
        mod.width = min(bevel, w / 2.2, d / 2.2, h / 2.2)
        mod.segments = 2
        mod.limit_method = "ANGLE"
    o.data.materials.append(material or mat(color))
    o.matrix_world = o.matrix_basis
    return solid(o, block)


def cyl(name, r, h, x, z, y=0.0, color="#ffffff", verts=20, r2=None, block=False):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=verts, radius1=r, radius2=r if r2 is None else r2, depth=h)
    o = _mesh_obj(name, bm, smooth=True)
    o.location = P(x, z, y + h / 2)
    o.data.materials.append(mat(color))
    o.matrix_world = o.matrix_basis
    return solid(o, block)


def sphere(name, r, x, z, y, color):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=r)
    o = _mesh_obj(name, bm, smooth=True)
    o.location = P(x, z, y)
    o.data.materials.append(mat(color))
    return o


_furn = {}


def place(name, x, z, ry=0.0, s=1.0, y=0.0, block=True):
    """Import a KayKit piece (cached as a linked duplicate)."""
    src = _furn.get(name)
    if src is None:
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=os.path.join(ASSETS, "furniture", f"{name}.gltf"))
        new = [o for o in bpy.data.objects if o not in before]
        root = bpy.data.objects.new(f"src_{name}", None)
        bpy.context.scene.collection.objects.link(root)
        for o in new:
            if o.parent is None:
                o.parent = root
        root.hide_set(True)
        root.location = (0, 0, -100)
        _furn[name] = src = (root, new)
    root, parts = src
    inst = bpy.data.objects.new(f"{name}", None)
    bpy.context.scene.collection.objects.link(inst)
    for o in parts:
        if o.type != "MESH":
            continue
        c = o.copy()
        c.data = o.data  # linked duplicate; made single-user before joining
        bpy.context.scene.collection.objects.link(c)
        c.parent = inst
        c.matrix_parent_inverse.identity()
        c.matrix_basis = o.matrix_world.copy()
        c.location.z += 100  # undo the source root offset
    inst.location = P(x, z, y)
    inst.rotation_euler[2] = ry
    inst.scale = (s, s, s)
    bpy.context.view_layer.update()
    if block:
        import mathutils
        pts = [c.matrix_world @ mathutils.Vector(v) for c in inst.children for v in c.bound_box]
        if pts:
            ys = [p.z for p in pts]
            if max(ys) - y > 0.15 and min(ys) < 1.2:
                xs = [p.x for p in pts]
                zs = [-p.y for p in pts]
                obstacles.append([round(min(xs), 2), round(min(zs), 2), round(max(xs), 2), round(max(zs), 2)])
    return inst


# ── build ────────────────────────────────────────────────────────────────────
def build():
    # a fresh scene of our own (keeps the Blender session and the MCP addon alive)
    old = bpy.data.scenes.get("KeroOffice")
    if old:
        for o in list(old.objects):
            bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.scenes.remove(old)
    sc = bpy.data.scenes.new("KeroOffice")
    _SC["scene"] = sc
    for win in bpy.context.window_manager.windows:
        win.scene = sc
    for block in (bpy.data.meshes, bpy.data.materials, bpy.data.images, bpy.data.lights, bpy.data.cameras):
        for b in list(block):
            if b.users == 0:
                block.remove(b)
    sc.unit_settings.system = "METRIC"

    # building + floors
    box("building", FLOOR_W + 0.6, FLOOR_D + 0.6, 16, 0, 0, -16.15, material=brick_mat(), bevel=0)
    box("cornice", FLOOR_W + 1.0, FLOOR_D + 1.0, 0.3, 0, 0, -0.32, color="#8d8378", bevel=0.05)
    loft_w = LOFT_X1 + FLOOR_W / 2
    box("loft_floor", loft_w, FLOOR_D, 0.3, -FLOOR_W / 2 + loft_w / 2, 0, -0.3, material=plank_mat("loft_planks", "#c99b6b", "#bb8b5c", "#9a6c45"), bevel=0.02)
    deck_w = FLOOR_W / 2 - LOFT_X1
    box("deck", deck_w, FLOOR_D, 0.3, LOFT_X1 + deck_w / 2, 0, -0.3, material=plank_mat("deck_planks", "#b58d66", "#a88059", "#6f5038"), bevel=0.02)

    # loft walls + arched windows
    brick = brick_mat()
    box("wall_back", loft_w, 0.4, WALL_H, -FLOOR_W / 2 + loft_w / 2, -FLOOR_D / 2 + 0.2, material=brick, bevel=0.02)
    box("wall_left", 0.4, FLOOR_D, WALL_H, -FLOOR_W / 2 + 0.2, 0, material=brick, bevel=0.02)
    for x in (-19.5, -12.5, -7, -1):
        box("win", 1.7, 0.06, 1.9, x, -FLOOR_D / 2 + 0.42, 0.75, color=PAL["glass"], bevel=0.02, material=mat(PAL["bulb"], 0.4, emit=0.8))
        for dx in (-0.85, 0, 0.85):
            box("mullion", 0.07, 0.08, 1.9, x + dx, -FLOOR_D / 2 + 0.45, 0.75, color=PAL["steel"], bevel=0)
        for dy in (0.75, 1.7, 2.65):
            box("transom", 1.75, 0.08, 0.07, x, -FLOOR_D / 2 + 0.45, dy, color=PAL["steel"], bevel=0)
    for z in (-6, 0.4, 7):
        box("win", 0.06, 1.7, 1.9, -FLOOR_W / 2 + 0.42, z, 0.75, material=mat(PAL["bulb"], 0.4, emit=0.8), bevel=0.02)
        for dz in (-0.85, 0, 0.85):
            box("mullion", 0.08, 0.07, 1.9, -FLOOR_W / 2 + 0.45, z + dz, 0.75, color=PAL["steel"], bevel=0)

    # glass partition to the terrace (frames baked, glass kept separate)
    def glass_wall(x0, z0, x1, z1, h=2.6):
        along_x = abs(x1 - x0) > abs(z1 - z0)
        L = math.hypot(x1 - x0, z1 - z0)
        cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
        g = box("glass", L if along_x else 0.04, 0.04 if along_x else L, h, cx, cz, color=PAL["glass"], bevel=0)
        g["glass"] = True
        box("frame_top", L if along_x else 0.1, 0.1 if along_x else L, 0.1, cx, cz, h - 0.1, color=PAL["steel"], bevel=0.01)
        n = max(1, round(L / 1.6))
        for i in range(n + 1):
            t = -L / 2 + i * L / n
            box("post", 0.09, 0.09, h, cx + (t if along_x else 0), cz + (0 if along_x else t), color=PAL["steel"], bevel=0.01)
        obstacles.append([round(min(x0, x1) - 0.06, 2), round(min(z0, z1) - 0.06, 2), round(max(x0, x1) + 0.06, 2), round(max(z0, z1) + 0.06, 2)])

    glass_wall(LOFT_X1, -FLOOR_D / 2 + 0.4, LOFT_X1, -1.2)
    glass_wall(LOFT_X1, 2.0, LOFT_X1, FLOOR_D / 2 - 0.1)

    # desks
    for p, (cx, cz) in enumerate(PODS):
        team = p in TEAM_POD
        box("desk_rug", 3.4, 3.0, 0.03, cx, cz + 0.1, color=PAL["cream"] if team else "#e7dccd", bevel=0.01)
        place("table_medium_long", cx, cz + 0.55, 0, 0.62)
        place("chair_B" if p % 2 else "chair_A", cx, cz - 0.9, 0, 0.9)
        if team:
            place("lamp_table", cx - 0.75, cz + 0.4, 0, 0.45, 0.62, block=False)
            place("cactus_small_A" if p % 2 else "cactus_small_B", cx + 0.8, cz + 0.75, 0, 0.8, 0.62, block=False)
            box("monitor", 0.86, 0.05, 0.52, cx + 0.05, cz + 0.77, 0.86, color=PAL["steel"], bevel=0.02)
            box("screen", 0.78, 0.02, 0.44, cx + 0.05, cz + 0.745, 0.9, material=mat(PAL["screen"], 0.4, emit=1.2), bevel=0)
            box("stand", 0.12, 0.08, 0.3, cx + 0.05, cz + 0.8, 0.62, color=PAL["steel"], bevel=0.01)
        spots["desks"].append({"x": cx, "z": cz, "seat": [cx, cz - 0.35, 0], "wave": [cx + 1.5, cz + 2.2, math.pi / 4], "team": team})

    # Jason's inbox desk (where finished work is dropped off)
    place("table_medium", INBOX[0], INBOX[1], 0, 0.7)
    box("inbox_tray", 0.6, 0.4, 0.12, INBOX[0], INBOX[1], 0.74, color=PAL["wood_dark"], bevel=0.02)

    # lounge + coffee bar
    place("rug_oval_A", -17.5, 6.4, 0, 1.4, block=False)
    place("couch_pillows", -17.5, 4.1, 0, 1)
    place("table_low", -17.5, 6.3, 0, 0.85)
    place("armchair_pillows", -20.4, 6.4, math.pi / 2, 0.9)
    place("armchair", -14.6, 6.6, -math.pi / 2, 0.9)
    place("lamp_standing", -20.6, 3.6, 0, 0.9)
    place("shelf_A_big", -FLOOR_W / 2 + 0.6, 9.2, math.pi / 2, 0.9)
    box("bar_counter", 3.6, 0.8, 0.95, -14.8, 10.1, color="#3b3a3e", bevel=0.04, block=True)
    box("bar_top", 3.8, 0.95, 0.08, -14.8, 10.05, 0.95, color="#d7c3a5", bevel=0.02)
    box("espresso", 0.6, 0.45, 0.55, -15.9, 10.15, 1.03, color="#c9ccd1", bevel=0.06)
    for x in (-15.6, -13.9):
        place("chair_stool_wood", x, 9.2, 0, 0.9)

    # meeting room
    place("rug_rectangle_A", MEET["tx"], MEET["tz"], 0, 1.6, block=False)
    box("meet_table", 6, 1.7, 0.1, MEET["tx"], MEET["tz"], 0.72, color=PAL["wood"], bevel=0.03)
    for dx in (-2.6, 2.6):
        box("meet_leg", 0.2, 1.3, 0.72, MEET["tx"] + dx, MEET["tz"], color=PAL["steel"], bevel=0.02)
    obstacles.append([MEET["tx"] - 3.05, MEET["tz"] - 0.9, MEET["tx"] + 3.05, MEET["tz"] + 0.9])
    for dx in (-2, 0, 2):
        place("chair_A", MEET["tx"] + dx, MEET["tz"] - 1.25, 0, 0.85)
        place("chair_A", MEET["tx"] + dx, MEET["tz"] + 1.25, math.pi, 0.85)
        spots["meetSeats"] += [[MEET["tx"] + dx, MEET["tz"] - 1.7, 0], [MEET["tx"] + dx, MEET["tz"] + 1.7, math.pi]]
    place("chair_A", MEET["tx"] - 3.6, MEET["tz"], math.pi / 2, 0.85)
    place("chair_A", MEET["tx"] + 3.6, MEET["tz"], -math.pi / 2, 0.85)
    spots["meetSeats"] += [[MEET["tx"] - 4.05, MEET["tz"], math.pi / 2], [MEET["tx"] + 4.05, MEET["tz"], -math.pi / 2]]
    d0, d1 = MEET["door"]
    glass_wall(MEET["x0"], MEET["z0"], d0, MEET["z0"])
    glass_wall(d1, MEET["z0"], MEET["x1"], MEET["z0"])
    glass_wall(MEET["x0"], MEET["z0"], MEET["x0"], MEET["z1"])
    glass_wall(MEET["x1"], MEET["z0"], MEET["x1"], MEET["z1"], 1.2)
    glass_wall(MEET["x0"], MEET["z1"], MEET["x1"], MEET["z1"], 1.2)
    box("meet_screen", 0.08, 3.0, 1.7, MEET["x0"] + 0.12, MEET["tz"], 0.75, color=PAL["steel"], bevel=0.02)
    box("meet_screen_glow", 0.02, 2.8, 1.5, MEET["x0"] + 0.18, MEET["tz"], 0.85, material=mat(PAL["screen"], 0.4, emit=1.5), bevel=0)

    # terrace
    def railing(x0, z0, x1, z1):
        along_x = abs(x1 - x0) > abs(z1 - z0)
        L = math.hypot(x1 - x0, z1 - z0)
        cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
        box("rail", L if along_x else 0.08, 0.08 if along_x else L, 0.07, cx, cz, 0.95, color=PAL["steel"], bevel=0.01)
        t = -L / 2
        while t <= L / 2 + 0.01:
            box("baluster", 0.06, 0.06, 1.0, cx + (t if along_x else 0), cz + (0 if along_x else t), color=PAL["steel"], bevel=0)
            t += 1.1

    railing(LOFT_X1, -FLOOR_D / 2 + 0.15, FLOOR_W / 2 - 0.15, -FLOOR_D / 2 + 0.15)
    railing(FLOOR_W / 2 - 0.15, -FLOOR_D / 2 + 0.15, FLOOR_W / 2 - 0.15, FLOOR_D / 2 - 0.15)
    railing(LOFT_X1, FLOOR_D / 2 - 0.15, FLOOR_W / 2 - 0.15, FLOOR_D / 2 - 0.15)

    def tree(x, z, s=1.0):
        cyl("pot", 0.5 * s, 0.6 * s, x, z, color=PAL["pot"], r2=0.38 * s, block=True)
        cyl("trunk", 0.1 * s, 1.0 * s, x, z, 0.5 * s, color=PAL["wood_dark"], verts=8)
        sphere("crown", 0.7 * s, x, z, 1.75 * s, PAL["leaf"])
        sphere("crown", 0.5 * s, x + 0.3 * s, z + 0.12 * s, 2.1 * s, PAL["leaf2"])

    def planter(x, z, L, along_x):
        box("planter", L if along_x else 0.7, 0.7 if along_x else L, 0.55, x, z, color="#7a5a40", bevel=0.04, block=True)
        t = -L / 2 + 0.4
        while t < L / 2 - 0.2:
            sphere("bush", 0.32, x + (t if along_x else 0), z + (0 if along_x else t), 0.65, PAL["leaf"] if int(t * 10) % 2 else PAL["leaf2"])
            t += 0.55

    planter(12, -10.4, 5, True)
    planter(21.3, -1.5, 5, False)
    planter(21.3, 6.5, 5, False)
    planter(8.5, 10.4, 3.5, True)
    for (x, z, s) in ((5.4, -10, 0.9), (21, 2.6, 0.85), (5.4, 10, 0.8), (16.5, 10.1, 0.8)):
        tree(x, z, s)

    # greenhouse (frames baked; glass separate)
    gx, gz, gw, gd, gh = 17.8, -7.6, 6.0, 4.6, 2.0
    g = box("gh_glass", gw, gd, gh, gx, gz, color=PAL["glass"], bevel=0)
    g["glass"] = True
    obstacles.append([gx - gw / 2, gz - gd / 2, gx + gw / 2, gz + gd / 2])
    for sx in (-1, 1):
        for sz in (-1, 1):
            box("gh_post", 0.08, 0.08, gh + 0.7 * (sz == 0), gx + sx * gw / 2, gz + sz * gd / 2, color=PAL["white"], bevel=0)
    box("gh_ridge", gw + 0.1, 0.08, 0.08, gx, gz, gh + 0.7, color=PAL["white"], bevel=0)
    for z in (-1.2, 1.2):
        box("gh_bench", gw - 0.8, 0.9, 0.5, gx, gz + z, color=PAL["wood"], bevel=0.03)
        for i in range(9):
            sphere("gh_plant", 0.26, gx - 2.3 + i * 0.57, gz + z, 0.72, PAL["leaf"] if i % 2 else PAL["leaf2"])

    # water tower
    for lx, lz in ((-0.8, -0.8), (0.8, -0.8), (-0.8, 0.8), (0.8, 0.8)):
        box("wt_leg", 0.14, 0.14, 2.2, 7.4 + lx, -8.9 + lz, color="#3a3836", bevel=0)
    cyl("wt_tank", 1.25, 1.9, 7.4, -8.9, 2.2, color="#8b6142", block=True)
    cyl("wt_roof", 1.4, 0.8, 7.4, -8.9, 4.1, color="#6e4d36", r2=0.02)

    # picnic table, grill, loungers
    box("picnic_top", 3.0, 1.1, 0.1, 13, 1.05, 0.72, color=PAL["wood"], bevel=0.03)
    for dz in (-1.05, 1.05):
        box("picnic_bench", 3.0, 0.38, 0.08, 13, 1.05 + dz, 0.42, color=PAL["wood"], bevel=0.02)
    for dx in (-1.2, 1.2):
        box("picnic_leg", 0.12, 2.4, 0.72, 13 + dx, 1.05, color=PAL["wood_dark"], bevel=0.02)
    obstacles.append([11.5, 0.5, 14.5, 1.6])
    cyl("grill", 0.45, 0.4, 18.6, 1.0, 0.6, color="#2b2b2d", r2=0.3, block=True)
    for (x, c) in ((10.6, "#7fb8e6"), (13.6, "#ffffff")):
        box("lounger", 0.75, 1.7, 0.3, x, 8.6, color="#c9a27a", bevel=0.03, block=True)
        box("lounger_pad", 0.7, 1.2, 0.08, x, 8.8, 0.3, color=c, bevel=0.03)
    cyl("parasol_pole", 0.04, 2.4, 12.1, 8.9, color="#d9d2c5", verts=8)
    cyl("parasol", 1.5, 0.55, 12.1, 8.9, 2.2, color="#f6efe2", r2=0.02)

    # string lights
    poles = [(LOFT_X1 + 0.4, -10.6), (21.6, -10.6), (21.6, 10.6), (LOFT_X1 + 0.4, 10.6), (LOFT_X1 + 0.4, -1.5), (21.6, -2)]
    for (x, z) in poles:
        box("light_pole", 0.08, 0.08, 3.4, x, z, color=PAL["steel"], bevel=0)
    bulb = mat(PAL["bulb"], 0.3, emit=6.0, name="bulb")
    for a, b in ((0, 5), (5, 4), (4, 2), (2, 3), (1, 5)):
        (ax, az), (bx, bz) = poles[a], poles[b]
        for i in range(1, 16):
            t = i / 16
            x, z = ax + (bx - ax) * t, az + (bz - az) * t
            y = 3.3 - math.sin(t * math.pi) * 0.8
            s = sphere("bulb", 0.07, x, z, y, PAL["bulb"])
            s.data.materials[0] = bulb

    # the city around (simple blocks with lit windows)
    import random
    rnd = random.Random(11)
    win_lit = mat(PAL["bulb"], 0.5, emit=1.5, name="window_lit")
    for gx_ in range(-54, 55, 11):
        for gz_ in range(-44, 45, 11):
            if abs(gx_) < 30 and abs(gz_) < 19:
                continue
            behind = gx_ < -25 or gz_ < -14
            w, d = 6 + rnd.random() * 3.5, 6 + rnd.random() * 3.5
            top = (-8 + rnd.random() * 10) if behind else (-20 + rnd.random() * 12)
            bot = -34
            cx, cz = gx_ + (rnd.random() - 0.5) * 2, gz_ + (rnd.random() - 0.5) * 2
            box("city", w, d, top - bot, cx, cz, bot, color=rnd.choice(PAL["city"]), bevel=0)
            # a few lit windows on the camera-facing sides
            for k in range(int((top - bot) / 1.4)):
                y = top - 1.0 - k * 1.4
                if rnd.random() < 0.5:
                    box("cwin", 0.55, 0.04, 0.75, cx + (rnd.random() - 0.5) * (w - 1), cz + d / 2 + 0.02, y, material=win_lit, bevel=0)
                if rnd.random() < 0.5:
                    box("cwin", 0.04, 0.55, 0.75, cx + w / 2 + 0.02, cz + (rnd.random() - 0.5) * (d - 1), y, material=win_lit, bevel=0)

    # light: warm late-afternoon sun + soft sky
    world = bpy.data.worlds.new("sky")
    sc.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = hexrgb("#c9d6ea")
    bg.inputs["Strength"].default_value = 1.1
    sun_data = bpy.data.lights.new("sun", "SUN")
    sun_data.energy = 3.6
    sun_data.angle = math.radians(9)
    sun_data.color = (1.0, 0.82, 0.64)
    sun = bpy.data.objects.new("sun", sun_data)
    sc.collection.objects.link(sun)
    sun.rotation_euler = (math.radians(56), 0, math.radians(-38))

    # camera matching the web view (for previews)
    cam_data = bpy.data.cameras.new("cam")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = 50
    cam = bpy.data.objects.new("cam", cam_data)
    sc.collection.objects.link(cam)
    cam.location = P(34 - 1.0, 34 - 1.5, 30)
    look = __import__("mathutils").Vector(P(-1.0, -1.5, 0.6)) - cam.location
    cam.rotation_euler = look.to_track_quat("-Z", "Y").to_euler()
    sc.camera = cam
    sc.render.resolution_x, sc.render.resolution_y = 1920, 900
    sc.render.engine = "CYCLES"
    sc.cycles.samples = 64
    try:
        sc.view_settings.view_transform = "Standard"
    except Exception:
        pass

    # nav data next to the GLB
    walkable = [
        [[-21.4, -10.4], [3.8, -10.4], [3.8, 10.4], [-21.4, 10.4]],
        [[4.2, -10.4], [21.4, -10.4], [21.4, 10.4], [4.2, 10.4]],
        [[3.6, -1.2], [4.4, -1.2], [4.4, 2.0], [3.6, 2.0]],
    ]
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, "office.json"), "w") as f:
        json.dump({"spots": spots, "obstacles": obstacles, "walkable": walkable, "teamPods": TEAM_POD}, f)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "office_src.blend"), copy=True)


# ── bake: everything static into one mesh with a lightmap ───────────────────
def bake():
    sc = bpy.context.scene
    # hide the furniture sources, gather static meshes (not glass)
    meshes = [o for o in sc.objects if o.type == "MESH" and not o.get("glass") and not o.name.startswith("src_")
              and not (o.parent and o.parent.name.startswith("src_"))]
    glass = [o for o in sc.objects if o.type == "MESH" and o.get("glass")]
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.make_single_user(object=True, obdata=True)
    bpy.ops.object.convert(target="MESH")  # applies modifiers
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    bpy.ops.object.join()
    office = bpy.context.active_object
    office.name = "office"
    # lightmap UVs
    me = office.data
    if not me.uv_layers:
        me.uv_layers.new(name="UVMap")
    lm = me.uv_layers.new(name="Lightmap")
    me.uv_layers.active = lm
    for uv in me.uv_layers:
        uv.active_render = uv.name != "Lightmap"
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.003, area_weight=0.0)
    bpy.ops.uv.pack_islands(margin=0.002)
    bpy.ops.object.mode_set(mode="OBJECT")
    img = bpy.data.images.new("office_bake", BAKE_SIZE, BAKE_SIZE, alpha=False, float_buffer=True)
    for m in me.materials:
        m.use_nodes = True
        n = m.node_tree.nodes.new("ShaderNodeTexImage")
        n.image = img
        m.node_tree.nodes.active = n
    sc.render.engine = "CYCLES"
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        for kind in ("OPTIX", "CUDA", "HIP", "METAL"):
            try:
                prefs.compute_device_type = kind
                prefs.get_devices()
                if any(d.type == kind for d in prefs.devices):
                    for d in prefs.devices:
                        d.use = True
                    sc.cycles.device = "GPU"
                    break
            except Exception:
                continue
    except Exception:
        pass
    sc.cycles.samples = BAKE_SAMPLES
    sc.render.bake.margin = 6
    bpy.ops.object.bake(type="COMBINED", pass_filter={"DIRECT", "INDIRECT", "DIFFUSE", "GLOSSY", "TRANSMISSION", "EMIT"})
    # denoise the bake through the compositor
    img.filepath_raw = os.path.join(OUT, "office_bake.exr")
    img.file_format = "OPEN_EXR"
    img.save()
    # swap to one unlit material showing the lightmap
    baked = bpy.data.materials.new("office_baked")
    baked.use_nodes = True
    nt = baked.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    uvn = nt.nodes.new("ShaderNodeUVMap")
    uvn.uv_map = "Lightmap"
    nt.links.new(uvn.outputs["UV"], tex.inputs["Vector"])
    emit = nt.nodes.new("ShaderNodeEmission")
    nt.links.new(tex.outputs["Color"], emit.inputs["Color"])
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])
    me.materials.clear()
    me.materials.append(baked)
    for uv in list(me.uv_layers):
        if uv.name != "Lightmap":
            me.uv_layers.remove(uv)
    for g in glass:
        g.data.materials.clear()
        g.data.materials.append(mat(PAL["glass"], 0.05, alpha=0.2, name="glass"))
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "office_baked.blend"), copy=True)


def export():
    # 8-bit sRGB copy of the bake for the GLB
    img = bpy.data.images.get("office_bake")
    if img:
        img8 = img.copy()
        img8.name = "office_bake_png"
        img8.filepath_raw = os.path.join(OUT, "office_bake.png")
        img8.file_format = "PNG"
        img8.save()
    bpy.ops.object.select_all(action="DESELECT")
    for o in bpy.context.scene.objects:
        if o.type == "MESH" and (o.name == "office" or o.get("glass")):
            o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(OUT, "office.glb"),
        export_format="GLB",
        use_selection=True,
        export_image_format="WEBP",
        export_apply=True,
        export_yup=True,
    )


def run(fn):
    """Operators need a window / 3D view context; the MCP runs code without one."""
    wm = bpy.context.window_manager
    win = wm.windows[0]
    area = next((a for a in win.screen.areas if a.type == "VIEW_3D"), None) or win.screen.areas[0]
    region = next((r for r in area.regions if r.type == "WINDOW"), area.regions[0])
    with bpy.context.temp_override(window=win, area=area, region=region):
        fn()


if STEP in ("build", "all"):
    run(build)
if STEP in ("bake", "all"):
    run(bake)
if STEP in ("export", "all"):
    run(export)
