"""Kero Office — the rooftop loft, built to match docs/art/scenes/rooftop-loft.jpg.

Run inside Blender (through the Blender MCP or the Scripting tab):

    import runpy
    runpy.run_path(r"<dir>/build_rooftop.py",
                   init_globals={"ASSETS": r"<dir with furniture/>", "OUT": r"<out dir>", "STEP": "build"})

Coordinates are the web app's: x to the screen's lower right, z to the lower
left, y up (Blender location = (x, -z, y)). The loft's back corner is (0, 0).
Everything that blocks walking registers a footprint in `obstacles`; seats and
standing spots go to `spots`; both are written to OUT/office.json.
"""
import json
import math
import os
import random

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

ASSETS = globals().get("ASSETS") or os.getcwd()
OUT = globals().get("OUT") or os.path.join(ASSETS, "scenes")
STEP = globals().get("STEP", "build")

# ── layout ──────────────────────────────────────────────────────────────────
# task 029 (ten animals): the floor grew DZ towards the viewer and a third row of desks went in.
# 2026-12 "roomier office": everything was too crammed, so the loft grew DX wider (the glass partition, the meeting
# room and the whole terrace moved right by DX) and DZ2 deeper (the meeting room and the front zone moved forward).
# The desks are now 3.5 m apart side to side (was 1.9) and 3.6 m row to row (was 3), the boss got a corner of
# its own, and the new Tripo props (batch 2026-12) have fixed slots: PROPS below.
DZ = 3.5
DX = 4.0              # loft width added in 2026-12; the terrace section is built in its old coordinates + DX
DZ2 = 2.5             # loft depth added in 2026-12
BX0, BX1, BZ0, BZ1 = 0.0, 12.0 + DX, -5.0, 11.5 + DZ + DZ2   # roof slab: x 0..16, z -5..17.5
LOFT_X = 7.2 + DX     # glass partition loft | terrace (for z < MEET_Z0)
MEET_X0, MEET_Z0 = 8.0 + DX, 8.2 + DZ2   # meeting room: x 12..15.6, z 10.7..17.5
MEET_X1 = 11.6 + DX
MEET_DOOR = MEET_Z0 + 3.1     # door in the glass wall towards the loft: z MEET_DOOR..+MEET_DOOR_W
MEET_DOOR_W = 1.8             # 2026-12: was 1.0 and ten people bunched up in it
NEON_X1 = 5.0 + DX    # brick back wall ends here; glass doors to the terrace after it
WALL_H = 3.3
DESK_COLS = [2.6, 6.1, 9.6]
DESK_ROWS = [2.4, 6.0, 9.6]
# ten desks, one per team: three rows of three (1.5 m of desk + a 2.1 m aisle; 2 m between a desk's far edge and
# the next column's chair) and the boss's desk in the front-left corner.
# Desks 0-5 are the first six animals'; 6-8 the third row, 9 the boss's desk.
# teamDesks[i] is the desk of SCENE_ORDER[i] (lib/live/teams.ts): mail, school, home, lock, dev, money, ops, art, biz, boss.
DESKS = [(x, z) for z in DESK_ROWS for x in DESK_COLS] + [(2.6, 12.6)]
TEAM_DESKS = list(range(10))
# where the animal stands to wave, relative to the desk (default: in front, by the chair)
DESK_WAVE = {}
# camera: target on the floor plan and frame width (30 before 2026-12; it grew with the roof). Phones frame the
# desks at a fixed width so the animals do not shrink there
CAM_T = (7.7, 6.0)
ORTHO = 35.5
PHONE = dict(target=[6.1, 0.9, 7.6], width=20.0)

# Prop slots for the Tripo batch 2026-12 (filenames = the GLB names). Until public/live/props/<name>.glb exists a
# simple stand-in is built in its place (see prop()), so the slot already blocks walking and the bake has
# something there. x, z = floor position of the prop's centre, face = the way its front looks (0 = +z, the
# camera's lower left; pi/2 = +x), y = height it stands on, size = max footprint metres (w along its front, d deep, h).
PROPS = {
    "espresso_machine": dict(x=11.45, z=11.75, face=-math.pi / 2, y=0.95, size=(0.45, 0.4, 0.45), where="coffee bar counter"),
    "water_cooler":     dict(x=11.5, z=13.45, face=-math.pi / 2, y=0.0, size=(0.4, 0.4, 1.3), h=1.15, where="coffee bar, by the meeting room door"),
    "monstera_pot":     dict(x=10.7, z=7.8, face=-math.pi / 2, y=0.0, size=(0.9, 0.9, 1.5), h=1.4, where="by the glass partition, third row"),
    "printer":          dict(x=6.4, z=0.6, face=0.0, y=0.62, size=(0.6, 0.5, 0.35), where="back wall, on a low cabinet"),
    "whiteboard_stand": dict(x=14.9, z=16.92, face=math.pi + 0.6, y=0.0, size=(1.2, 0.5, 1.8), h=1.7, where="meeting room, front corner by the table"),
    "desk_monitor":     dict(x=None, z=None, face=math.pi / 2, y=0.78, size=(0.7, 0.3, 0.5), tris=2500, where="every team desk (replaces the built-in monitor + keyboard)"),
    "bean_bag":         dict(x=4.05, z=16.85, face=-2.4, y=0.0, size=(0.9, 0.9, 0.7), where="lounge, by the sofa"),
    "coat_rack":        dict(x=0.6, z=7.9, face=math.pi / 2, y=0.0, size=(0.5, 0.5, 1.8), h=1.7, where="window wall, between the 2nd and 3rd windows"),
    "mail_tray":        dict(x=2.6 + 0.24, z=2.4 - 0.2, face=-math.pi / 2, y=0.78, size=(0.35, 0.3, 0.2), where="on 蜜柚's desk (desk 0)"),
    "easel":            dict(x=6.1 + 1.15, z=9.6 - 0.2, face=-math.pi / 2, y=0.0, size=(0.8, 0.7, 1.7), h=1.55, where="beside 团子's desk (desk 7)"),
    "server_cabinet":   dict(x=2.6 + 1.0, z=9.6 + 0.35, face=-math.pi / 2, y=0.0, size=(0.6, 0.6, 1.2), h=0.95, where="beside 球球's desk (desk 6)"),
    "corkboard":        dict(x=7.7, z=0.24, face=0.0, y=1.15, size=(1.2, 0.06, 0.85), flat=True, where="back brick wall, above the printer"),
}

C = dict(
    plank1="#b98352", plank2="#a87446", plank_seam="#6f4a2c",
    paver1="#c8a98f", paver2="#b99a82", paver_seam="#8d7463",
    brick1="#9c4a35", brick2="#8a3f2e", brick3="#ad5a43", mortar="#7d4a3a",
    steel="#26262a", wood="#b9824f", wood_dark="#7a5233", wood_light="#d3a070",
    chair="#6e7d58", chair_dark="#4f5b40", leather="#9a5a34", cream="#efe2cc",
    leaf1="#5f9a4a", leaf2="#7bb35a", leaf3="#4a7f3d", pot="#c08a5e", pot2="#d9c7ae",
    pink="#f2a7c0", lilac="#b79be0", white="#f4efe6", yellow="#f3d36a",
    glassdusk="#6f6bb0", warm="#ffb866", bulb="#ffc97a", neon_pink="#ff7eb6", neon_teal="#59e3d0",
    screen="#8ea2ff", tower="#9a6a45", tower_dark="#5c4030", roof="#55525a",
)

TIME = globals().get("TIME", "dusk")
TIMES = {
    # sky: gradient up the frame (bottom -> top); amb: what lights the scene; sun: colour, energy, elevation, azimuth
    # morning: a low golden sun from behind the arched windows, so it falls through them across the desks
    "morning": dict(sky=("#9cc4ee", "#bcd9f5", "#f3e6cf", "#ffe6b8", "#fff0cf"), amb=("#ead9c4", 0.7), sun=((1.0, 0.8, 0.52), 13.0, 27, -105, 2.5),
                    # nobody has the lights on in the morning: lamps, string lights and neon are off (0.03 keeps the
                    # rooms behind the facade from going black; their fill stands in for daylight through the windows)
                    lamp=0.03, emit=0.0, citywin=0.05, room=0.4, haze="#f4e3c6", city=("#cdbfb4", "#d6c2b0", "#dcc6ac", "#c2bcb8"), glass="#cfe2f5",
                    # +0.9 stops: the first public morning (2026-12-03) was rendered/baked this bright; without it
                    # the daylight scene comes out a stop darker than dusk (029). bake_export.py has the matching EXPOSURE.
                    exposure=0.9),
    "dusk": dict(sky=("#6a5a9c", "#9a78b4", "#dc98b4", "#ffb08a", "#ffd29a"), amb=("#d6a4c2", 1.5), sun=((1.0, 0.56, 0.36), 3.6, 14, -128),
                 lamp=2.6, emit=1.0, citywin=1.3, room=1.0, haze="#f0b4ac", city=("#8e80ac", "#9c84a8", "#aa8a9c", "#7e80a6"), glass="#8f86c8"),
    "night": dict(sky=("#141a3c", "#1d2550", "#2a3266", "#3a3f7a", "#4a4a86"), amb=("#3b4a8c", 0.55), sun=((0.6, 0.72, 1.0), 0.5, 50, 150),
                  lamp=3.4, emit=1.25, citywin=2.2, room=1.25, haze="#3c4276", city=("#333a66", "#3a3c68", "#403c62", "#2e3660"), glass="#2c356e"),
}
T = TIMES[TIME]

# deskSitY / meetSitY: how far to lift a sitting animal (Tripo's sit clip sits on the floor).
# Seats are high and the meeting table low on purpose: the animals are mostly head, and at human
# furniture heights a seated one has its chin on the table.
spots = {"desks": [], "lounge": [], "meetSeats": [], "inbox": None, "deskSitY": 0.39, "meetSitY": 0.33}
obstacles = []
_SC = {}
_mats = {}
rnd = random.Random(7)


_OFF = [0.0]   # z offset for the parts of the loft that moved forward in 029: P() and block() add it
_XOFF = [0.0]  # x offset, the same for the parts that moved right in 2026-12 (the terrace: + DX)


def P(x, z, y=0.0):
    return (x + _XOFF[0], -(z + _OFF[0]), y)


def lin(h):
    h = h.lstrip("#")
    s = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in s] + [1.0]


def mat(color, rough=0.85, emit=0.0, name=None, raw=False):
    if emit and not raw:
        emit = emit * T["emit"]
        if emit < 0.02:
            # switched off: an unlit bulb, shade or screen is a dull version of its colour, not a bright one
            h = color.lstrip("#")
            color = "#" + "".join(f"{round(int(h[i:i + 2], 16) * 0.45 + g * 0.55):02x}" for i, g in zip((0, 2, 4), (150, 146, 142)))
            emit = 0.0
    key = (color, rough, emit)
    m = _mats.get(key)
    if m:
        return m
    m = bpy.data.materials.new(name or f"k_{color.strip('#')}_{emit}")
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = lin(color)
    b.inputs["Roughness"].default_value = rough
    if emit:
        b.inputs["Emission Color"].default_value = lin(color)
        b.inputs["Emission Strength"].default_value = emit
    _mats[key] = m
    return m


