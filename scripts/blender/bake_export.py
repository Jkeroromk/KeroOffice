"""Kero Office — bake the Blender rooftop into one lit mesh for the web (real 3D, free camera).

Everything solid is joined into one mesh and Cycles bakes the full lighting (150 lamps, bounce light,
emission) into its vertex colours; the web draws it unlit, so it looks like the render at no runtime
cost. Brick, plank and paver patterns are too fine for vertex colours: those faces are baked with a
flat mean colour and tagged, and the web shader lays the pattern back on top.

Run in the Blender session after build_rooftop.py (STEP="build", NEOCITY="-" so no licensed geometry
gets in), one step per call (each must stay under the MCP time limit):

    STEP="prep"    join, split sharp edges, cut large faces small enough to carry light gradients
    STEP="bake"    Cycles -> vertex colours
    STEP="export"  OUT/web/office.kom (+ office-<TIME>.col): see the header written below
"""
import json
import os
import struct

import bmesh
import bpy
import numpy as np

OUT = globals().get("OUT")
STEP = globals().get("STEP", "prep")
TIME = globals().get("TIME", "dusk")
SAMPLES = int(globals().get("SAMPLES", 24))
# per daypart: morning matches the first public bake (mean vertex R ~149); dusk/night unchanged since then
EXPOSURE = float(globals().get("EXPOSURE", {"morning": 2.2}.get(TIME, 0.9)))
TILES = {"brick": 1, "planks": 2, "pavers": 3}
SKIP = ("KB3D", "cloud", "stars", "sun", "moon", "lm_beacon", "char_", "BAKE_")
ROOF = (-1.5, 17.5, -19.0, 6.5, -1.0, 7.0)      # Blender x0, x1, y0, y1, z0, z1: where light gradients matter (the roof grew in 2026-12)


def _ctx(obj=None):
    win = bpy.context.window_manager.windows[0]
    area = next((a for a in win.screen.areas if a.type == "VIEW_3D"), win.screen.areas[0])
    region = next((r for r in area.regions if r.type == "WINDOW"), area.regions[0])
    kw = dict(window=win, area=area, region=region)
    if obj:
        kw.update(active_object=obj, object=obj, selected_objects=[obj], selected_editable_objects=[obj])
    return bpy.context.temp_override(**kw)