def tile_mat(name, c1, c2, seam, width, height, mortar=0.012, wall=False, offset=0.5):
    """Brick-texture material in world space: bricks on walls, planks / pavers on floors."""
    if name in _mats:
        return _mats[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Roughness"].default_value = 0.9
    tex = nt.nodes.new("ShaderNodeTexBrick")
    tex.inputs["Color1"].default_value = lin(c1)
    tex.inputs["Color2"].default_value = lin(c2)
    tex.inputs["Mortar"].default_value = lin(seam)
    tex.inputs["Scale"].default_value = 1.0
    tex.inputs["Mortar Size"].default_value = mortar
    tex.inputs["Brick Width"].default_value = width
    tex.inputs["Row Height"].default_value = height
    tex.offset = offset
    geo = nt.nodes.new("ShaderNodeNewGeometry")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(geo.outputs["Position"], sep.inputs[0])
    if wall:
        nsep = nt.nodes.new("ShaderNodeSeparateXYZ")
        nt.links.new(geo.outputs["Normal"], nsep.inputs[0])
        ab = nt.nodes.new("ShaderNodeMath")
        ab.operation = "ABSOLUTE"
        nt.links.new(nsep.outputs["X"], ab.inputs[0])
        gt = nt.nodes.new("ShaderNodeMath")
        gt.operation = "GREATER_THAN"
        gt.inputs[1].default_value = 0.5
        nt.links.new(ab.outputs[0], gt.inputs[0])
        along = nt.nodes.new("ShaderNodeMix")  # float mix: X if the wall faces ±Y, else Y
        along.data_type = "FLOAT"
        nt.links.new(gt.outputs[0], along.inputs[0])
        nt.links.new(sep.outputs["X"], along.inputs[2])
        nt.links.new(sep.outputs["Y"], along.inputs[3])
        comb = nt.nodes.new("ShaderNodeCombineXYZ")
        nt.links.new(along.outputs[0], comb.inputs["X"])
        nt.links.new(sep.outputs["Z"], comb.inputs["Y"])
        nt.links.new(comb.outputs[0], tex.inputs["Vector"])
    else:
        nt.links.new(geo.outputs["Position"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], b.inputs["Base Color"])
    _mats[name] = m
    return m


def glass_m():
    m = _mats.get("glass")
    if not m:
        m = bpy.data.materials.new("glass")
        m.use_nodes = True
        nt = m.node_tree
        for n in list(nt.nodes):
            nt.nodes.remove(n)
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        tr = nt.nodes.new("ShaderNodeBsdfTransparent")
        tr.inputs["Color"].default_value = lin("#eef6ff")
        gl = nt.nodes.new("ShaderNodeBsdfGlossy")
        gl.inputs["Roughness"].default_value = 0.03
        gl.inputs["Color"].default_value = lin("#f4f8ff")
        fr = nt.nodes.new("ShaderNodeFresnel")
        fr.inputs["IOR"].default_value = 1.5
        k = nt.nodes.new("ShaderNodeMath")       # a little extra sheen so panes read as glass
        k.operation = "MULTIPLY_ADD"
        k.inputs[1].default_value = 1.6
        k.inputs[2].default_value = 0.04
        nt.links.new(fr.outputs[0], k.inputs[0])
        # only the face towards the viewer reflects; leaving the pane must not (it would go mirror-black)
        geo = nt.nodes.new("ShaderNodeNewGeometry")
        front = nt.nodes.new("ShaderNodeMath")
        front.operation = "SUBTRACT"
        front.inputs[0].default_value = 1.0
        nt.links.new(geo.outputs["Backfacing"], front.inputs[1])
        kf = nt.nodes.new("ShaderNodeMath")
        kf.operation = "MULTIPLY"
        nt.links.new(k.outputs[0], kf.inputs[0])
        nt.links.new(front.outputs[0], kf.inputs[1])
        mx = nt.nodes.new("ShaderNodeMixShader")
        nt.links.new(kf.outputs[0], mx.inputs[0])
        nt.links.new(tr.outputs[0], mx.inputs[1])
        nt.links.new(gl.outputs[0], mx.inputs[2])
        nt.links.new(mx.outputs[0], out.inputs["Surface"])
        _mats["glass"] = m
    return m


def _obj(name, bm, smooth=False):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if smooth:
        for poly in me.polygons:
            poly.use_smooth = True
    o = bpy.data.objects.new(name, me)
    _SC["scene"].collection.objects.link(o)
    return o


def block(x0, z0, x1, z1):
    z0, z1 = z0 + _OFF[0], z1 + _OFF[0]
    x0, x1 = x0 + _XOFF[0], x1 + _XOFF[0]
    obstacles.append([round(min(x0, x1), 2), round(min(z0, z1), 2), round(max(x0, x1), 2), round(max(z0, z1), 2)])


def box(name, w, d, h, x, z, y=0.0, color="#ffffff", bevel=0.0, m=None, solid=False, rot=None, emit=0.0):
    """w along x, d along z, h up; (x, z) centre, y bottom."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(w, d, h), verts=bm.verts)
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=min(bevel, w / 2.5, d / 2.5, h / 2.5), segments=2, affect="EDGES", profile=0.5)
    o = _obj(name, bm, smooth=bevel > 0)
    o.location = P(x, z, y + h / 2)
    if rot:
        o.rotation_euler = rot
    o.data.materials.append(m or mat(color, emit=emit))
    if solid:
        block(x - w / 2, z - d / 2, x + w / 2, z + d / 2)
    return o


def cyl(name, r, h, x, z, y=0.0, color="#ffffff", seg=16, r2=None, m=None, solid=False, rot=None, emit=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=h)
    o = _obj(name, bm, smooth=True)
    o.location = P(x, z, y + h / 2)
    if rot:
        o.rotation_euler = rot
    o.data.materials.append(m or mat(color, emit=emit))
    if solid:
        block(x - r, z - r, x + r, z + r)
    return o


def ball(name, r, x, z, y, color, sub=2, scale=None, m=None, emit=0.0):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
    if scale:
        bmesh.ops.scale(bm, vec=scale, verts=bm.verts)
    o = _obj(name, bm, smooth=True)
    o.location = P(x, z, y)
    o.data.materials.append(m or mat(color, emit=emit))
    return o


def light(x, z, y, watts, color=(1.0, 0.66, 0.36), radius=0.18):
    d = bpy.data.lights.new("pt", "POINT")
    d.energy = watts * T["lamp"]
    d.color = color
    d.shadow_soft_size = radius
    o = bpy.data.objects.new("pt", d)
    _SC["scene"].collection.objects.link(o)
    o.location = P(x, z, y)
    return o


# ── furniture pieces ────────────────────────────────────────────────────────
def plant(x, z, s=1.0, y=0.0, kind=0, solid=True):
    """Potted leafy plant: kind 0 bushy, 1 tall palm-like, 2 small desk plant."""
    pc = C["pot"] if kind != 2 else C["pot2"]
    if kind == 2:
        cyl("pot", 0.06 * s, 0.09 * s, x, z, y, color=pc, r2=0.075 * s, seg=10)
        for i in range(4):
            a = i * 1.7
            ball("leaf", 0.07 * s, x + math.cos(a) * 0.04 * s, z + math.sin(a) * 0.04 * s, y + 0.15 * s + (i % 2) * 0.05 * s, [C["leaf1"], C["leaf2"]][i % 2], sub=1)
        return
    cyl("pot", 0.2 * s, 0.34 * s, x, z, y, color=pc, r2=0.27 * s, seg=14, solid=solid)
    cyl("soil", 0.25 * s, 0.03 * s, x, z, y + 0.33 * s, color="#4a3626", seg=14)
    if kind == 0:
        for i in range(9):
            a = i * 2.4 + rnd.random()
            rr = (0.12 + 0.22 * rnd.random()) * s
            ball("leaf", (0.2 + rnd.random() * 0.1) * s, x + math.cos(a) * rr, z + math.sin(a) * rr, y + (0.55 + rnd.random() * 0.55) * s,
                 [C["leaf1"], C["leaf2"], C["leaf3"]][i % 3], sub=1, scale=(1, 1, 0.75))
    else:
        cyl("stem", 0.03 * s, 0.9 * s, x, z, y + 0.3 * s, color="#5a7a3a", seg=6)
        for i in range(8):
            a = i * 0.8
            tilt = 0.9 + 0.3 * (i % 3)
            o = ball("frond", 0.34 * s, x + math.cos(a) * 0.3 * s, z + math.sin(a) * 0.3 * s, y + (1.05 + 0.12 * (i % 3)) * s,
                     [C["leaf1"], C["leaf3"], C["leaf2"]][i % 3], sub=1, scale=(1.0, 0.36, 0.12))
            o.rotation_euler = (0, -0.5 * tilt * 0.6, -a)


def flowers(x, z, y, n=5, spread=0.3, colors=("pink", "lilac", "white")):
    for i in range(n):
        a = rnd.random() * 6.28
        r = rnd.random() * spread
        ball("flower", 0.09 + rnd.random() * 0.05, x + math.cos(a) * r, z + math.sin(a) * r, y + rnd.random() * 0.12, C[colors[i % len(colors)]], sub=1)


def office_chair(x, z, face):
    """face: direction the sitter looks (radians, 0 = +z, pi/2 = +x)."""
    dx, dz = math.sin(face), math.cos(face)
    for k in range(5):
        a = k * 2 * math.pi / 5 + 0.3
        box("chair_spoke", 0.05, 0.27, 0.035, x + math.cos(a) * 0.13, z + math.sin(a) * 0.13, 0.05, color=C["steel"], rot=(0, 0, math.pi / 2 - a))
        ball("chair_wheel", 0.04, x + math.cos(a) * 0.26, z + math.sin(a) * 0.26, 0.04, C["steel"], sub=1)
    cyl("chair_post", 0.03, 0.42, x, z, 0.07, color=C["steel"], seg=8)
    ball("chair_seat", 0.36, x, z, 0.55, C["chair"], sub=2, scale=(0.9, 0.9, 0.2))
    # curved back: three rounded pads leaning slightly back
    for k, off in enumerate((-0.2, 0.0, 0.2)):   # set well back: the animals are round
        px = x - dx * (0.42 - abs(off) * 0.22) + dz * off
        pz = z - dz * (0.42 - abs(off) * 0.22) - dx * off
        ball("chair_back", 0.2, px, pz, 0.9, C["chair"] if k == 1 else C["chair_dark"], sub=2, scale=(0.62, 0.62, 1.25))
    for sgn in (-1, 1):
        box("chair_arm", 0.05, 0.26, 0.03, x + dz * sgn * 0.37, z - dx * sgn * 0.37, 0.72, color=C["steel"], rot=(0, 0, -face + math.pi / 2), bevel=0.01)
        box("chair_armpost", 0.03, 0.03, 0.16, x + dz * sgn * 0.37, z - dx * sgn * 0.37, 0.57, color=C["steel"])
    block(x - 0.38, z - 0.38, x + 0.38, z + 0.38)


def desk(i, x, z, team):
    """Desk long along z; the animal sits on the -x side facing +x (towards the camera's right)."""
    box("desk_top", 0.78, 1.5, 0.06, x, z, 0.72, color=C["wood"], bevel=0.015)
    for dz in (-0.68, 0.68):
        box("desk_leg", 0.7, 0.05, 0.72, x, z + dz, 0.0, color=C["steel"])
    box("desk_bar", 0.05, 1.36, 0.05, x + 0.3, z, 0.1, color=C["steel"])
    block(x - 0.39, z - 0.75, x + 0.39, z + 0.75)
    office_chair(x - 0.72, z, math.pi / 2)
    top = 0.78
    if team:
        # monitor near the far edge, screen towards the sitter (the Tripo desk_monitor once it exists)
        if has_prop("desk_monitor"):
            prop("desk_monitor", x=x + 0.08, z=z, face=-math.pi / 2)
        else:
            box("mon_stand", 0.1, 0.16, 0.03, x + 0.2, z, top, color=C["steel"])
            box("mon_neck", 0.04, 0.05, 0.22, x + 0.22, z, top, color=C["steel"])
            box("monitor", 0.04, 0.66, 0.4, x + 0.2, z, top + 0.16, color=C["steel"], bevel=0.008)
            box("screen", 0.012, 0.6, 0.34, x + 0.176, z, top + 0.19, color=C["screen"], emit=2.2)
            box("keyboard", 0.14, 0.42, 0.02, x - 0.1, z, top, color="#3a3a40")
        cyl("mug", 0.04, 0.09, x - 0.2, z + 0.5, top, color=[C["white"], C["chair"], C["pink"]][i % 3], seg=10)
        # desk lamp: glowing mushroom shade
        lz = z - 0.55
        cyl("lamp_base", 0.06, 0.02, x + 0.15, lz, top, color=C["wood_dark"], seg=10)
        cyl("lamp_stem", 0.015, 0.12, x + 0.15, lz, top + 0.02, color=C["wood_dark"], seg=6)
        ball("lamp_shade", 0.1, x + 0.15, lz, top + 0.2, C["bulb"], sub=2, scale=(1, 1, 0.8), emit=5.0)
        light(x + 0.15, lz, top + 0.38, 14)
        if i % 2 == 0:
            plant(x + 0.22, z + 0.55, 1.0, top, kind=2)
        else:
            for k in range(4):
                box("book", 0.16, 0.05, 0.22, x + 0.2, z + 0.42 + k * 0.055, top, color=["#c96a4a", "#5d7fa8", "#d9b45a", "#6e8f5a"][k])
        # the small stuff: notebook, pen cup, sticky notes, headphones or a second plant
        box("notebook", 0.18, 0.24, 0.02, x - 0.18, z - 0.3, top, color=["#e9dfcf", "#f2c9a0", "#cfe0e8"][i % 3], rot=(0, 0, 0.25))
        box("pen", 0.012, 0.14, 0.012, x - 0.18, z - 0.3, top + 0.02, color="#c96a4a", rot=(0, 0, 0.6))
        cyl("pen_cup", 0.04, 0.1, x + 0.26, z + 0.28, top, color=C["steel"], seg=8)
        for k in range(3):
            box("pen_in_cup", 0.01, 0.01, 0.16, x + 0.26 + (k - 1) * 0.02, z + 0.28 + (k % 2) * 0.02, top + 0.02, color=["#d9b45a", "#5d7fa8", "#c96a4a"][k], rot=(0.12 * (k - 1), 0.1, 0))
        for k in range(3):
            box("sticky", 0.07, 0.07, 0.004, x - 0.3, z + 0.12 + k * 0.09, top, color=[C["yellow"], C["pink"], "#a8e0c0"][k], rot=(0, 0, 0.1 * k))
        box("mouse", 0.06, 0.04, 0.025, x - 0.1, z + 0.3, top, color="#e9e4dc", bevel=0.01)
        if i % 3 == 0 and i != 0:     # desk 0 (蜜柚) has the mail_tray prop there
            box("tray", 0.24, 0.32, 0.05, x + 0.22, z - 0.2, top, color=C["wood_dark"])
            box("tray_paper", 0.2, 0.28, 0.03, x + 0.22, z - 0.2, top + 0.05, color=C["white"])
    else:
        box("laptop", 0.24, 0.34, 0.02, x - 0.05, z, top, color="#b9bcc4", bevel=0.005)
        cyl("mug", 0.04, 0.09, x - 0.15, z + 0.45, top, color=C["white"], seg=10)
        plant(x + 0.2, z - 0.5, 0.9, top, kind=2)
        box("paper_stack", 0.22, 0.3, 0.05, x + 0.15, z + 0.35, top, color=C["white"], rot=(0, 0, 0.15))
        cyl("lamp_base", 0.06, 0.02, x + 0.15, z - 0.2, top, color=C["wood_dark"], seg=10)
        ball("lamp_shade_off", 0.1, x + 0.15, z - 0.2, top + 0.2, "#e8d9c0", sub=2, scale=(1, 1, 0.8))
    wx, wz = DESK_WAVE.get(i, (-0.72, 1.22))
    spots["desks"].append({"x": x, "z": z, "seat": [round(x - 0.66, 2), z, math.pi / 2], "wave": [round(x + wx, 2), round(z + wz, 2), math.pi / 4], "team": team})


def arch_window_x0(z, w=2.1, h=1.7, sill=0.75):
    """Arched steel window on the x = 0 wall (looking out over the dusk city)."""
    x = 0.21
    glass = mat(T["glass"], 0.15, emit=0.9 if TIME != "morning" else 2.2, name="glass_sky", raw=True)
    # the pane glows like the sky but lets light through: shadow rays see it as clear glass
    pane = bpy.data.materials.get("glass_pane")
    if pane is None:
        pane = bpy.data.materials.new("glass_pane")
        pane.use_nodes = True
        nt = pane.node_tree
        for nd in list(nt.nodes):
            nt.nodes.remove(nd)
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        em = nt.nodes.new("ShaderNodeEmission")
        em.inputs["Color"].default_value = lin(T["glass"])
        em.inputs["Strength"].default_value = 0.9 if TIME != "morning" else 1.6
        tr = nt.nodes.new("ShaderNodeBsdfTransparent")
        lp = nt.nodes.new("ShaderNodeLightPath")
        mx = nt.nodes.new("ShaderNodeMixShader")
        nt.links.new(lp.outputs["Is Shadow Ray"], mx.inputs[0])
        nt.links.new(em.outputs[0], mx.inputs[1])
        nt.links.new(tr.outputs[0], mx.inputs[2])
        nt.links.new(mx.outputs[0], out.inputs["Surface"])
    box("win_pane", 0.03, w, h, x, z, sill, m=pane)
    cyl("win_arch", w / 2, 0.028, x, z, sill + h - 0.014, m=glass, seg=28, rot=(0, math.pi / 2, 0))
    for dz in (-w / 2, -w / 6, w / 6, w / 2):
        hh = h + (math.sqrt(max(0.0, (w / 2) ** 2 - dz ** 2)) if abs(dz) < w / 2 else 0)
        box("win_bar", 0.05, 0.06, hh, x + 0.02, z + dz, sill, color=C["steel"])
    for yy in (0, h * 0.5, h):
        box("win_bar", 0.05, w, 0.06, x + 0.02, z, sill + yy - 0.03, color=C["steel"])
    n = 12
    for k in range(n + 1):
        a = math.pi * k / n
        box("win_archbar", 0.05, 0.3, 0.06, x + 0.02, z + math.cos(a) * w / 2, sill + h + math.sin(a) * w / 2 - 0.03, color=C["steel"], rot=(math.pi / 2 - a, 0, 0))
        box("voussoir", 0.08, 0.3, 0.2, x - 0.02, z + math.cos(a) * (w / 2 + 0.16), sill + h + math.sin(a) * (w / 2 + 0.16) - 0.1, color=C["brick3"], rot=(math.pi / 2 - a, 0, 0))
    box("win_sill", 0.3, w + 0.3, 0.1, x + 0.05, z, sill - 0.1, color=C["mortar"], bevel=0.02)


def sconce(x, z, y=2.35):
    box("sconce_arm", 0.3, 0.03, 0.03, x + 0.15, z, y + 0.25, color=C["steel"])
    cyl("sconce_shade", 0.04, 0.16, x + 0.32, z, y + 0.06, color=C["steel"], r2=0.17, seg=12)
    ball("sconce_bulb", 0.06, x + 0.32, z, y + 0.03, C["bulb"], sub=1, emit=7)
    light(x + 0.34, z, y - 0.1, 30)


def neon(points, color, origin, plane="z", r=0.035):
    """Glowing tube through 2D points on a wall. plane 'z': wall at z = const; 'x': wall at x = const."""
    cu = bpy.data.curves.new("neon", "CURVE")
    cu.dimensions = "3D"
    cu.bevel_depth = r
    cu.bevel_resolution = 3
    sp = cu.splines.new("NURBS")
    sp.points.add(len(points) - 1)
    for p, (u, v) in zip(sp.points, points):
        ox, oz, oy = origin
        loc = P(ox + u, oz, oy + v) if plane == "z" else P(ox, oz - u, oy + v)
        p.co = (*loc, 1.0)
    sp.use_endpoint_u = True
    sp.order_u = 3
    o = bpy.data.objects.new("neon", cu)
    _SC["scene"].collection.objects.link(o)
    o.data.materials.append(mat(color, 0.4, emit=16))
    return o


def glass_wall(x0, z0, x1, z1, h=2.7, low=False):
    """Black steel frame with glass panes; registers a thin obstacle."""
    along_x = abs(x1 - x0) > abs(z1 - z0)
    L = math.hypot(x1 - x0, z1 - z0)
    cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
    g = box("glass", L if along_x else 0.02, 0.02 if along_x else L, h, cx, cz, 0.0, m=glass_m())
    g["glass"] = True
    for yy in ((0.0, h - 0.07) if low else (0.0, h * 0.5, h - 0.07)):
        box("frame", L if along_x else 0.07, 0.07 if along_x else L, 0.07, cx, cz, yy, color=C["steel"])
    n = max(1, round(L / 1.15))
    for i in range(n + 1):
        t = -L / 2 + i * L / n
        box("post", 0.07, 0.07, h, cx + (t if along_x else 0), cz + (0 if along_x else t), 0.0, color=C["steel"])
    block(min(x0, x1) - 0.05, min(z0, z1) - 0.05, max(x0, x1) + 0.05, max(z0, z1) + 0.05)


def pendant(x, z, y=2.15, watts=45):
    cyl("pend_cord", 0.008, 3.4 - y, x, z, y + 0.2, color=C["steel"], seg=5)
    cyl("pend_shade", 0.05, 0.2, x, z, y, color=C["steel"], r2=0.24, seg=14)
    ball("pend_bulb", 0.07, x, z, y + 0.02, C["bulb"], sub=1, emit=7)
    light(x, z, y - 0.15, watts)


def floor_lamp(x, z, watts=60):
    cyl("fl_base", 0.16, 0.03, x, z, 0, color=C["steel"], seg=12, solid=True)
    cyl("fl_pole", 0.015, 1.55, x, z, 0.03, color=C["steel"], seg=6)
    ball("fl_shade", 0.19, x, z, 1.7, C["bulb"], sub=2, emit=5)
    light(x, z, 1.95, watts)


def globe_lamp(x, z, y, watts=18):
    ball("globe", 0.13, x, z, y, C["bulb"], sub=2, emit=5)
    light(x, z, y + 0.3, watts)


def planter(x, z, L, along_x, flowers_on=True, y=0.0):
    w, d = (L, 0.55) if along_x else (0.55, L)
    box("planter", w, d, 0.42, x, z, y, color=C["wood_dark"], bevel=0.02, solid=True)
    t = -L / 2 + 0.25
    k = 0
    while t < L / 2 - 0.1:
        px, pz = (x + t, z) if along_x else (x, z + t)
        ball("bush", 0.26 + rnd.random() * 0.08, px, pz, y + 0.52, [C["leaf1"], C["leaf2"], C["leaf3"]][k % 3], sub=1, scale=(1, 1, 0.85))
        if flowers_on and k % 2 == 0:
            flowers(px, pz, y + 0.78, n=4, spread=0.2, colors=[("pink", "white"), ("lilac", "pink"), ("yellow", "white")][k % 3])
        t += 0.42
        k += 1


def tree(x, z, s=1.0, blossom=False):
    cyl("tree_pot", 0.3 * s, 0.4 * s, x, z, 0, color=C["pot"], r2=0.36 * s, seg=12, solid=True)
    cyl("tree_trunk", 0.07 * s, 1.0 * s, x, z, 0.35 * s, color=C["wood_dark"], seg=7, r2=0.05 * s)
    for k in range(4):
        a = k * 1.6 + 0.4
        cyl("tree_branch", 0.035 * s, 0.7 * s, x + math.cos(a) * 0.22 * s, z + math.sin(a) * 0.22 * s, 1.25 * s, color=C["wood_dark"], seg=5,
            rot=(math.sin(a) * 0.6, math.cos(a) * 0.6, 0))
    cols = [C["pink"], "#f7bcd0", "#e98fb0", "#fbd3e0"] if blossom else [C["leaf1"], C["leaf2"], C["leaf3"], "#8fc46a"]
    n = 46 if blossom else 30
    for i in range(n):
        # points in a squashed ellipsoid, denser at the rim so it reads as a canopy of small clusters
        a = rnd.random() * 6.28
        e = math.acos(rnd.uniform(-0.5, 1.0))
        rr = (0.55 + rnd.random() * 0.45) * 0.85 * s
        ball("crown", (0.13 + rnd.random() * 0.12) * s, x + math.cos(a) * math.sin(e) * rr, z + math.sin(a) * math.sin(e) * rr,
             (1.95 + math.cos(e) * rr * 0.62 / s) * s, cols[i % len(cols)], sub=1)


def ivy(x, z, y0, y1, along_x, n=14, spread=0.5):
    """Leaf clusters hugging a wall between heights y0..y1, with a few strands trailing below."""
    for _ in range(n * 3):
        t = rnd.random() ** 1.6
        px = x + ((rnd.random() - 0.5) * spread * 2 if along_x else (rnd.random() - 0.5) * 0.08)
        pz = z + ((rnd.random() - 0.5) * 0.08 if along_x else (rnd.random() - 0.5) * spread * 2)
        ball("ivy", 0.06 + rnd.random() * 0.07, px, pz, y1 - (y1 - y0) * t, [C["leaf1"], C["leaf2"], C["leaf3"], "#8fc46a"][rnd.randrange(4)],
             sub=1, scale=((0.5, 1, 1) if not along_x else (1, 0.5, 1)))
    for _ in range(max(2, n // 4)):
        px = x + ((rnd.random() - 0.5) * spread * 2 if along_x else 0)
        pz = z + (0 if along_x else (rnd.random() - 0.5) * spread * 2)
        L = 0.4 + rnd.random() * 0.9
        k = 0
        while k * 0.11 < L:
            ball("ivy_strand", 0.05, px + math.sin(k * 0.9) * 0.03, pz + math.cos(k * 0.9) * 0.03, y0 - k * 0.11, [C["leaf1"], C["leaf3"]][k % 2], sub=1)
            k += 1


def multi_box(name, items, m):
    """Many boxes as one object: items = (w, d, h, x, z, y)."""
    bm = bmesh.new()
    for (w, d, h, x, z, y) in items:
        r = bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.scale(bm, vec=(w, d, h), verts=r["verts"])
        bmesh.ops.translate(bm, vec=P(x, z, y + h / 2), verts=r["verts"])
    o = _obj(name, bm)
    o.data.materials.append(m)
    return o


_furn = {}


PACKS = {"furniture": "furniture", "city": "packs/KayKit-City-Builder-Bits-1.0",
         "food": "packs/KayKit-Restaurant-Bits-1.0", "autumn": "packs/KayKit-Halloween-Bits-1.0"}
_glow = {}


def _glow_mat(m, g):
    """A copy of a pack material whose own colours also glow (lantern glass, candle flames)."""
    key = (m.name, g)
    if key not in _glow:
        mm = m.copy()
        bs = next((n for n in mm.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bs:
            links = bs.inputs["Base Color"].links
            if links:
                mm.node_tree.links.new(links[0].from_socket, bs.inputs["Emission Color"])
            else:
                bs.inputs["Emission Color"].default_value = bs.inputs["Base Color"].default_value
            # only the warm, saturated texels glow (lantern glass, flames), not the wood or iron around them
            if links:
                nt = mm.node_tree
                sep = nt.nodes.new("ShaderNodeSeparateColor")
                nt.links.new(links[0].from_socket, sep.inputs[0])
                sub = nt.nodes.new("ShaderNodeMath")
                sub.operation = "SUBTRACT"
                nt.links.new(sep.outputs[0], sub.inputs[0])
                nt.links.new(sep.outputs[2], sub.inputs[1])
                mr = nt.nodes.new("ShaderNodeMapRange")
                mr.inputs["From Min"].default_value = 0.38
                mr.inputs["From Max"].default_value = 0.62
                mr.inputs["To Max"].default_value = g
                nt.links.new(sub.outputs[0], mr.inputs["Value"])
                nt.links.new(mr.outputs[0], bs.inputs["Emission Strength"])
            else:
                bs.inputs["Emission Strength"].default_value = g
        _glow[key] = mm
    return _glow[key]


def kaykit(name, x, z, ry=0.0, s=1.0, y=0.0, solid=True, pack="furniture", glow=0.0):
    """Place a CC0 KayKit model. ry=0 faces +z (towards the camera's left), pi/2 faces +x."""
    src = _furn.get((pack, name))
    if src is None:
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=os.path.join(ASSETS, *PACKS[pack].split("/"), f"{name}.gltf"))
        new = [o for o in bpy.data.objects if o not in before]
        bpy.context.view_layer.update()
        src = [(o.data, o.matrix_world.copy()) for o in new if o.type == "MESH"]
        for o in new:
            bpy.data.objects.remove(o, do_unlink=True)
        _furn[(pack, name)] = src
    base = Matrix.LocRotScale(Vector(P(x, z, y)), Euler((0, 0, ry)), Vector((s, s, s)))
    pts = []
    for data, mw in src:
        if glow:
            data = data.copy()
            for i, m in enumerate(data.materials):
                if m:
                    data.materials[i] = _glow_mat(m, glow * T["emit"])
        c = bpy.data.objects.new(name, data)
        _SC["scene"].collection.objects.link(c)
        c.matrix_world = base @ mw
        pts += [c.matrix_world @ Vector(v) for v in c.bound_box]
    if solid and pts:
        # pts are world positions, which already hold the offsets that block() adds: take them back out
        ox, oz = _XOFF[0], _OFF[0]
        block(min(q.x for q in pts) - ox, min(-q.y for q in pts) - oz, max(q.x for q in pts) - ox, max(-q.y for q in pts) - oz)
    return pts


# ── props (Tripo batch 2026-12): a GLB when it exists, a stand-in until then ──
PLACED = {}


def _prop_path(name):
    return os.path.join(ASSETS, "props", f"{name}.glb")


def has_prop(name):
    return os.path.exists(_prop_path(name))


def _local(x, z, face):
    """Offsets in the prop's own frame (dx to its right, df towards its front) -> floor position."""
    def at(dx, df):
        return x + dx * math.cos(face) + df * math.sin(face), z - dx * math.sin(face) + df * math.cos(face)
    return at


def _stand_in(name, x, z, face, y, size):
    at = _local(x, z, face)
    rot = (0, 0, face)
    w, d, h = size
    if name == "espresso_machine":
        box("esp_body", 0.36, 0.3, 0.38, *at(0, -0.04), y, color="#c9ccd2", bevel=0.03, rot=rot)
        box("esp_top", 0.38, 0.32, 0.03, *at(0, -0.04), y + 0.38, color=C["steel"], rot=rot)
        box("esp_head", 0.12, 0.1, 0.06, *at(0, 0.13), y + 0.2, color=C["steel"], rot=rot)
        cyl("esp_cup", 0.035, 0.06, *at(0, 0.15), y, color=C["white"], seg=10)
    elif name == "water_cooler":
        box("cooler", 0.34, 0.34, 0.95, x, z, 0.0, color=C["white"], bevel=0.04, rot=rot)
        cyl("cooler_bottle", 0.14, 0.36, x, z, 0.95, color="#a9d6f2", seg=12)
    elif name == "monstera_pot":
        plant(x, z, 1.2, 0, kind=1, solid=False)
    elif name == "printer":
        box("printer", 0.5, 0.4, 0.24, x, z, y, color="#e9e4dc", bevel=0.03, rot=rot)
        box("printer_slot", 0.34, 0.1, 0.03, *at(0, 0.18), y + 0.12, color="#3a3a40", rot=rot)
        box("printer_paper", 0.26, 0.2, 0.02, *at(0, 0.05), y + 0.24, color=C["white"], rot=rot)
    elif name == "whiteboard_stand":
        for sgn in (-1, 1):
            box("wbs_leg", 0.05, 0.05, 1.75, *at(sgn * 0.6, 0), 0.0, color=C["steel"], rot=rot)
            box("wbs_foot", 0.06, 0.45, 0.05, *at(sgn * 0.6, 0), 0.0, color=C["steel"], rot=rot)
        box("wbs_board", 1.2, 0.04, 0.8, *at(0, 0.03), 0.8, color=C["white"], bevel=0.01, rot=rot)
        for k in range(4):
            box("wbs_note", 0.13, 0.01, 0.13, *at(-0.4 + k * 0.26, 0.06), 1.2 + (k % 2) * 0.15, color=[C["yellow"], C["pink"], "#a8e0c0", "#cfe0e8"][k], rot=rot)
    elif name == "bean_bag":
        ball("bean_bag", 0.42, x, z, 0.26, "#e0a96d", sub=2, scale=(1.05, 1.05, 0.62))
        ball("bean_bag_top", 0.26, *at(0, -0.12), 0.5, "#e8b47c", sub=2, scale=(1, 1, 0.6))
    elif name == "coat_rack":
        cyl("rack_pole", 0.025, 1.7, x, z, 0.0, color=C["wood_dark"], seg=6)
        cyl("rack_base", 0.2, 0.03, x, z, 0.0, color=C["wood_dark"], seg=10)
        ball("rack_hat", 0.14, x, z, 1.72, "#c96a4a", sub=1, scale=(1, 1, 0.5))
        box("rack_scarf", 0.06, 0.16, 0.6, *at(0.11, 0), 0.95, color=C["neon_teal"], bevel=0.02, rot=rot)
    elif name == "mail_tray":
        box("tray", 0.32, 0.24, 0.05, x, z, y, color=C["wood_dark"], rot=rot)
        box("tray_paper", 0.28, 0.2, 0.03, x, z, y + 0.05, color=C["white"], rot=rot)
        box("tray_letter", 0.22, 0.14, 0.01, x, z, y + 0.085, color=C["yellow"], rot=(0, 0, face + 0.2))
    elif name == "easel":
        for sgn in (-1, 1):
            box("easel_leg", 0.04, 0.04, 1.6, *at(sgn * 0.28, 0.05), 0.0, color=C["wood_light"], rot=(-0.12, 0, face))
        box("easel_back", 0.04, 0.04, 1.45, *at(0, -0.3), 0.0, color=C["wood_light"], rot=(0.25, 0, face))
        box("easel_ledge", 0.7, 0.08, 0.03, *at(0, 0.1), 0.62, color=C["wood_light"], rot=rot)
        box("easel_canvas", 0.62, 0.03, 0.72, *at(0, 0.08), 0.65, color=C["cream"], rot=(-0.12, 0, face))
        for k, c in enumerate((C["pink"], C["lilac"], C["leaf2"], C["yellow"])):
            ball("easel_paint", 0.07 + 0.02 * (k % 2), *at(-0.15 + k * 0.1, 0.1 + 0.01), 0.85 + (k % 3) * 0.14, c, sub=1, scale=(1, 0.2, 1))
    elif name == "server_cabinet":
        box("srv_body", 0.55, 0.55, 1.1, x, z, 0.0, color="#3a3d46", bevel=0.02, rot=rot)
        for k in range(5):
            box("srv_unit", 0.47, 0.02, 0.14, *at(0, 0.28), 0.12 + k * 0.19, color="#2a2c33", rot=rot)
            ball("srv_led", 0.015, *at(0.17, 0.29), 0.19 + k * 0.19, ["#59e3d0", "#6fe36a", "#ffc97a"][k % 3], sub=1, emit=6)
    elif name == "corkboard":
        box("cork_frame", w, 0.04, h, x, z, y, color=C["wood_dark"], rot=rot)
        box("cork", w - 0.08, 0.03, h - 0.08, *at(0, 0.01), y + 0.04, color="#c99a64", rot=rot)
        for k in range(6):
            box("cork_note", 0.16, 0.01, 0.16, *at(-0.4 + (k % 3) * 0.4, 0.03), y + 0.2 + (k // 3) * 0.35, color=[C["yellow"], C["pink"], "#a8e0c0", "#cfe0e8", C["white"], C["lilac"]][k], rot=(0, 0, face + 0.08 * (k - 2)))
    elif name == "desk_monitor":
        pass


def prop(name, **at):
    """Put prop `name` in its PROPS slot (or `at`: x, z, face, y). Floor props block walking by their footprint."""
    slot = {**PROPS[name], **at}
    x, z, face, y, size = slot["x"], slot["z"], slot["face"], slot["y"], slot["size"]
    path = _prop_path(name)
    glb = os.path.exists(path)
    if glb:
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=path)
        new = [o for o in bpy.data.objects if o not in before]
        bpy.context.view_layer.update()
        meshes = [o for o in new if o.type == "MESH"]
        # Tripo meshes are ~20-25k tris; the web scene bakes light per vertex, so a few thousand is plenty at this size
        budget = slot.get("tris", 5000)
        for o in meshes:
            n = sum(len(f.vertices) - 2 for f in o.data.polygons)
            if n > budget:
                mod = o.modifiers.new("dec", "DECIMATE")
                mod.ratio = budget / n
                with bpy.context.temp_override(object=o, active_object=o, selected_objects=[o]):
                    bpy.ops.object.modifier_apply(modifier=mod.name)
        pts = [o.matrix_world @ Vector(v) for o in meshes for v in o.bound_box]
        lo = Vector((min(q.x for q in pts), min(q.y for q in pts), min(q.z for q in pts)))
        hi = Vector((max(q.x for q in pts), max(q.y for q in pts), max(q.z for q in pts)))
        ext = [max(hi[i] - lo[i], 1e-6) for i in range(3)]
        # fit (Tripo models come at an arbitrary scale): to a target height `h` if given, else inside the slot box;
        # `flat` props (wall boards) keep width/height and get squashed to the slot depth. Standing on y, front to `face`.
        if "h" in slot:
            k = slot["h"] / ext[2]
        else:
            k = min(size[0] / ext[0], size[2] / ext[2], 1e9 if slot.get("flat") else size[1] / ext[1])
        ky = min(k, size[1] / ext[1]) if slot.get("flat") else k
        size = (ext[0] * k, ext[1] * ky, ext[2] * k)
        fit = (Matrix.Translation(Vector(P(x, z, y))) @ Matrix.Rotation(face, 4, "Z") @ Matrix.Diagonal((k, ky, k, 1.0))
               @ Matrix.Translation(Vector((-(lo.x + hi.x) / 2, -(lo.y + hi.y) / 2, -lo.z))))
        for o in new:
            if o.parent is None:
                o.matrix_world = fit @ o.matrix_world
            for c in list(o.users_collection):
                c.objects.unlink(o)
            _SC["scene"].collection.objects.link(o)
    else:
        _stand_in(name, x, z, face, y, size)
    if y < 0.05:
        c, s_ = abs(math.cos(face)), abs(math.sin(face))
        hw, hd = (size[0] * c + size[1] * s_) / 2, (size[0] * s_ + size[1] * c) / 2
        block(x - hw, z - hd, x + hw, z + hd)
    if name != "desk_monitor":
        PLACED[name] = {"x": x, "z": z, "face": round(face, 4), "y": y, "size": [round(v, 3) for v in size], "glb": glb, "where": slot["where"]}


# ── build ───────────────────────────────────────────────────────────────────
def build():
    old = bpy.data.scenes.get("KeroOffice")
    if old:
        for o in list(old.objects):
            bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.scenes.remove(old)
    sc = bpy.data.scenes.new("KeroOffice")
    _SC["scene"] = sc
    for win in bpy.context.window_manager.windows:
        win.scene = sc
    for blk in (bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras, bpy.data.curves):
        for b in list(blk):
            if b.users == 0:
                blk.remove(b)

    brick = tile_mat("brick", C["brick1"], C["brick2"], C["mortar"], 0.46, 0.15, mortar=0.018, wall=True)
    planks = tile_mat("planks", C["plank1"], C["plank2"], C["plank_seam"], 1.9, 0.19, mortar=0.006, offset=0.37)
    pavers = tile_mat("pavers", C["paver1"], C["paver2"], C["paver_seam"], 0.62, 0.42, mortar=0.02)

    # the building and its floors
    W, D = BX1 - BX0 + 0.5, BZ1 - BZ0 + 0.5
    cx, cz = (BX0 + BX1) / 2, (BZ0 + BZ1) / 2
    DEPTH = 1.5   # how deep the rooms behind the windows go
    box("core", W - DEPTH, D - DEPTH, 15, cx - DEPTH / 2, cz - DEPTH / 2, -15.2, color="#e9c39a")   # warm plaster seen through the glass
    box("cornice", W + 0.5, D + 0.5, 0.28, cx, cz, -0.3, color="#8a7f76", bevel=0.04)
    box("roof_slab", W, D, 0.06, cx, cz, -0.06, color=C["roof"])
    box("loft_floor_a", LOFT_X, MEET_Z0, 0.05, LOFT_X / 2, MEET_Z0 / 2, 0.0, m=planks)
    box("loft_floor_b", MEET_X1 + 0.15, BZ1 - MEET_Z0, 0.05, (MEET_X1 + 0.15) / 2, (MEET_Z0 + BZ1) / 2, 0.0, m=planks)
    box("terrace_a", BX1 - LOFT_X, MEET_Z0 - BZ0, 0.045, (LOFT_X + BX1) / 2, (BZ0 + MEET_Z0) / 2, 0.0, m=pavers)
    box("terrace_b", LOFT_X - NEON_X1, -BZ0, 0.045, (NEON_X1 + LOFT_X) / 2, BZ0 / 2, 0.0, m=pavers)

    WW, WH = 2.1, 2.5
    rows = (-3.3, -7.0, -10.7)
    fx, fz = BX1 + 0.25, BZ1 + 0.25          # outer planes of the two faces the camera sees
    z_cols = [BZ0 + 1.9 + k * 3.3 for k in range(round((BZ1 - BZ0 - 0.2) / 3.3))]
    x_cols = [BX0 + 1.75 + k * 2.95 for k in range(int((BX1 - BX0 - 0.6) / 2.95))]
    TOP, BOT = -0.3, -15.2
    skin = []
    def face_skin(cols, lo, hi, on_x):
        # piers between the windows, spandrels above / below them
        edges = [lo] + [e for c in cols for e in (c - WW / 2, c + WW / 2)] + [hi]
        for i in range(0, len(edges), 2):
            a_, b_ = edges[i], edges[i + 1]
            if on_x:
                skin.append((0.3, b_ - a_, TOP - BOT, fx - 0.15, (a_ + b_) / 2, BOT))
            else:
                skin.append((b_ - a_, 0.3, TOP - BOT, (a_ + b_) / 2, fz - 0.15, BOT))
        ys = [BOT] + [e for r in reversed(rows) for e in (r, r + WH)] + [TOP]
        for c in cols:
            for i in range(0, len(ys), 2):
                y0, y1 = ys[i], ys[i + 1]
                if on_x:
                    skin.append((0.3, WW, y1 - y0, fx - 0.15, c, y0))
                else:
                    skin.append((WW, 0.3, y1 - y0, c, fz - 0.15, y0))
    face_skin(z_cols, BZ0 - 0.25, BZ1 + 0.25, True)
    face_skin(x_cols, BX0 - 0.25, BX1 + 0.25, False)
    multi_box("facade", skin, brick)
    # the faces the camera never sees stay solid
    box("back_fill_x", 0.3, D, 15, BX0 - 0.1, cz, -15.2, m=brick)
    box("back_fill_z", W, 0.3, 15, cx, BZ0 - 0.1, -15.2, m=brick)

    gm = glass_m()
    room_cols = ["#e9c39a", "#e6b890", "#efd0a8", "#d9b6a0"]
    def room(c, row_y, on_x, idx):
        """One room behind a window: floor, side walls, a few things, a warm light."""
        if on_x:
            cxr, czr = fx - 0.3 - DEPTH / 2 + 0.15, c
            box("room_floor", DEPTH, WW + 0.6, 0.12, cxr, czr, row_y - 0.12, color="#a8744a")
            for sgn in (-1, 1):
                box("room_wall", DEPTH, 0.1, WH + 0.6, cxr, czr + sgn * (WW / 2 + 0.25), row_y, color=room_cols[idx % 4])
            g = box("glass", 0.03, WW, WH, fx - 0.12, c, row_y, m=gm)
        else:
            cxr, czr = c, fz - 0.3 - DEPTH / 2 + 0.15
            box("room_floor", WW + 0.6, DEPTH, 0.12, cxr, czr, row_y - 0.12, color="#a8744a")
            for sgn in (-1, 1):
                box("room_wall", 0.1, DEPTH, WH + 0.6, cxr + sgn * (WW / 2 + 0.25), czr, row_y, color=room_cols[idx % 4])
            g = box("glass", WW, 0.03, WH, c, fz - 0.12, row_y, m=gm)
        g["glass"] = True
        # steel grid in front of the glass
        bars = []
        for t in (-WW / 2, 0.0, WW / 2):
            bars.append((0.05, 0.05, WH, fx - 0.08, c + t, row_y) if on_x else (0.05, 0.05, WH, c + t, fz - 0.08, row_y))
        for dy in (0, WH * 0.62, WH):
            bars.append((0.05, WW + 0.05, 0.05, fx - 0.08, c, row_y + dy - 0.025) if on_x else (WW + 0.05, 0.05, 0.05, c, fz - 0.08, row_y + dy - 0.025))
        multi_box("fbars", bars, mat(C["steel"]))
        box("fsill", 0.42 if on_x else WW + 0.2, WW + 0.2 if on_x else 0.42, 0.1, (fx - 0.02) if on_x else c, c if on_x else (fz - 0.02), row_y - 0.1, color="#b89a86")
        # furnishing: along = position along the window, back = distance in from the glass
        def put(along, back):
            return (fx - 0.3 - back, c + along) if on_x else (c + along, fz - 0.3 - back)
        kind = idx % 5
        if kind == 0:      # reading corner: armchair, floor lamp, plant
            x_, z_ = put(-0.45, 0.75)
            box("r_chair", 0.6, 0.6, 0.42, x_, z_, row_y, color="#c0705a", bevel=0.1)
            box("r_chairback", 0.6 if not on_x else 0.2, 0.2 if not on_x else 0.6, 0.5, *(put(-0.45, 1.05)), row_y + 0.35, color="#c0705a", bevel=0.08)
            x_, z_ = put(0.6, 0.9)
            cyl("r_pole", 0.02, 1.4, x_, z_, row_y, color=C["steel"], seg=5)
            ball("r_shade", 0.18, x_, z_, row_y + 1.5, C["bulb"], emit=5)
            plant(*put(0.1, 0.35), 0.7, row_y, kind=0, solid=False)
        elif kind == 1:    # desk with a monitor
            x_, z_ = put(0.0, 0.7)
            box("r_desk", 1.3 if not on_x else 0.6, 0.6 if not on_x else 1.3, 0.06, x_, z_, row_y + 0.72, color=C["wood"])
            box("r_desklegs", 1.2 if not on_x else 0.5, 0.5 if not on_x else 1.2, 0.72, x_, z_, row_y, color=C["wood_dark"])
            box("r_mon", 0.6 if not on_x else 0.04, 0.04 if not on_x else 0.6, 0.36, *put(0.1, 0.9), row_y + 0.88, color=C["screen"], emit=2.0)
            ball("r_lamp", 0.1, *put(-0.45, 0.75), row_y + 0.92, C["bulb"], emit=5)
        elif kind == 2:    # bookshelf wall + big plant
            x_, z_ = put(0.0, 1.2)
            box("r_shelf", 1.7 if not on_x else 0.3, 0.3 if not on_x else 1.7, 1.9, x_, z_, row_y, color=C["wood_dark"])
            for j in range(3):
                for k in range(7):
                    bx_, bz_ = put(-0.7 + k * 0.22, 1.03)
                    box("r_book", 0.12, 0.12, 0.34, bx_, bz_, row_y + 0.25 + j * 0.56, color=["#e9dfcf", "#c96a4a", "#5d7fa8", "#d9b45a", "#6e8f5a"][(k + j) % 5])
            plant(*put(0.65, 0.4), 0.9, row_y, kind=1, solid=False)
        elif kind == 3:    # sofa under a picture
            x_, z_ = put(0.0, 0.85)
            box("r_sofa", 1.5 if not on_x else 0.7, 0.7 if not on_x else 1.5, 0.42, x_, z_, row_y, color="#6e7d58", bevel=0.1)
            box("r_sofaback", 1.5 if not on_x else 0.22, 0.22 if not on_x else 1.5, 0.45, *put(0.0, 1.2), row_y + 0.35, color="#6e7d58", bevel=0.08)
            box("r_pic", 0.8 if not on_x else 0.04, 0.04 if not on_x else 0.8, 0.55, *put(0.0, 1.42), row_y + 1.3, color=C["pink"])
            ball("r_lamp", 0.12, *put(0.85, 0.8), row_y + 0.85, C["bulb"], emit=5)
        else:              # kitchen counter with hanging lamps and jars
            x_, z_ = put(0.0, 1.05)
            box("r_counter", 1.8 if not on_x else 0.55, 0.55 if not on_x else 1.8, 0.9, x_, z_, row_y, color=C["cream"], bevel=0.02)
            for k in range(4):
                cyl("r_jar", 0.07, 0.2, *put(-0.6 + k * 0.4, 1.05), row_y + 0.9, color=[C["white"], C["leaf2"], C["warm"], C["pink"]][k], seg=8)
            for k in (-0.4, 0.4):
                ball("r_pend", 0.1, *put(k, 0.7), row_y + 1.85, C["bulb"], emit=6)
        # its own dice: drawing from `rnd` only at night would shift every random choice after it, and the three
        # times of day must build the exact same mesh (the web swaps colours, not geometry)
        on = TIME != "night" or random.Random(idx * 31 + int(row_y * 10)).random() < 0.8
        if on:
            lx, lz = put(0.0, 0.7)
            light(lx, lz, row_y + 2.05, 420 * T["room"] / max(T["lamp"], 0.01), radius=0.5)
        if idx % 3 == 1 and row_y > -8:      # flower box on the sill
            bxx, bzz = (fx + 0.16, c) if on_x else (c, fz + 0.16)
            box("fbox", 0.3 if on_x else 1.7, 1.7 if on_x else 0.3, 0.25, bxx, bzz, row_y - 0.32, color=C["wood_dark"])
            for j in range(6):
                off = -0.7 + j * 0.28
                ball("fflower", 0.15, bxx + (0 if on_x else off), bzz + (off if on_x else 0), row_y - 0.02, [C["yellow"], C["leaf2"], C["pink"], C["leaf1"]][j % 4], sub=1)
    n_room = 0
    for row_y in rows:
        for c in z_cols:
            room(c, row_y, True, n_room)
            n_room += 1
        for c in x_cols:
            room(c, row_y, False, n_room + 2)
            n_room += 1
    ivy(BX1 + 0.3, 5.75, -5.5, -0.15, False, n=46, spread=0.45)
    ivy(BX1 + 0.3, -3.55, -3.0, -0.15, False, n=24, spread=0.4)
    ivy(BX1 + 0.3, 12.35, -3.8, -0.15, False, n=30, spread=0.45)
    ivy(0.3, BZ1 + 0.3, -4.5, -0.15, True, n=40, spread=0.45)
    ivy(7.6, BZ1 + 0.3, -2.5, -0.15, True, n=22, spread=0.4)
    ivy(13.4, BZ1 + 0.3, -3.2, -0.15, True, n=26, spread=0.4)

    # ── loft walls ──
    # the window wall has real openings (the straight part of each arched window), so the sun can come through
    WIN_Z, WIN_W, SILL, WIN_TOP = (2.2, 6.0, 9.8, 13.6), 2.1, 0.75, 2.45   # one window per desk row + the boss corner
    box("wall_x0", 0.4, BZ1, SILL, 0.0, BZ1 / 2, 0.0, m=brick)
    box("wall_x0", 0.4, BZ1, WALL_H - WIN_TOP, 0.0, BZ1 / 2, WIN_TOP, m=brick)
    edges = [0.0] + [e for zc in WIN_Z for e in (zc - WIN_W / 2, zc + WIN_W / 2)] + [BZ1]
    for k in range(0, len(edges), 2):
        box("wall_x0", 0.4, edges[k + 1] - edges[k], WIN_TOP - SILL, 0.0, (edges[k] + edges[k + 1]) / 2, SILL, m=brick)
    box("wall_z0", NEON_X1, 0.4, WALL_H, NEON_X1 / 2, 0.0, 0.0, m=brick)
    box("cap_x0", 0.5, BZ1, 0.1, 0.0, BZ1 / 2, WALL_H, color="#6f625b")
    box("cap_z0", NEON_X1 + 0.05, 0.5, 0.1, NEON_X1 / 2, 0.0, WALL_H, color="#6f625b")
    block(-0.3, 0, 0.2, BZ1)
    block(0, -0.3, NEON_X1, 0.2)
    for zz in WIN_Z:
        arch_window_x0(zz)
    for zz in (0.75, 4.1, 7.9, 11.7, 15.25):
        sconce(0.2, zz)
    # neon: a cloud on the window wall, waves on the back wall
    cloud = []
    for k in range(25):
        a = 2 * math.pi * k / 24
        bump = 0.14 * max(0.0, math.sin(a * 3 + 0.4)) if math.sin(a) > -0.2 else 0
        cloud.append((math.cos(a) * (0.52 + bump), math.sin(a) * 0.24 + bump * 0.9))
    neon(cloud, C["neon_pink"], (0.24, 16.3, 2.25), plane="x")      # over the lounge sofa
    light(0.6, 16.3, 2.25, 22, color=(1.0, 0.45, 0.7))
    for dy in (0.0, -0.26):
        neon([(k * 0.11 - 0.6, math.sin(k * 1.05) * 0.09 + dy) for k in range(12)], C["neon_teal"], (4.1, 0.24, 2.55), plane="z")
    light(4.1, 0.6, 2.4, 20, color=(0.4, 0.95, 0.85))
    ivy(0.28, 16.6, 1.0, 3.35, False, n=34, spread=0.9)
    ivy(0.28, 4.1, 2.7, 3.35, False, n=10, spread=0.5)
    ivy(0.28, 11.7, 2.6, 3.35, False, n=12, spread=0.6)
    ivy(3.3, 0.28, 2.2, 3.4, True, n=20, spread=0.7)
    ivy(0.9, 0.28, 2.5, 3.4, True, n=10, spread=0.5)
    ivy(MEET_X0 + 1.8, MEET_Z0 - 0.2, 1.9, 2.95, True, n=14, spread=1.6)
    ivy(NEON_X1 - 0.15, -2.4, 0.3, 1.05, False, n=18, spread=2.2)

    # back wall: credenza, shelves, lamp, plants
    box("credenza", 2.5, 0.5, 0.72, 2.95, 0.48, 0.0, color=C["wood_dark"], bevel=0.02, solid=True)
    for k in range(5):
        box("cred_door", 0.44, 0.02, 0.5, 1.95 + k * 0.5, 0.74, 0.12, color=C["wood"])
    for k in range(9):
        box("cred_book", 0.07, 0.2, 0.2 + (k % 3) * 0.04, 2.0 + k * 0.09, 0.45, 0.72, color=["#e9dfcf", "#c96a4a", "#5d7fa8", "#d9b45a"][k % 4])
    plant(3.7, 0.45, 0.6, 0.72, kind=2)
    plant(4.25, 0.45, 0.7, 0.72, kind=2)
    for yy in (1.5, 2.0):
        box("shelf", 1.3, 0.3, 0.04, 2.0, 0.36, yy, color=C["wood"])
        for k in range(7):
            box("shelf_book", 0.07, 0.2, 0.2 + (k % 2) * 0.05, 1.5 + k * 0.1, 0.36, yy + 0.04, color=["#e9dfcf", "#6e8f5a", "#c96a4a", "#d9b45a"][k % 4])
        plant(2.5, 0.36, 0.8, yy + 0.04, kind=2)
    kaykit("cabinet_medium_decorated", 1.15, 0.5, s=0.45)
    kaykit("pictureframe_large_A", 3.05, 0.24, s=0.5, y=1.55, solid=False)
    kaykit("pictureframe_medium", 3.62, 0.24, s=0.5, y=1.62, solid=False)
    plant(0.62, 0.62, 1.25, 0, kind=1)
    floor_lamp(1.62, 0.62, 70)
    # the copy corner (2026-12): printer on a low cabinet under the corkboard
    pr = PROPS["printer"]
    box("printer_cab", 0.8, 0.5, pr["y"], pr["x"], 0.45, 0.0, color=C["wood"], bevel=0.02, solid=True)
    for k in range(2):
        box("printer_cab_door", 0.37, 0.02, 0.42, pr["x"] - 0.2 + k * 0.4, 0.71, 0.1, color=C["wood_dark"])
    prop("printer")
    prop("corkboard")
    plant(5.3, 0.5, 0.9, 0, kind=0)
    plant(8.55, 0.55, 1.0, 0, kind=1)
    ivy(6.4, 0.28, 2.3, 3.4, True, n=14, spread=0.6)

    # glass doors to the terrace (back) and the glass partition (right)
    glass_wall(NEON_X1, 0.0, NEON_X1 + 0.85, 0.0)
    glass_wall(NEON_X1 + 1.85, 0.0, LOFT_X, 0.0)
    glass_wall(LOFT_X, 0.0, LOFT_X, 2.5)
    glass_wall(LOFT_X, 3.7, LOFT_X, MEET_Z0)

    # ── desks ──
    for i, (x, z) in enumerate(DESKS):
        desk(i, x, z, i in TEAM_DESKS)
    for z in DESK_ROWS:
        for x in ((DESK_COLS[0] + DESK_COLS[1]) / 2, (DESK_COLS[1] + DESK_COLS[2]) / 2):
            pendant(x, z, 2.5, 55)
    prop("mail_tray")
    prop("easel")
    prop("server_cabinet")
    prop("monstera_pot")
    plant(10.8, 4.7, 0.9, 0, kind=0)
    # the boss's corner: its desk on a rug, a bookshelf on the window wall behind, a tall plant
    bx, bz = DESKS[9]
    box("boss_rug", 2.7, 2.5, 0.02, bx - 0.25, bz, 0.05, color="#cfd6bd")
    plant(bx + 1.5, bz - 1.1, 1.1, 0, kind=1)
    pendant(bx + 0.9, bz, 2.5, 50)
    for yy in (0.0, 0.55, 1.1, 1.65):
        box("bs_shelf", 0.4, 1.5, 0.04, 0.45, 11.7, yy, color=C["wood_dark"])
        if yy < 1.6:
            for k in range(9):
                box("bs_book", 0.24, 0.1, 0.3 + (k % 3) * 0.06, 0.45, 11.1 + k * 0.15, yy + 0.04, color=["#e9dfcf", "#c96a4a", "#5d7fa8", "#d9b45a", "#6e8f5a"][k % 5])
    for dz in (-0.75, 0.75):
        box("bs_side", 0.4, 0.04, 1.7, 0.45, 11.7 + dz, 0.0, color=C["steel"])
    block(0.2, 10.9, 0.7, 12.5)
    ball("bs_lamp", 0.1, 0.45, 11.55, 1.82, C["bulb"], emit=5)
    light(0.6, 11.55, 2.0, 14)
    # wall whiteboard and coat rack between the windows
    box("whiteboard", 0.05, 1.5, 0.95, 0.26, 4.1, 1.25, color=C["white"], bevel=0.01)
    box("wb_frame", 0.04, 1.6, 1.05, 0.24, 4.1, 1.2, color=C["steel"])
    for k in range(6):
        box("wb_note", 0.01, 0.14, 0.14, 0.3, 3.6 + (k % 3) * 0.4, 1.45 + (k // 3) * 0.35, color=[C["yellow"], C["pink"], "#a8e0c0", "#cfe0e8"][k % 4])
    prop("coat_rack")

    # ── reading corner: front middle (built in its 029 coordinates, moved) ──
    _XOFF[0], _OFF[0] = 1.7, 5.4
    box("rug2", 2.6, 1.9, 0.02, 4.9, 8.6, 0.05, color="#d9c4a6")
    kaykit("armchair_pillows", 4.05, 8.6, ry=math.pi / 2, s=0.42)
    kaykit("armchair_pillows", 5.75, 8.6, ry=-math.pi / 2, s=0.42)
    kaykit("table_small", 4.9, 8.6, s=0.42)
    plant(4.9, 8.6, 0.6, 0.42, kind=2, solid=False)
    plant(3.35, 7.35, 1.1, 0, kind=1)
    plant(6.2, 7.3, 0.9, 0, kind=0)
    pendant(4.9, 8.6, 2.4, 50)

    # ── lounge: front left, by the windows (built in its 029 coordinates, moved forward) ──
    _XOFF[0], _OFF[0] = 0.0, 5.9
    box("rug", 2.3, 2.9, 0.02, 2.05, 9.95, 0.05, color=C["cream"])
    for i in range(5):
        for j in range(6):
            if (i + j) % 2 == 0:
                box("rug_tile", 0.36, 0.4, 0.004, 1.13 + i * 0.46, 8.75 + j * 0.48, 0.07, color="#e3c2a6")
    box("sofa_base", 0.95, 2.2, 0.42, 0.85, 9.9, 0.0, color=C["leather"], bevel=0.08, solid=True)
    box("sofa_back", 0.3, 2.2, 0.5, 0.52, 9.9, 0.4, color=C["leather"], bevel=0.1)
    for dz in (-1.05, 1.05):
        box("sofa_arm", 0.95, 0.26, 0.28, 0.85, 9.9 + dz, 0.4, color=C["leather"], bevel=0.1)
    for dz in (-0.55, 0.55):
        box("sofa_cushion", 0.6, 0.95, 0.14, 0.98, 9.9 + dz, 0.42, color="#a9673e", bevel=0.06)
    box("pillow", 0.14, 0.4, 0.4, 0.78, 9.25, 0.56, color=C["cream"], bevel=0.07, rot=(0, 0.25, 0))
    box("pillow", 0.14, 0.4, 0.4, 0.78, 10.5, 0.56, color=C["cream"], bevel=0.07, rot=(0, 0.25, 0.3))
    cyl("coffee_table", 0.42, 0.06, 2.5, 9.95, 0.36, color=C["wood"], seg=20, solid=True)
    for a in range(3):
        cyl("ct_leg", 0.03, 0.36, 2.5 + math.cos(a * 2.1) * 0.28, 9.95 + math.sin(a * 2.1) * 0.28, 0.0, color=C["wood_dark"], seg=6)
    ball("ct_lamp", 0.11, 2.4, 9.8, 0.55, C["bulb"], emit=5)
    light(2.4, 9.8, 0.85, 16)
    box("ct_books", 0.26, 0.2, 0.08, 2.65, 10.15, 0.42, color="#d8cdbd")
    ball("pouf", 0.36, 2.55, 10.98, 0.24, C["chair"], sub=2, scale=(1, 1, 0.62))
    block(2.2, 10.63, 2.9, 11.33)
    plant(0.6, 11.0, 1.2, 0, kind=1)
    floor_lamp(0.5, 8.5, 45)
    # crates and plants in the front corner by the meeting room
    _XOFF[0], _OFF[0] = 4.3, 6.0
    for k, (bx_, bz_, hh) in enumerate(((5.3, 11.0, 0.4), (5.75, 11.05, 0.32), (5.5, 11.0, 0.3))):
        box("crate", 0.42, 0.34, hh, bx_, bz_, 0.0 if k < 2 else 0.4, color=["#c9a27a", "#b58d66", "#d8b48c"][k], bevel=0.015)
    block(5.05, 10.8, 6.0, 11.25)
    _XOFF[0], _OFF[0] = 0.0, 0.0
    plant(11.55, 16.95, 0.9, 0, kind=0)
    plant(8.9, 16.95, 0.8, 0, kind=0)
    prop("bean_bag")

    # ── coffee bar (2026-12): a counter along the meeting room's glass wall, the water cooler by its door ──
    cx_, cz_ = 11.5, 11.95
    box("bar_counter", 0.55, 2.0, 0.9, cx_, cz_, 0.0, color=C["cream"], bevel=0.02, solid=True)
    box("bar_top", 0.65, 2.1, 0.05, cx_, cz_, 0.9, color=C["wood"], bevel=0.01)
    for k in range(4):
        box("bar_panel", 0.02, 0.42, 0.6, cx_ - 0.285, cz_ - 0.72 + k * 0.48, 0.12, color=C["wood_light"])
    for k in range(3):
        cyl("bar_mug", 0.04, 0.09, cx_ - 0.1, cz_ + 0.25 + k * 0.12, 0.95, color=[C["white"], C["pink"], C["chair"]][k], seg=10)
    cyl("bar_jar", 0.07, 0.22, cx_ + 0.1, cz_ + 0.75, 0.95, color="#d9b45a", seg=10)
    plant(cx_, cz_ - 0.85, 0.6, 0.95, kind=2)
    for dz in (-0.45, 0.45):
        cyl("bar_stool", 0.2, 0.62, cx_ - 0.75, cz_ + dz, 0.0, color=C["wood_dark"], seg=12)
        ball("bar_stool_top", 0.23, cx_ - 0.75, cz_ + dz, 0.66, C["leather"], sub=2, scale=(1, 1, 0.35))
        block(cx_ - 0.97, cz_ + dz - 0.22, cx_ - 0.53, cz_ + dz + 0.22)
    pendant(cx_ - 0.1, cz_ - 0.5, 2.2, 35)
    pendant(cx_ - 0.1, cz_ + 0.5, 2.2, 35)
    prop("espresso_machine")
    prop("water_cooler")

    # ── meeting room ──
    box("meet_wall", MEET_X1 - MEET_X0 + 0.2, 0.3, 2.9, (MEET_X0 + MEET_X1) / 2, MEET_Z0, 0.0, m=brick)
    box("meet_cap", MEET_X1 - MEET_X0 + 0.3, 0.38, 0.08, (MEET_X0 + MEET_X1) / 2, MEET_Z0, 2.9, color=C["steel"])
    block(MEET_X0 - 0.1, MEET_Z0 - 0.2, MEET_X1 + 0.1, MEET_Z0 + 0.2)
    box("tv", 2.4, 0.06, 1.3, MEET_X0 + 1.8, MEET_Z0 + 0.19, 1.05, color=C["steel"], bevel=0.02)
    tv = bpy.data.materials.new("tv_gradient")
    tv.use_nodes = True
    nt = tv.node_tree
    bs = nt.nodes["Principled BSDF"]
    geo = nt.nodes.new("ShaderNodeNewGeometry")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(geo.outputs["Position"], sep.inputs[0])
    mr = nt.nodes.new("ShaderNodeMapRange")
    mr.inputs["From Min"].default_value = 1.1
    mr.inputs["From Max"].default_value = 2.3
    nt.links.new(sep.outputs["Z"], mr.inputs["Value"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = lin("#5fa8ff")
    ramp.color_ramp.elements[1].color = lin("#ff9ec7")
    mid = ramp.color_ramp.elements.new(0.5)
    mid.color = lin("#9b8cff")
    nt.links.new(mr.outputs[0], ramp.inputs[0])
    nt.links.new(ramp.outputs[0], bs.inputs["Base Color"])
    nt.links.new(ramp.outputs[0], bs.inputs["Emission Color"])
    bs.inputs["Emission Strength"].default_value = 2.5
    box("tv_screen", 2.26, 0.02, 1.16, MEET_X0 + 1.8, MEET_Z0 + 0.225, 1.12, m=tv)
    light(MEET_X0 + 1.8, MEET_Z0 + 0.7, 1.7, 30, color=(0.75, 0.6, 1.0), radius=0.5)
    glass_wall(MEET_X0, MEET_Z0 + 0.15, MEET_X0, MEET_DOOR)
    glass_wall(MEET_X0, MEET_DOOR + MEET_DOOR_W, MEET_X0, BZ1)
    spots["meetDoor"] = [MEET_X0, round(MEET_DOOR + MEET_DOOR_W / 2, 2)]
    glass_wall(MEET_X0, BZ1, MEET_X1, BZ1, h=1.25, low=True)
    glass_wall(MEET_X1, MEET_Z0 + 0.15, MEET_X1, BZ1, h=1.25, low=True)
    tx, tz = MEET_X0 + 1.8, round((MEET_Z0 + BZ1) / 2 - 0.25, 2)   # 2026-12: a little towards the screen, the whiteboard has the front
    box("meet_rug", 2.6, 5.4, 0.02, tx, tz, 0.05, color="#d9c4a6")
    box("meet_table", 0.9, 3.8, 0.07, tx, tz, 0.56, color=C["wood"], bevel=0.02)
    for dz in (-1.6, 1.6):
        box("meet_leg", 0.6, 0.08, 0.56, tx, tz + dz, 0.0, color=C["steel"])
    block(tx - 0.45, tz - 1.9, tx + 0.45, tz + 1.9)
    seat_col = "#b98a5e"
    def mchair(x, z, face):
        # backless stools: a round animal on a chair with a back clips through it, and stools keep the aisles wide
        cyl("stool", 0.24, 0.4, x, z, 0.0, color=C["wood_dark"], seg=14)
        ball("stool_cushion", 0.27, x, z, 0.46, seat_col, sub=2, scale=(1, 1, 0.38))
        block(x - 0.27, z - 0.27, x + 0.27, z + 0.27)
        spots["meetSeats"].append([round(x, 2), round(z, 2), face])
    # four stools a side (ten animals since 029) leave a 0.7 aisle along each glass wall, and one at each end
    # (2026-12-07: everyone sits; the web app drew these two itself until this bake, see meetEndStools)
    for dz in (-1.425, -0.475, 0.475, 1.425):
        mchair(tx - 0.78, tz + dz, math.pi / 2)
        mchair(tx + 0.78, tz + dz, -math.pi / 2)
    for x, z, face in ((tx, round(tz - 2.45, 2), 0.0), (tx, round(tz + 2.45, 2), math.pi)):
        cyl("stool", 0.24, 0.4, x, z, 0.0, color=C["wood_dark"], seg=14)
        ball("stool_cushion", 0.27, x, z, 0.46, seat_col, sub=2, scale=(1, 1, 0.38))
        spots["meetSeats"].append([x, z, face])
    spots["meetEndStools"] = True
    for k, dz in enumerate((-1.5, -0.6, 0.6, 1.5)):
        cyl("meet_mug", 0.04, 0.09, tx + (0.3 if k % 2 else -0.3), tz + dz, 0.63, color=[C["chair"], C["white"], C["pink"]][k % 3], seg=10)
    box("meet_laptop", 0.3, 0.22, 0.02, tx - 0.25, tz + 0.9, 0.63, color="#8e9099")
    box("meet_laptop", 0.3, 0.22, 0.02, tx + 0.25, tz - 0.8, 0.63, color="#8e9099")
    ball("meet_plant", 0.2, tx, tz, 0.76, C["leaf1"], sub=1, scale=(1.3, 1.3, 0.7))
    ball("meet_plant", 0.16, tx + 0.1, tz + 0.2, 0.81, C["leaf2"], sub=1)
    pendant(tx, tz - 1.2, 2.0, 60)
    pendant(tx, tz + 1.2, 2.0, 60)
    plant(MEET_X1 - 0.4, MEET_Z0 + 0.6, 1.0, 0, kind=0)
    plant(MEET_X0 + 0.45, BZ1 - 0.4, 0.8, 0, kind=0)
    prop("whiteboard_stand")

    # ── roof terrace: built in its 029 coordinates and moved right by DX (2026-12) ──
    _XOFF[0] = DX
    bx1_, loft_x_, neon_x1_ = BX1 - DX, LOFT_X - DX, NEON_X1 - DX
    def railing(x0, z0, x1, z1):
        along_x = abs(x1 - x0) > abs(z1 - z0)
        L = math.hypot(x1 - x0, z1 - z0)
        mx, mz = (x0 + x1) / 2, (z0 + z1) / 2
        for yy in (0.5, 0.98):
            box("rail", L if along_x else 0.05, 0.05 if along_x else L, 0.05, mx, mz, yy, color=C["steel"])
        t = -L / 2
        while t <= L / 2 + 0.01:
            box("baluster", 0.04, 0.04, 1.0, mx + (t if along_x else 0), mz + (0 if along_x else t), 0.0, color=C["steel"])
            t += 0.5
        block(min(x0, x1) - 0.06, min(z0, z1) - 0.06, max(x0, x1) + 0.06, max(z0, z1) + 0.06)
    railing(bx1_ - 0.1, BZ0 + 0.1, bx1_ - 0.1, MEET_Z0 - 0.2)
    railing(neon_x1_, BZ0 + 0.1, bx1_ - 0.1, BZ0 + 0.1)
    box("parapet_back", 0.3, -BZ0, 1.0, neon_x1_ - 0.15, BZ0 / 2, 0.0, m=brick)
    block(neon_x1_ - 0.3, BZ0, neon_x1_, 0)

    # greenhouse: white frame, glass, benches of flowers, warm light inside
    gx0, gx1, gz0, gz1, gh = 5.35, 7.75, -4.35, -1.45, 1.9
    gcx, gcz = (gx0 + gx1) / 2, (gz0 + gz1) / 2
    wf = C["steel"]
    g = box("glass", gx1 - gx0, gz1 - gz0, gh, gcx, gcz, 0.0, m=glass_m())
    g["glass"] = True
    ridge = gh + 0.85
    for xx in (gx0, gcx, gx1):
        for zz in (gz0, gz1):
            box("gh_post", 0.06, 0.06, gh, xx, zz, 0.0, color=wf)
    for zz in (gz0, (gz0 + gcz) / 2, gcz, (gcz + gz1) / 2, gz1):
        for xx in (gx0, gx1):
            box("gh_post", 0.05, 0.05, gh, xx, zz, 0.0, color=wf)
        # rafters up to the ridge (ridge runs along z)
        half = (gx1 - gx0) / 2
        ang = math.atan2(ridge - gh, half)
        Lr = math.hypot(half, ridge - gh)
        for sgn in (-1, 1):
            box("gh_rafter", Lr, 0.05, 0.05, gcx + sgn * half / 2, zz, (gh + ridge) / 2 - 0.025, color=wf, rot=(0, sgn * ang, 0))
    for yy in (gh, gh * 0.5):
        for zz in (gz0, gz1):
            box("gh_beam", gx1 - gx0, 0.05, 0.05, gcx, zz, yy, color=wf)
        for xx in (gx0, gx1):
            box("gh_beam", 0.05, gz1 - gz0, 0.05, xx, gcz, yy, color=wf)
    box("gh_ridge", 0.06, gz1 - gz0 + 0.1, 0.06, gcx, gcz, ridge - 0.03, color=wf)
    for sgn in (-1, 1):
        half = (gx1 - gx0) / 2
        ang = math.atan2(ridge - gh, half)
        Lr = math.hypot(half, ridge - gh)
        r = box("glass", Lr, gz1 - gz0, 0.02, gcx + sgn * half / 2, gcz, (gh + ridge) / 2, m=glass_m(), rot=(0, sgn * ang, 0))
        r["glass"] = True
    for xx in (gx0 + 0.55, gx1 - 0.55):
        box("gh_bench", 0.7, gz1 - gz0 - 0.5, 0.5, xx, gcz, 0.0, color=C["wood"])
        for k in range(6):
            zz = gz0 + 0.5 + k * 0.42
            ball("gh_bush", 0.24, xx, zz, 0.68, [C["leaf1"], C["leaf2"]][k % 2], sub=1)
            flowers(xx, zz, 0.92, n=3, spread=0.16, colors=[("pink", "white"), ("lilac", "pink")][k % 2])
    for zz in (gz0 + 0.7, gz1 - 0.7):
        ball("gh_bulb", 0.06, gcx, zz, gh + 0.3, C["bulb"], sub=1, emit=7)
        light(gcx, zz, gh + 0.1, 55)
    block(gx0, gz0, gx1, gz1)
    tree(5.75, -4.65, 1.25, blossom=True)

    # water tower
    tw = (10.3, -3.7)
    for a, b in ((-0.7, -0.7), (0.7, -0.7), (-0.7, 0.7), (0.7, 0.7)):
        box("wt_leg", 0.12, 0.12, 2.6, tw[0] + a, tw[1] + b, 0.0, color=C["tower_dark"])
    for sgn in (-1, 1):
        box("wt_brace", 0.07, 2.2, 0.07, tw[0] + 0.7, tw[1], 1.2, color=C["tower_dark"], rot=(sgn * 0.85, 0, 0))
        box("wt_brace", 2.2, 0.07, 0.07, tw[0], tw[1] + 0.7, 1.2, color=C["tower_dark"], rot=(0, sgn * 0.85, 0))
    box("wt_deck", 1.9, 1.9, 0.1, tw[0], tw[1], 2.6, color=C["tower_dark"])
    cyl("wt_tank", 1.05, 1.7, tw[0], tw[1], 2.7, color=C["tower"], seg=18)
    for yy in (2.95, 3.55, 4.15):
        cyl("wt_band", 1.07, 0.05, tw[0], tw[1], yy, color=C["tower_dark"], seg=18)
    cyl("wt_roof", 1.2, 0.7, tw[0], tw[1], 4.4, color="#5d5a66", r2=0.04, seg=18)
    block(tw[0] - 0.8, tw[1] - 0.8, tw[0] + 0.8, tw[1] + 0.8)

    # grill + side tables
    cyl("bbq_bowl", 0.36, 0.26, 9.9, -1.7, 0.72, color="#2a2a2e", r2=0.42, seg=14)
    cyl("bbq_coals", 0.36, 0.02, 9.9, -1.7, 0.97, color="#ff7a3d", seg=14, emit=4)
    for a in range(3):
        cyl("bbq_leg", 0.02, 0.74, 9.9 + math.cos(a * 2.1) * 0.24, -1.7 + math.sin(a * 2.1) * 0.24, 0, color="#2a2a2e", seg=5)
    light(9.9, -1.7, 1.25, 16, color=(1.0, 0.5, 0.25))
    block(9.5, -2.1, 10.3, -1.3)
    kaykit("kitchentable_A_large_decorated", 10.45, -0.45, s=0.4, pack="food")
    for (x, z) in ():
        box("side_table", 0.8, 0.5, 0.05, x, z, 0.62, color=C["wood_light"])
        box("side_shelf", 0.74, 0.44, 0.04, x, z, 0.25, color=C["wood_light"])
        for a, b in ((-0.36, -0.21), (0.36, -0.21), (-0.36, 0.21), (0.36, 0.21)):
            box("st_leg", 0.04, 0.04, 0.62, x + a, z + b, 0, color=C["wood_dark"])
        for k in range(3):
            cyl("jar", 0.04, 0.12, x - 0.25 + k * 0.2, z, 0.67, color=[C["white"], C["leaf2"], C["warm"]][k], seg=8)
        block(x - 0.42, z - 0.27, x + 0.42, z + 0.27)

    # picnic table with a lantern and flowers
    px, pz = 9.3, 2.3
    box("picnic_rug", 3.0, 2.6, 0.015, px, pz, 0.045, color="#c9a98a")
    box("picnic_top", 2.1, 0.85, 0.07, px, pz, 0.7, color=C["wood"], bevel=0.015)
    for dz in (-0.78, 0.78):
        box("picnic_bench", 2.1, 0.32, 0.06, px, pz + dz, 0.4, color=C["wood"], bevel=0.015)
        block(px - 1.05, pz + dz - 0.16, px + 1.05, pz + dz + 0.16)
    for dx in (-0.8, 0.8):
        box("picnic_leg", 0.08, 1.7, 0.08, px + dx, pz, 0.36, color=C["wood_dark"])
        box("picnic_post", 0.08, 0.08, 0.7, px + dx, pz - 0.3, 0.0, color=C["wood_dark"])
        box("picnic_post", 0.08, 0.08, 0.7, px + dx, pz + 0.3, 0.0, color=C["wood_dark"])
    block(px - 1.05, pz - 0.43, px + 1.05, pz + 0.43)
    cyl("lantern", 0.11, 0.26, px + 0.35, pz, 0.77, color=C["bulb"], seg=10, emit=8)
    light(px + 0.35, pz, 1.25, 30)
    cyl("vase", 0.07, 0.16, px - 0.4, pz, 0.77, color=C["white"], seg=10)
    flowers(px - 0.4, pz, 1.02, n=6, spread=0.12, colors=("pink", "white", "pink"))

    # planters, trees, globe lamps along the railing
    planter(11.45, 0.2, 2.6, False)
    planter(11.45, 4.2, 2.8, False)
    kaykit("fridge_A_decorated", 8.2, -4.42, s=0.42, pack="food")
    kaykit("kitchencounter_sink", 9.05, -4.42, s=0.42, pack="food")
    tree(11.35, 2.2, 0.95)
    tree(11.3, -1.9, 0.85)
    for zz in (-2.9, 1.25, 3.2, 5.7, MEET_Z0 - 0.6):
        globe_lamp(11.9, zz, 1.2)
    # the strip the meeting room left behind (029): a planter bench and two plants
    planter(10.2, MEET_Z0 - 0.45, 2.2, True)
    plant(11.3, MEET_Z0 - 1.3, 0.9, 0, kind=0)
    plant(7.65, MEET_Z0 - 0.6, 0.9, 0, kind=1)
    for xx in (7.0, 9.3):
        globe_lamp(xx, BZ0 + 0.1, 1.2)
    plant(7.6, 5.7, 0.9, 0, kind=0)
    plant(7.55, 0.3, 0.8, 0, kind=0)
    plant(7.55, -0.95, 1.0, 0, kind=1)
    # crates, a bench and lanterns: terrace clutter
    box("bench", 1.5, 0.4, 0.08, 8.3, 5.55, 0.4, color=C["wood"], bevel=0.015)
    for dx in (-0.6, 0.6):
        box("bench_leg", 0.07, 0.36, 0.4, 8.3 + dx, 5.55, 0.0, color=C["wood_dark"])
    block(7.55, 5.35, 9.05, 5.75)
    box("bench_pillow", 0.4, 0.3, 0.12, 8.0, 5.55, 0.48, color=C["pink"], bevel=0.05)
    for (lx, lz) in ((7.55, 0.78), (9.3, 5.05)):
        kaykit("lantern_standing", lx, lz, s=0.45, pack="autumn", glow=6)
        light(lx, lz, 0.5, 14)
    for (lx, lz, ry) in ((11.4, 5.6, math.pi), (7.45, 4.9, math.pi)):
        kaykit("post_lantern", lx, lz, ry=ry, s=0.6, pack="autumn", glow=6)
        light(lx, lz, 1.5, 22)
    kaykit("pumpkin_orange", 9.3, 5.6, s=0.36, pack="autumn")
    kaykit("pumpkin_orange_small", 9.72, 5.42, s=0.36, pack="autumn")
    kaykit("crate_tomatoes", 11.35, -2.55, s=0.24, pack="food")
    box("crate", 0.5, 0.4, 0.38, 11.3, -3.0, 0.0, color="#b58d66", bevel=0.015, solid=True)
    plant(11.3, -3.0, 0.7, 0.38, kind=0, solid=False)

    # string lights across the terrace
    bulb = mat(C["bulb"], 0.3, emit=9, name="string_bulb")
    anchors = [(5.1, BZ0 + 0.15, 3.3), (bx1_ - 0.15, BZ0 + 0.15, 3.0), (tw[0], tw[1] + 0.9, 3.0), (bx1_ - 0.15, 0.9, 2.7),
               (loft_x_, 0.05, 2.8), (bx1_ - 0.15, MEET_Z0 - 0.3, 2.7), (loft_x_, MEET_Z0 - 0.1, 2.9)]
    for (x, z, y) in anchors:
        box("sl_pole", 0.05, 0.05, y, x, z, 0.0, color=C["steel"])
    for a, b in ((0, 1), (0, 2), (2, 3), (4, 3), (4, 5), (6, 5), (4, 2)):
        (ax, az, ay), (bx, bz, by) = anchors[a], anchors[b]
        n = max(6, int(math.hypot(bx - ax, bz - az) / 0.42))
        pts = []
        for k in range(n + 1):
            t = k / n
            y = ay + (by - ay) * t - math.sin(t * math.pi) * 0.45
            pts.append((ax + (bx - ax) * t, az + (bz - az) * t, y))
            if 0 < k < n:
                o = ball("sl_bulb", 0.055, pts[-1][0], pts[-1][1], y - 0.06, C["bulb"], sub=1, m=bulb)
        cu = bpy.data.curves.new("wire", "CURVE")
        cu.dimensions = "3D"
        cu.bevel_depth = 0.008
        sp = cu.splines.new("POLY")
        sp.points.add(len(pts) - 1)
        for p, (x, z, y) in zip(sp.points, pts):
            p.co = (*P(x, z, y), 1.0)
        w = bpy.data.objects.new("sl_wire", cu)
        sc.collection.objects.link(w)
        w.data.materials.append(mat(C["steel"]))
        mid = pts[len(pts) // 2]
        light(mid[0], mid[1], mid[2] - 0.2, 26)

    # Jason's inbox: a tray by the terrace door
    box("inbox_stand", 0.4, 0.5, 0.8, 6.87, 0.55, 0.0, color=C["wood_light"], bevel=0.02, solid=True)
    box("inbox_tray", 0.32, 0.42, 0.08, 6.87, 0.55, 0.8, color=C["steel"])
    box("inbox_paper", 0.26, 0.36, 0.03, 6.87, 0.55, 0.86, color=C["white"])
    spots["inbox"] = [6.4 + DX, 1.3, 2.58]

    # the strip the deeper loft added to the terrace (2026-12): two deck chairs and a parasol
    for k, dxx in enumerate((8.45, 10.15)):
        box("deck_seat", 0.62, 1.1, 0.08, dxx, 7.85, 0.3, color=C["wood_light"], bevel=0.015)
        box("deck_back", 0.62, 0.08, 0.7, dxx, 7.25, 0.32, color=C["wood_light"], bevel=0.015, rot=(-0.55, 0, 0))
        for zz in (7.4, 8.3):
            box("deck_leg", 0.56, 0.05, 0.3, dxx, zz, 0.0, color=C["wood_dark"])
        box("deck_pad", 0.52, 1.0, 0.06, dxx, 7.9, 0.38, color=[C["pink"], "#a8e0c0"][k], bevel=0.025)
        block(dxx - 0.32, 7.05, dxx + 0.32, 8.42)
    cyl("parasol_pole", 0.025, 2.2, 9.3, 7.5, 0.0, color=C["white"], seg=6)
    cyl("parasol", 0.8, 0.3, 9.3, 7.5, 2.0, color="#f2c9a0", r2=0.05, seg=16)
    cyl("side_table", 0.22, 0.5, 9.3, 7.95, 0.0, color=C["wood"], seg=12, solid=True)
    cyl("side_glass", 0.04, 0.12, 9.25, 7.95, 0.5, color="#ffb866", seg=8)
    _XOFF[0] = 0.0

    # ── the city: rows of rooftops stepping away, then a skyline against the sky ──
    win = mat("#ffc27a", 0.5, emit=T["citywin"], name="city_window", raw=True)
    win_dim = mat("#e8a878", 0.5, emit=T["citywin"] * 0.45, name="city_window_far", raw=True)
    ce = math.radians(float(globals().get("CAM_ELEV", 29)))
    FRAME = ORTHO / 26.5
    SIN, COS = math.sin(ce), math.cos(ce)

    def mixc(c1, c2, t):
        a_, b_ = c1.lstrip("#"), c2.lstrip("#")
        return "#" + "".join(f"{round(int(a_[i:i+2], 16) * (1 - t) + int(b_[i:i+2], 16) * t):02x}" for i in (0, 2, 4))

    def at_screen(sx, ys, dep):
        """World position that lands at (sx right, ys up) of the frame centre, `dep` behind it.
        The camera is orthographic: there is no horizon, so far things are placed lower to read as far."""
        sx, ys = sx * FRAME, ys * FRAME       # placed for a 26.5 m frame: keep them where they were in the picture
        return CAM_T[0] + (sx - dep) / math.sqrt(2), CAM_T[1] + (-sx - dep) / math.sqrt(2), (ys - SIN * dep) / COS + 0.9

    def sky_top(x, z, ys):
        dep = ((CAM_T[0] - x) + (CAM_T[1] - z)) / math.sqrt(2)
        return min(-2.5, (ys * FRAME - SIN * dep) / COS + 0.9)

    ACCENTS = ("#a3523c", "#b8674a", "#d2b08e", "#8a93a8", "#9c6b58", "#c08a6a", "#7d8f8a")
    ROOFS = ("#6f6a78", "#8a7f86", "#a0705a", "#5f7068", "#77707c")
    pane_base = mixc(T["glass"], "#20222e", 0.45)

    def tower_block(x, z, w, d, top, haze, bot=-45.0, detail=True, ws=1.0):
        tone = rnd.choice(T["city"])
        if haze < 0.7 and rnd.random() < 0.65:
            tone = mixc(rnd.choice(ACCENTS), tone, 0.4 + haze * 0.5)
        fog = 0.06 + haze * 0.86
        col = mixc(tone, T["haze"], fog)
        dark = mixc(mixc(col, "#2a2433", 0.3), T["haze"], haze * 0.5)
        box("city", w, d, top - bot, x, z, bot, color=col)
        box("city_cap", w + 0.25 * ws, d + 0.25 * ws, 0.3 * ws, x, z, top, color=dark)
        box("city_roof", w - 0.3 * ws, d - 0.3 * ws, 0.05, x, z, top + 0.3 * ws - 0.02,
            color=mixc(mixc(rnd.choice(ROOFS), tone, 0.35), T["haze"], fog))
        ry = top + 0.3 * ws
        groups, lit, panes = {}, [], []

        def add(c, *item):
            groups.setdefault(mixc(c, T["haze"], fog), []).append(item)

        if detail:
            # stair bulkhead with a lit door, AC units, then a few things picked at random
            bx_, bz_ = x - w * 0.24, z - d * 0.24
            add(tone, 1.3 * ws, 1.5 * ws, 1.6 * ws, bx_, bz_, ry)
            add("#4a4552", 1.45 * ws, 1.65 * ws, 0.1 * ws, bx_, bz_, ry + 1.6 * ws)
            lit.append((0.45 * ws, 0.05, 0.85 * ws, bx_, bz_ + 0.76 * ws, ry))
            for k in range(rnd.randint(1, 3)):
                add("#9a98a4", 0.75 * ws, 0.55 * ws, 0.42 * ws, x + w * (0.05 + 0.16 * k), z + d * 0.3, ry)
            if rnd.random() < 0.4:      # skylight
                add("#4a4552", 1.5 * ws, 1.0 * ws, 0.14 * ws, x + w * 0.2, z - d * 0.12, ry)
                lit.append((1.3 * ws, 0.8 * ws, 0.06, x + w * 0.2, z - d * 0.12, ry + 0.12 * ws))
            if rnd.random() < 0.4:      # roof garden
                add("#8a6a50", w * 0.42, 0.55 * ws, 0.28 * ws, x + w * 0.1, z + d * 0.36 - 0.4 * ws, ry)
                for k in range(4):
                    add(("#5f9a4a", "#7bb35a", "#e8a2bd")[k % 3], 0.34 * ws, 0.34 * ws, 0.3 * ws,
                        x + w * 0.1 + (k - 1.5) * w * 0.1, z + d * 0.36 - 0.4 * ws, ry + 0.25 * ws)
            if rnd.random() < 0.25:     # solar panels
                for k in range(3):
                    add("#2f3d66", 0.85 * ws, 0.5 * ws, 0.08 * ws, x - w * 0.2 + k * 0.95 * ws, z + d * 0.05, ry + 0.1 * ws)
            if rnd.random() < 0.35:     # chimney
                add("#8a4a3a", 0.42 * ws, 0.42 * ws, 1.0 * ws, x + w * 0.34, z - d * 0.34, ry)
                add("#3a3640", 0.5 * ws, 0.5 * ws, 0.1 * ws, x + w * 0.34, z - d * 0.34, ry + 1.0 * ws)
            if rnd.random() < 0.3:      # antenna
                add("#3a3640", 0.05, 0.05, 2.4 * ws, x - w * 0.36, z + d * 0.1, ry)
                add("#3a3640", 0.6 * ws, 0.04, 0.04, x - w * 0.36, z + d * 0.1, ry + 1.9 * ws)
            if rnd.random() < 0.3:      # water tank on legs
                tx_, tz_ = x + w * 0.22, z - d * 0.26
                cyl("city_tank", 0.65 * ws, 1.15 * ws, tx_, tz_, ry + 0.9 * ws, color=mixc("#8a5f45", T["haze"], fog), seg=10)
                cyl("city_tank_roof", 0.75 * ws, 0.5 * ws, tx_, tz_, ry + 2.05 * ws, color=mixc("#4f4a56", T["haze"], fog), r2=0.03, seg=10)
                for a_, b_ in ((-0.42, -0.42), (0.42, -0.42), (-0.42, 0.42), (0.42, 0.42)):
                    add("#3a3640", 0.07 * ws, 0.07 * ws, 0.9 * ws, tx_ + a_ * ws, tz_ + b_ * ws, ry)
        # windows: every bay gets a pane, some of them are lit
        p_lit = 0.4      # the same at every time of day: the web bakes one mesh and three sets of colours
        y = top - 1.25 * ws
        gap = 1.15 * ws
        while y > max(bot, top - 20):
            for k in range(int((w - 0.6 * ws) / gap)):
                item = (0.52 * ws, 0.05, 0.78 * ws, x - w / 2 + 0.7 * ws + k * gap, z + d / 2 + 0.03, y)
                (lit if rnd.random() < p_lit else panes).append(item)
            for k in range(int((d - 0.6 * ws) / gap)):
                item = (0.05, 0.52 * ws, 0.78 * ws, x + w / 2 + 0.03, z - d / 2 + 0.7 * ws + k * gap, y)
                (lit if rnd.random() < p_lit else panes).append(item)
            y -= 1.5 * ws
        if lit:
            multi_box("city_windows", lit, win if haze < 0.45 else win_dim)
        if panes:
            multi_box("city_panes", panes, mat(mixc(pane_base, T["haze"], fog * 0.9), 0.35))
        for c, items in groups.items():
            multi_box("city_detail", items, mat(c))

    # rows behind the roof (towards -x and -z). Far rows are built smaller: forced perspective for the ortho camera
    for (dist, haze, hmin, hmax, ws) in ((14, 0.04, -3.4, 0.6, 1.0), (22, 0.3, -0.6, 2.0, 0.82), (31, 0.58, 1.0, 3.2, 0.62), (40, 0.8, 2.4, 4.0, 0.45)):
        t = -dist - 6
        while t < 30:
            w, d = (3.6 + rnd.random() * 3.2) * ws, (3.6 + rnd.random() * 3.2) * ws
            zz, xx = -dist + rnd.uniform(-2, 2), -dist + rnd.uniform(-2, 2)
            tower_block(t, zz, w, d, sky_top(t, zz, rnd.uniform(hmin, hmax)), haze, detail=haze < 0.7, ws=ws)   # along the back (-z)
            tower_block(xx, t + 4, d, w, sky_top(xx, t + 4, rnd.uniform(hmin, hmax)), haze, detail=haze < 0.7, ws=ws)   # along the left (-x)
            t += w + (0.8 + rnd.random() * 1.3) * ws
    # landmark towers poking out of the skyline. If Jason's KitBash3D "Neo City" kit is on disk its towers are
    # used (geometry only, in a hazed material with procedural lit windows); the kit's licence does not allow
    # passing the models on, so the repo falls back to plain boxes with spires.
    silh = mixc(T["city"][0], T["haze"], 0.8)
    beacon = mat("#ff6a5a", 0.4, emit=max(1.0, T["citywin"] * 3), name="beacon", raw=True)
    neo = globals().get("NEOCITY") or os.path.normpath(os.path.join(ASSETS, "..", "..", "建筑与街景", "KitBash3D_NeoCity", "kb3d_neocity-native.blend"))
    NEO_SET = (("KB3D_NEC_BldgLG_A_Main", -11.9, 5.0, 0.06, 0.0), ("KB3D_NEC_BldgLG_B_Main", -7.7, 6.7, 0.043, 0.0),
               ("KB3D_NEC_BldgLG_A_BuildingA", -3.1, 4.7, 0.07, 1.57), ("KB3D_NEC_BldgLG_C_Main", 2.5, 6.1, 0.052, 0.0),
               ("KB3D_NEC_BldgMD_B_Main", 6.1, 4.8, 0.06, 1.57), ("KB3D_NEC_BldgLG_A_BuildingB", 10.7, 5.8, 0.05, 0.0))
    if os.path.exists(neo):
        nm = bpy.data.materials.new("neo_tower")
        nm.use_nodes = True
        nt = nm.node_tree
        bs = nt.nodes["Principled BSDF"]
        bs.inputs["Base Color"].default_value = lin(mixc(T["city"][0], T["haze"], 0.6))
        bs.inputs["Roughness"].default_value = 0.7
        tc = nt.nodes.new("ShaderNodeTexCoord")
        sep = nt.nodes.new("ShaderNodeSeparateXYZ")
        nt.links.new(tc.outputs["Object"], sep.inputs[0])
        add = nt.nodes.new("ShaderNodeMath")
        nt.links.new(sep.outputs["X"], add.inputs[0])
        nt.links.new(sep.outputs["Y"], add.inputs[1])
        comb = nt.nodes.new("ShaderNodeCombineXYZ")
        nt.links.new(add.outputs[0], comb.inputs["X"])
        nt.links.new(sep.outputs["Z"], comb.inputs["Y"])
        br = nt.nodes.new("ShaderNodeTexBrick")
        br.inputs["Color1"].default_value = (0, 0, 0, 1)
        br.inputs["Color2"].default_value = lin("#ffc27a")
        br.inputs["Mortar"].default_value = (0, 0, 0, 1)
        br.inputs["Scale"].default_value = 1.0
        br.inputs["Mortar Size"].default_value = 1.1
        br.inputs["Bias"].default_value = -0.45
        br.inputs["Brick Width"].default_value = 4.5
        br.inputs["Row Height"].default_value = 4.2
        nt.links.new(comb.outputs[0], br.inputs["Vector"])
        nt.links.new(br.outputs["Color"], bs.inputs["Emission Color"])
        bs.inputs["Emission Strength"].default_value = T["citywin"] * 0.5
        with bpy.data.libraries.load(neo, link=False) as (src_, dst_):
            dst_.objects = [n for n in src_.objects if n in [t[0] for t in NEO_SET]]
        by = {o.name: o for o in dst_.objects if o}
        for name, sx, ys, k, rz in NEO_SET:
            o = by.get(name)
            if not o:
                continue
            o.parent = None
            o.data.materials.clear()
            o.data.materials.append(nm)
            sc.collection.objects.link(o)
            bb = [Vector(v) for v in o.bound_box]
            lo = Vector((min(v.x for v in bb), min(v.y for v in bb), min(v.z for v in bb)))
            hi = Vector((max(v.x for v in bb), max(v.y for v in bb), max(v.z for v in bb)))
            x, z, y = at_screen(sx, ys, 52)
            h = (hi.z - lo.z) * k
            o.matrix_world = (Matrix.Translation(Vector(P(x, z, y - h))) @ Matrix.Rotation(rz, 4, "Z") @ Matrix.Scale(k, 4)
                              @ Matrix.Translation(Vector((-(lo.x + hi.x) / 2, -(lo.y + hi.y) / 2, -lo.z))))
            box("lm_base", 1.6, 1.6, 40, x, z, y - h - 40, color=silh)
            ball("lm_beacon", 0.07, x, z, y + 0.08, "#ff6a5a", sub=1, m=beacon)
    else:
        for sx, ys, w in ((-11.8, 5.0, 1.5), (-7.6, 5.9, 1.2), (-3.0, 4.7, 1.7), (2.4, 5.5, 1.3), (6.0, 4.6, 1.6), (10.6, 5.8, 1.2)):
            x, z, y = at_screen(sx, ys, 52)
            tower_block(x, z, w, w, y, 0.84, detail=False, ws=0.36)
            box("lm_setback", w * 0.6, w * 0.6, 0.8, x, z, y + 0.1, color=silh)
            cyl("lm_spire", 0.07, 1.3, x, z, y + 0.9, color=silh, r2=0.01, seg=6)
            ball("lm_beacon", 0.07, x, z, y + 2.25, "#ff6a5a", sub=1, m=beacon)
    # low neighbours in front and to the right, well under the roof line
    for (x, z, w, d, top) in ((-7.5, 17.5 + DZ2, 9, 7, -6.5), (2.5, 20.5 + DZ2, 8, 7, -9.5), (13 + DX, 21 + DZ2, 9, 7, -12), (20.5 + DX, -9, 8, 8, -5.5), (22 + DX, 2.5, 7, 9, -8.5), (21.5 + DX, 13 + DZ2, 8, 8, -11.5), (24 + DX, 24 + DZ2, 10, 10, -15)):
        tower_block(x, z, w, d, top, 0.04)
        cyl("vent", 0.35, 1.1, x - w * 0.05, z + d * 0.2, top + 0.3, color="#8d8a96", seg=10)
        cyl("vent_cap", 0.45, 0.25, x - w * 0.05, z + d * 0.2, top + 1.4, color="#6f6c78", r2=0.2, seg=10)

    # ── the sky: clouds, sun or moon, stars. All of it sits far behind the skyline ──
    cloud_c, cloud_e = {"morning": ("#ffffff", 0.9), "dusk": ("#ffd4c0", 0.95), "night": ("#3d4a86", 0.35)}[TIME]
    cm = mat(cloud_c, 1.0, emit=cloud_e, name="cloud", raw=True)
    for sx, ys, sc_ in ((-10.2, 6.2, 1.0), (-4.4, 6.9, 0.7), (1.6, 5.9, 1.2), (7.4, 6.9, 0.8), (12.2, 5.7, 0.75), (-13.2, 5.2, 0.8)):
        for k in range(7):
            r = (0.34 + 0.34 * math.sin((k + 0.5) / 7 * math.pi) + rnd.uniform(-0.04, 0.08)) * sc_
            x, z, y = at_screen(sx + (k - 3) * 0.52 * sc_, ys + r * 0.45, 60 + k * 0.4)
            ball("cloud", r, x, z, y, cloud_c, sub=2, scale=(1.15, 1.15, 0.72), m=cm)
        x, z, y = at_screen(sx, ys - 0.02, 61.5)
        box("cloud_base", 3.4 * sc_, 0.6, 0.3 * sc_, x, z, y, m=cm, bevel=0.12 * sc_, rot=(0, 0, math.pi / 4))
    if TIME == "dusk":
        x, z, y = at_screen(-5.6, 4.15, 75)
        ball("sun", 1.45, x, z, y, "#ffe2a6", sub=3, m=mat("#ffe2a6", 0.5, emit=5.0, name="sun_disc", raw=True))
    elif TIME == "morning":
        x, z, y = at_screen(8.6, 6.35, 75)
        ball("sun", 0.85, x, z, y, "#fff4d2", sub=3, m=mat("#fff4d2", 0.5, emit=4.0, name="sun_disc", raw=True))
    else:
        x, z, y = at_screen(8.2, 6.2, 75)
        ball("moon", 0.8, x, z, y, "#f3efd9", sub=3, m=mat("#f3efd9", 0.5, emit=2.2, name="moon", raw=True))
        for (dx, dy, r) in ((-0.25, 0.2, 0.16), (0.2, -0.15, 0.12), (0.1, 0.3, 0.08)):
            xx, zz, yy = at_screen(8.2 + dx, 6.2 + dy, 74.2)
            ball("moon_sea", r, xx, zz, yy, "#d9d3bb", sub=1, m=mat("#d9d3bb", 0.5, emit=1.7, name="moon_sea", raw=True))
        stars = []
        for k in range(90):
            r = rnd.choice((0.035, 0.045, 0.06, 0.08))
            x, z, y = at_screen(rnd.uniform(-13.5, 13.5), rnd.uniform(3.4, 7.5), 80)
            stars.append((r, r, r, x, z, y))
        multi_box("stars", stars, mat("#ffffff", 0.5, emit=4.0, name="star", raw=True))

    # ── light: dusk sky + low warm sun; the lamps do the rest ──
    world = bpy.data.worlds.new("dusk")
    sc.world = world
    world.use_nodes = True
    wn = world.node_tree
    bg = wn.nodes["Background"]
    # what the camera sees: a dusk gradient up the frame; what lights the scene: an even dusk tone
    tc = wn.nodes.new("ShaderNodeTexCoord")
    sp = wn.nodes.new("ShaderNodeSeparateXYZ")
    wn.links.new(tc.outputs["Window"], sp.inputs[0])
    rampw = wn.nodes.new("ShaderNodeValToRGB")
    sk = T["sky"]
    rampw.color_ramp.elements[0].position = 0.0
    rampw.color_ramp.elements[0].color = lin(sk[2])
    rampw.color_ramp.elements[1].position = 1.0
    rampw.color_ramp.elements[1].color = lin(sk[0])
    for pos, col in ((0.6, sk[3]), (0.73, sk[4]), (0.87, sk[2])):
        e = rampw.color_ramp.elements.new(pos)
        e.color = lin(col)
    wn.links.new(sp.outputs["Y"], rampw.inputs[0])
    lp = wn.nodes.new("ShaderNodeLightPath")
    mixw = wn.nodes.new("ShaderNodeMix")
    mixw.data_type = "RGBA"
    wn.links.new(lp.outputs["Is Camera Ray"], mixw.inputs[0])
    mixw.inputs[6].default_value = lin(T["amb"][0])
    wn.links.new(rampw.outputs[0], mixw.inputs[7])
    wn.links.new(mixw.outputs[2], bg.inputs["Color"])
    bg.inputs["Strength"].default_value = T["amb"][1]
    sd = bpy.data.lights.new("sun", "SUN")
    sd.energy = T["sun"][1]
    sd.angle = math.radians(T["sun"][4] if len(T["sun"]) > 4 else 10)     # small = crisp shadows and window light
    sd.color = T["sun"][0]
    sun = bpy.data.objects.new("sun", sd)
    sc.collection.objects.link(sun)
    sun.rotation_euler = (math.radians(90 - T["sun"][2]), 0, math.radians(T["sun"][3]))

    cam_d = bpy.data.cameras.new("cam")
    cam_d.type = "ORTHO"
    cam_d.ortho_scale = ORTHO
    cam = bpy.data.objects.new("cam", cam_d)
    sc.collection.objects.link(cam)
    target = Vector(P(CAM_T[0], CAM_T[1], 0.9))
    elev = math.radians(float(globals().get("CAM_ELEV", 29)))   # lower = more sky above the skyline
    cam.location = target + Vector((30, -30, 42.43 * math.tan(elev)))
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam_d.clip_end = 300
    sc.camera = cam
    sc.render.resolution_x, sc.render.resolution_y = 1920, 1080
    sc.render.engine = "CYCLES"
    sc.view_settings.view_transform = "AgX"
    sc.view_settings.exposure = T.get("exposure", 0.0)
    try:
        sc.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass

    # lounge / terrace standing spots (x, z, facing)
    spots["lounge"] = [
        # lounge sofa corner, reading corner, coffee bar, boss corner, desk hall, copy corner
        [1.6, 15.3, math.pi / 2], [1.6, 16.35, math.pi / 2], [3.3, 15.75, -math.pi / 2], [2.9, 14.6, 0.6],
        [6.3, 16.0, 0.3], [6.6, 15.15, math.pi], [6.6, 12.85, 0.0],
        [10.2, 11.5, math.pi / 2], [10.2, 12.4, math.pi / 2], [5.0, 11.3, 0.8], [4.35, 4.2, 0.5], [7.85, 7.8, -0.6],
        [6.9, 1.4, math.pi],
        # terrace (moved right by DX in 2026-12) and its new strip
        [9.3 + DX, 1.0, 0.0], [8.7 + DX, 3.6, math.pi], [9.9 + DX, 3.6, math.pi], [8.6 + DX, -0.9, 0.9], [9.1 + DX, -1.7, math.pi / 2],
        [8.3 + DX, 4.85, 0.4], [10.6 + DX, 5.0, -0.5], [6.3 + DX, -0.55, 0.3], [8.9 + DX, -3.4, 0.5],
        [9.2 + DX, MEET_Z0 - 1.45, 0.6], [10.5 + DX, MEET_Z0 - 1.5, -0.4], [8.45 + DX, 8.85, math.pi],
    ]
    walkable = [
        [[0.25, 0.25], [LOFT_X - 0.1, 0.25], [LOFT_X - 0.1, MEET_Z0], [MEET_X0 - 0.1, MEET_Z0], [MEET_X0 - 0.1, BZ1 - 0.1], [0.25, BZ1 - 0.1]],
        [[NEON_X1 + 0.1, BZ0 + 0.25], [BX1 - 0.25, BZ0 + 0.25], [BX1 - 0.25, MEET_Z0 - 0.3], [LOFT_X + 0.1, MEET_Z0 - 0.3], [LOFT_X + 0.1, -0.1], [NEON_X1 + 0.1, -0.1]],
        [[MEET_X0 + 0.1, MEET_Z0 + 0.3], [MEET_X1 - 0.1, MEET_Z0 + 0.3], [MEET_X1 - 0.1, BZ1 - 0.1], [MEET_X0 + 0.1, BZ1 - 0.1]],
        [[NEON_X1 + 0.9, -0.3], [NEON_X1 + 1.8, -0.3], [NEON_X1 + 1.8, 0.4], [NEON_X1 + 0.9, 0.4]],   # back door to the terrace
        [[LOFT_X - 0.3, 2.55], [LOFT_X + 0.3, 2.55], [LOFT_X + 0.3, 3.65], [LOFT_X - 0.3, 3.65]],  # side door
        [[MEET_X0 - 0.3, MEET_DOOR + 0.05], [MEET_X0 + 0.3, MEET_DOOR + 0.05], [MEET_X0 + 0.3, MEET_DOOR + MEET_DOOR_W - 0.05], [MEET_X0 - 0.3, MEET_DOOR + MEET_DOOR_W - 0.05]],  # meeting room door
    ]
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, "office.json"), "w") as f:
        json.dump({"spots": spots, "props": PLACED, "obstacles": obstacles, "walkable": walkable, "teamDesks": TEAM_DESKS,
                   "bounds": [BX0, BZ0, BX1, BZ1], "occluders": [],
                   "camera": {"ortho_scale": ORTHO, "target": [CAM_T[0], 0.9, CAM_T[1]], "offset": [30, round(42.43 * math.tan(elev), 3), 30],
                              "aspect": [16, 9], "phone": PHONE}}, f)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "office_src.blend"), copy=True)


def run(fn):
    wm = bpy.context.window_manager
    if not wm.windows:          # headless (blender -b)
        return fn()
    win = wm.windows[0]
    area = next((a for a in win.screen.areas if a.type == "VIEW_3D"), None) or win.screen.areas[0]
    region = next((r for r in area.regions if r.type == "WINDOW"), area.regions[0])
    with bpy.context.temp_override(window=win, area=area, region=region):
        fn()


def add_chars():
    """Drop the six animals in for a scale / clipping check (not part of the bake)."""
    sc = bpy.data.scenes["KeroOffice"]
    _SC["scene"] = sc
    data = json.load(open(os.path.join(OUT, "office.json")))
    sp = data["spots"]
    places = [
        ("bee", sp["desks"][0]["seat"], 0.0), ("owl", sp["desks"][4]["wave"], 0.0), ("bichon", sp["lounge"][0], 0.0),
        ("frog", sp["meetSeats"][2], 0.0), ("beaver", sp["lounge"][4], 0.0), ("squirrel", sp["lounge"][13], 0.0),
    ]
    old = bpy.data.collections.get("chars")
    if old:
        for o in list(old.objects):
            bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.collections.remove(old)
    col = bpy.data.collections.new("chars")
    sc.collection.children.link(col)
    out = {}
    for name, (x, z, face), y in places:
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=os.path.join(ASSETS, "characters", f"{name}.glb"))
        new = [o for o in bpy.data.objects if o not in before]
        # the importer adds an icosphere as the bones' display shape: not part of the character
        for o in [o for o in new if o.type == "MESH" and not any(m.type == "ARMATURE" for m in o.modifiers)]:
            new.remove(o)
            bpy.data.objects.remove(o, do_unlink=True)
        root = bpy.data.objects.new(f"char_{name}", None)
        col.objects.link(root)
        for o in new:
            for c in list(o.users_collection):
                c.objects.unlink(o)
            col.objects.link(o)
            if o.parent is None:
                o.parent = root
        bpy.context.view_layer.update()
        zs = [(o.matrix_world @ Vector(v)).z for o in new if o.type == "MESH" for v in o.bound_box]
        h = max(zs) - min(zs)
        k = CHAR_H / h
        root.scale = (k, k, k)
        root.location = P(x, z, y - min(zs) * k)
        root.rotation_euler[2] = face
        out[name] = round(h, 3)
    return out


CHAR_H = float(globals().get("CHAR_H", 1.25))

if STEP == "build":
    run(build)
if STEP == "chars":
    CHARS = {}
    run(lambda: CHARS.update(add_chars()))