def prep():
    sc = bpy.data.scenes["KeroOffice"]
    for w in bpy.context.window_manager.windows:
        w.scene = sc
    dg = bpy.context.evaluated_depsgraph_get()
    solid, glass = [], []
    for o in list(sc.objects):
        if o.type not in ("MESH", "CURVE") or o.name.startswith(SKIP):
            continue
        is_glass = bool(o.get("glass")) or o.name.startswith("glass") or any(s.material and s.material.name == "glass" for s in o.material_slots)
        me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
        n = bpy.data.objects.new("BAKE_part", me)
        n.matrix_world = o.matrix_world.copy()
        sc.collection.objects.link(n)
        (glass if is_glass else solid).append(n)
        o.hide_render = True
    out = {}
    for name, group in (("BAKE_solid", solid), ("BAKE_glass", glass)):
        if not group:
            continue
        for o in group:
            o.select_set(True)
        sc.view_layers[0].objects.active = group[0]
        with bpy.context.temp_override(active_object=group[0], object=group[0], selected_objects=group, selected_editable_objects=group):
            bpy.ops.object.join()
        obj = group[0]
        obj.name = name
        with bpy.context.temp_override(active_object=obj, object=obj, selected_objects=[obj], selected_editable_objects=[obj]):
            bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        out[name] = len(obj.data.polygons)
    obj = bpy.data.objects["BAKE_solid"]
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    # hard edges get their own vertices, so a box's top and side keep separate light values
    sharp = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > 0.5]
    bmesh.ops.split_edges(bm, edges=sharp)
    x0, x1, y0, y1, z0, z1 = ROOF
    for _ in range(7):       # 0.3 m: fine enough for window light and lamp pools to read on the floor
        long = [e for e in bm.edges if e.calc_length() > 0.3 and all(x0 < v.co.x < x1 and y0 < v.co.y < y1 and z0 < v.co.z < z1 for v in e.verts)]
        if not long:
            break
        bmesh.ops.subdivide_edges(bm, edges=long, cuts=1, use_grid_fill=True)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(obj.data)
    bm.free()
    me = obj.data
    # tile faces: remember which pattern, bake them flat
    slot_tile = [TILES.get(s.material.name, 0) if s.material else 0 for s in obj.material_slots]
    tile = np.zeros(len(me.vertices), dtype=np.uint8)
    for p in me.polygons:
        t = slot_tile[p.material_index]
        if t:
            for vi in p.vertices:
                tile[vi] = t
    np.save(os.path.join(OUT, "_tile.npy"), tile)
    means = {}
    for mname in TILES:
        m = bpy.data.materials.get(mname)
        if not m:
            continue
        nt = m.node_tree
        bs = nt.nodes["Principled BSDF"]
        tex = next(n for n in nt.nodes if n.type == "TEX_BRICK")
        c1, c2 = tex.inputs["Color1"].default_value, tex.inputs["Color2"].default_value
        mean = [(c1[i] + c2[i]) / 2 for i in range(3)] + [1.0]
        means[mname] = {"mean": mean[:3], "c1": list(c1)[:3], "c2": list(c2)[:3], "seam": list(tex.inputs["Mortar"].default_value)[:3],
                        "w": tex.inputs["Brick Width"].default_value, "h": tex.inputs["Row Height"].default_value,
                        "m": tex.inputs["Mortar Size"].default_value, "off": tex.offset}
        for l in list(bs.inputs["Base Color"].links):
            nt.links.remove(l)
        bs.inputs["Base Color"].default_value = mean
    json.dump(means, open(os.path.join(OUT, "_tiles.json"), "w"))
    if "Col" not in me.color_attributes:
        me.color_attributes.new("Col", "FLOAT_COLOR", "POINT")
    me.color_attributes.active_color = me.color_attributes["Col"]
    me.color_attributes.render_color_index = me.color_attributes.find("Col")
    out.update(verts=len(me.vertices), tris=len(me.polygons), tile_verts=int((tile > 0).sum()))
    return out


def bake():
    sc = bpy.data.scenes["KeroOffice"]
    obj = bpy.data.objects["BAKE_solid"]
    g = bpy.data.objects.get("BAKE_glass")
    if g:
        g.hide_render = True          # the glass copy would tint and block the light twice
    sc.render.engine = "CYCLES"
    sc.cycles.device = "GPU"
    sc.cycles.samples = SAMPLES
    sc.cycles.use_denoising = False
    b = sc.render.bake
    b.target = "VERTEX_COLORS"
    b.use_pass_direct = b.use_pass_indirect = b.use_pass_diffuse = b.use_pass_emit = True
    b.use_pass_glossy = b.use_pass_transmission = False
    for o in sc.objects:
        o.select_set(False)
    obj.select_set(True)
    sc.view_layers[0].objects.active = obj
    with _ctx(obj):
        bpy.ops.object.bake(type="COMBINED")
    return {"baked": len(obj.data.vertices)}


def _tone(lin):
    """Scene-linear -> display sRGB bytes, with a soft shoulder so lamps do not clip flat."""
    x = np.clip(lin * EXPOSURE, 0, None)
    y = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)      # filmic shoulder
    y = np.clip(y, 0, 1)
    s = np.where(y <= 0.0031308, y * 12.92, 1.055 * np.power(y, 1 / 2.4) - 0.055)
    return np.clip(np.round(s * 255), 0, 255).astype(np.uint8)


def export():
    obj = bpy.data.objects["BAKE_solid"]
    me = obj.data
    n = len(me.vertices)
    co = np.empty(n * 3, dtype=np.float32)
    me.vertices.foreach_get("co", co)
    co = co.reshape(n, 3)
    col = np.empty(n * 4, dtype=np.float32)
    me.color_attributes["Col"].data.foreach_get("color", col)
    col = col.reshape(n, 4)[:, :3]
    idx = np.empty(len(me.polygons) * 3, dtype=np.uint32)
    me.polygons.foreach_get("vertices", idx)
    tile = np.load(os.path.join(OUT, "_tile.npy"))
    tiles = json.load(open(os.path.join(OUT, "_tiles.json")))
    g = bpy.data.objects.get("BAKE_glass")
    gco = np.zeros((0, 3), dtype=np.float32)
    gidx = np.zeros(0, dtype=np.uint32)
    if g:
        gm = g.data
        gm.calc_loop_triangles()
        gco = np.empty(len(gm.vertices) * 3, dtype=np.float32)
        gm.vertices.foreach_get("co", gco)
        gco = gco.reshape(-1, 3)
        gidx = np.empty(len(gm.loop_triangles) * 3, dtype=np.uint32)
        gm.loop_triangles.foreach_get("vertices", gidx)
    # web axes: x, y up, z = -Blender y
    def web(a):
        return np.stack([a[:, 0], a[:, 2], -a[:, 1]], axis=1)
    # drop what the web camera can never see: it orbits 45 deg either side of the corner view at a fixed
    # height, so a triangle facing away from that whole arc (undersides, the far sides of everything) goes
    P = web(co)
    tri = idx.reshape(-1, 3)
    nrm = np.cross(P[tri[:, 1]] - P[tri[:, 0]], P[tri[:, 2]] - P[tri[:, 0]])
    ln = np.linalg.norm(nrm, axis=1)
    nrm = nrm / np.maximum(ln, 1e-12)[:, None]
    vis = ln < 1e-10
    for ang in np.linspace(0, np.pi / 2, 12):
        o = np.array([np.cos(ang) * 42.43, 23.519, np.sin(ang) * 42.43])
        vis |= (nrm @ (o / np.linalg.norm(o))) > -0.03
    tri = tri[vis]
    used = np.unique(tri)
    remap = np.zeros(n, dtype=np.uint32)
    remap[used] = np.arange(len(used), dtype=np.uint32)
    idx = remap[tri].astype(np.uint32).ravel()
    co, col, tile = co[used], col[used], tile[used]
    n_all, n = n, len(used)
    pos = np.concatenate([web(co), web(gco)]) if len(gco) else web(co)
    lo, hi = pos.min(axis=0), pos.max(axis=0)
    q = np.round((pos - lo) / (hi - lo) * 65535).astype(np.uint16)

    def srgb(c):
        c = np.array(c)
        return [float(v) for v in np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1 / 2.4) - 0.055)]
    head = {"verts": int(n), "glassVerts": int(len(gco)), "tris": int(len(idx) // 3), "glassTris": int(len(gidx) // 3),
            "min": [float(v) for v in lo], "max": [float(v) for v in hi],
            "tiles": {str(TILES[k]): {**{kk: srgb(v[kk]) for kk in ("mean", "c1", "c2", "seam")}, "w": v["w"], "h": v["h"], "m": v["m"], "off": v["off"]} for k, v in tiles.items()}}
    hb = json.dumps(head).encode()
    hb += b" " * ((4 - len(hb) % 4) % 4)
    os.makedirs(os.path.join(OUT, "web"), exist_ok=True)
    with open(os.path.join(OUT, "web", "office.kom"), "wb") as f:
        # "KOM1", header length, header JSON, uint16 xyz per vertex (solid then glass), uint8 tile per solid vertex
        # (padded to 4), uint32 indices (solid then glass, glass indices are relative to the glass vertices)
        f.write(b"KOM1" + struct.pack("<I", len(hb)) + hb)
        f.write(q.tobytes())
        f.write(b"\0" * ((4 - (q.nbytes % 4)) % 4))
        f.write(tile.tobytes() + b"\0" * ((4 - n % 4) % 4))
        f.write(idx.tobytes() + gidx.tobytes())
    with open(os.path.join(OUT, "web", f"office-{TIME}.col"), "wb") as f:
        f.write(_tone(col).tobytes())
    return {"verts_before": int(n_all), **{k: head[k] for k in ("verts", "tris", "glassVerts", "glassTris")}, "kom_mb": round(os.path.getsize(os.path.join(OUT, "web", "office.kom")) / 1e6, 2),
            "mean_lin": [round(float(v), 3) for v in col.mean(axis=0)], "p99_lin": round(float(np.percentile(col, 99)), 2)}


with _ctx():
    INFO = {"prep": prep, "bake": bake, "export": export}[STEP]()
