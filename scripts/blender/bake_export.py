"""Kero Office — bake the Blender rooftop into one lit mesh for the web (real 3D, free camera).

Everything solid is joined into one mesh and Cycles bakes the full lighting (150 lamps, bounce light,
emission) into its vertex colours; the web draws it unlit, so it looks like the render at no runtime
cost. Brick, plank and paver patterns are too fine for vertex colours: those faces are baked with a
flat mean colour and tagged, and the web shader lays the pattern back on top.

Run in the Blender session after build_rooftop.py (STEP="build", NEOCITY="-" so no licensed geometry
gets in), one step per call (each must stay under the MCP time limit):

    STEP="prep"    join, split sharp edges, cut large faces small enough to carry light gradients
    STEP="lmprep"  (LM > 0) lightmap UVs for the roof top (everything above the cornice inside ROOF)
    STEP="bake"    Cycles -> vertex colours, and (LM > 0) the roof top into an LM x LM lightmap
    STEP="denoise" (LM > 0) re-run OpenImageDenoise on the saved lightmap (bake already does it when DENOISE=1)
    STEP="export"  OUT/web/office.kom (+ office-<TIME>.col, office-<TIME>-lm.webp): see the header written below
                   (DENOISE=1, the default since 2026-12, runs OIDN on the lightmap inside STEP="bake"; then
                   scripts/blender/denoise_lightmaps.py is not needed: it was for the old 64-sample, undenoised bakes)

Lightmap (2026-12): vertex colours carry one light value every ~0.3 m, so window light, lamp pools and
contact shadows come out blurred next to the Cycles render. With LM set, the roof top (loft, terrace,
furniture) is also baked into a texture; the web uses it where it has one and the vertex colours
elsewhere (facades, city) and as the fallback. The mesh gains a per-vertex lightmap UV.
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
SAMPLES = int(globals().get("SAMPLES", 256))     # vertex colours (2026-12: 24 -> 256, the old bake was grainy)
# per daypart: morning matches the first public bake (mean vertex R ~149); dusk/night unchanged since then
EXPOSURE = float(globals().get("EXPOSURE", {"morning": 2.2}.get(TIME, 0.9)))
TILES = {"brick": 1, "planks": 2, "pavers": 3}
SKIP = ("KB3D", "cloud", "stars", "sun", "moon", "lm_beacon", "char_", "BAKE_")
# "agx" (2026-12): bake colours go through the scene's AgX view transform, like the render; "filmic": the old
# hand-rolled shoulder with EXPOSURE (more saturated and yellower than the render)
TONE = globals().get("TONE", "agx")
CITY_EDGE = float(globals().get("CITY_EDGE", 1.2))
CITY_Z = -16.0
LM = int(globals().get("LM", 0))                  # lightmap size in texels (0: vertex colours only)
LM_SAMPLES = int(globals().get("LM_SAMPLES", 1024))   # lightmap (2026-12: 64 -> 1024; don't go below 512)
DENOISE = int(globals().get("DENOISE", 1))         # 1: OpenImageDenoise the lightmap after baking it (vertex colours can't be)
LM_Z0 = -0.32                                       # Blender z: the roof top starts at the cornice
NO_UV = -1.0                                        # lightmap UV of faces that are not in the lightmap
# Only big surfaces get lightmap texels: the floors, walls, rugs and large furniture are what catch the window
# light, lamp pools and the shadows everything else casts. Small things keep their vertex colours.
LM_MIN_AREA = float(globals().get("LM_MIN_AREA", 2.0))      # m² of surface per object
LM_SKIP = ("roof_slab", "core", "cornice", "leaf", "ivy", "flower", "fflower", "bush", "gh_bush", "crown", "frond", "sl_bulb", "sl_wire", "wire", "neon",
           "chair_wheel", "city", "stars", "pend_cord")
ROOF = (-1.5, 17.5, -19.0, 6.5, -1.0, 7.0)      # Blender x0, x1, y0, y1, z0, z1: where light gradients matter (the roof grew in 2026-12)


def _ctx(obj=None):
    kw = {}
    if bpy.context.window_manager.windows:      # none when run headless (blender -b)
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
        if LM and len(me.polygons):
            # which faces may go into the lightmap: not foliage (thousands of little balls whose islands would eat
            # the texture; their dense vertices carry light well enough) and not the tiny bits
            area = sum(p.area for p in me.polygons) * max(o.matrix_world.to_scale()) ** 2
            ok = int(not o.name.startswith(LM_SKIP) and area > LM_MIN_AREA)
            a = me.attributes.new("lm_ok", "INT", "FACE")
            a.data.foreach_set("value", [ok] * len(me.polygons))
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
    # the city and the facades (2026-12): their walls run 15-45 m down with a vertex only at each end, so a lit
    # top and a pitch-dark bottom made one long dark gradient and no cast shadows. Cut the part the camera sees
    # (down to CITY_Z) into ~CITY_EDGE m pieces.
    for _ in range(8):
        # finer near the roofs (bulkheads, tanks, parapets): the vertex where a wall meets a roof sits in its contact
        # shadow, and over a long edge that darkness smears half way up the wall
        long = [e for e in bm.edges if max(v.co.z for v in e.verts) > CITY_Z
                and e.calc_length() > (CITY_EDGE / 3 if min(v.co.z for v in e.verts) > -9.0 else CITY_EDGE)
                and not all(x0 < v.co.x < x1 and y0 < v.co.y < y1 and z0 < v.co.z < z1 for v in e.verts)]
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


def _in_lm(verts):
    x0, x1, y0, y1, _, z1 = ROOF
    return all(x0 < v.co.x < x1 and y0 < v.co.y < y1 and LM_Z0 < v.co.z < z1 for v in verts)


_VIEW = [np.array([np.cos(a) * 42.43, 23.519, np.sin(a) * 42.43]) / np.linalg.norm([np.cos(a) * 42.43, 23.519, np.sin(a) * 42.43])
         for a in np.linspace(0, np.pi / 2, 12)]


def _seen(n):
    """Can the web camera (export's orbit arc) ever see a face with Blender normal n?"""
    w = np.array([n.x, n.z, -n.y])
    return any(float(w @ v) > -0.03 for v in _VIEW)


def lmprep():
    """Lightmap UVs: smart-project the roof-top faces; every other face gets NO_UV (outside the texture)."""
    sc = bpy.data.scenes["KeroOffice"]
    obj = bpy.data.objects["BAKE_solid"]
    me = obj.data
    uvl = me.uv_layers.get("LM") or me.uv_layers.new(name="LM")
    for i, l in enumerate(me.uv_layers):
        if l.name == "LM":
            me.uv_layers.active_index = i
    bm = bmesh.new()
    bm.from_mesh(me)
    lay = bm.loops.layers.uv["LM"]
    okl = bm.faces.layers.int.get("lm_ok")
    n_in = 0
    for f in bm.faces:
        inside = (okl is None or f[okl] == 1) and _seen(f.normal) and _in_lm(f.verts)
        f.select_set(inside)
        n_in += inside
        if not inside:
            for l in f.loops:
                l[lay].uv = (NO_UV, NO_UV)
    bm.to_mesh(me)
    bm.free()
    for o in sc.objects:
        o.select_set(False)
    obj.select_set(True)
    sc.view_layers[0].objects.active = obj
    with _ctx(obj):
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_mode(type="FACE")
        bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.0015, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
        bpy.ops.object.mode_set(mode="OBJECT")
    return {"lm_faces": n_in, "faces": len(me.polygons)}


def bake_lm():
    sc = bpy.data.scenes["KeroOffice"]
    obj = bpy.data.objects["BAKE_solid"]
    img = bpy.data.images.get("LM") or bpy.data.images.new("LM", LM, LM, float_buffer=True)
    nodes = []
    for s in obj.material_slots:
        m = s.material
        if not m or not m.use_nodes:
            continue
        n = m.node_tree.nodes.new("ShaderNodeTexImage")
        n.image = img
        m.node_tree.nodes.active = n
        nodes.append((m, n))
    sc.cycles.samples = LM_SAMPLES
    b = sc.render.bake
    b.target = "IMAGE_TEXTURES"
    b.margin = 16
    b.margin_type = "EXTEND"
    for o in sc.objects:
        o.select_set(False)
    obj.select_set(True)
    sc.view_layers[0].objects.active = obj
    with _ctx(obj):
        bpy.ops.object.bake(type="COMBINED", uv_layer="LM")
    for m, n in nodes:
        m.node_tree.nodes.remove(n)
    px = np.empty(LM * LM * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    np.save(os.path.join(OUT, f"_lm_{TIME}.npy"), px.reshape(LM, LM, 4)[:, :, :3])
    info = {"lm": LM}
    if DENOISE:
        info.update(denoise())
    return info


def _pad(lin, passes=24):
    """Grow the UV islands into the empty texels (the bake's 16 px margin stops short), so the denoiser
    doesn't pull black from between islands into their edges."""
    a = lin.copy()
    m = a.max(axis=2) > 0
    for _ in range(passes):
        if m.all():
            break
        acc = np.zeros_like(a)
        cnt = np.zeros(m.shape, np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            sm = np.roll(m, (dy, dx), (0, 1))
            acc += np.roll(a, (dy, dx), (0, 1)) * sm[..., None]
            cnt += sm
        new = ~m & (cnt > 0)
        a[new] = acc[new] / cnt[new][:, None]
        m |= new
    return a


def denoise():
    """STEP="denoise" (or DENOISE=1 in "bake"): OpenImageDenoise _lm_<TIME>.npy in place, through a throwaway
    compositor scene (Image -> Denoise, HDR -> 32-bit EXR). The un-denoised bake is kept as _lm_<TIME>_raw.npy."""
    import tempfile
    path = os.path.join(OUT, f"_lm_{TIME}.npy")
    raw = os.path.join(OUT, f"_lm_{TIME}_raw.npy")
    if not os.path.exists(raw):
        os.replace(path, raw)
    lin = _pad(np.load(raw).astype(np.float32))
    h, w, _ = lin.shape
    img = bpy.data.images.new("_dn_in", w, h, float_buffer=True, alpha=False)
    img.pixels.foreach_set(np.concatenate([lin, np.ones((h, w, 1), np.float32)], 2).ravel())
    sc = bpy.data.scenes.new("_dn")
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = w, h, 100
    sc.render.use_compositing = True
    tree = bpy.data.node_groups.new("_dn", "CompositorNodeTree")
    sc.compositing_node_group = tree
    n_in = tree.nodes.new("CompositorNodeImage")
    n_in.image = img
    n_dn = tree.nodes.new("CompositorNodeDenoise")
    n_dn.inputs["HDR"].default_value = True
    tree.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    n_out = tree.nodes.new("NodeGroupOutput")
    tree.links.new(n_in.outputs["Image"], n_dn.inputs["Image"])
    tree.links.new(n_dn.outputs["Image"], n_out.inputs[0])
    sc.render.image_settings.file_format = "OPEN_EXR"
    sc.render.image_settings.color_depth = "32"
    sc.render.filepath = os.path.join(tempfile.gettempdir(), f"_lm_{TIME}_dn.exr")
    bpy.ops.render.render(write_still=True, scene=sc.name)
    out = bpy.data.images.load(sc.render.filepath)
    px = np.empty(w * h * 4, np.float32)
    out.pixels.foreach_get(px)
    dn = px.reshape(h, w, 4)[:, :, :3]
    np.save(path, dn)
    for d in (out, img):
        bpy.data.images.remove(d)
    bpy.data.node_groups.remove(tree)
    bpy.data.scenes.remove(sc)
    return {"denoised": True, "dn_change": round(float(np.abs(dn - lin).mean()), 4)}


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
    out = {"baked": len(obj.data.vertices)}
    if LM:
        out.update(bake_lm())
    return out


def _tone(lin):
    """Scene-linear -> display sRGB bytes, with a soft shoulder so lamps do not clip flat."""
    x = np.clip(lin * EXPOSURE, 0, None)
    y = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)      # filmic shoulder
    y = np.clip(y, 0, 1)
    s = np.where(y <= 0.0031308, y * 12.92, 1.055 * np.power(y, 1 / 2.4) - 0.055)
    return np.clip(np.round(s * 255), 0, 255).astype(np.uint8)


def _display(lin):
    """Scene-linear colours -> display bytes through the scene's own colour management (AgX, its look and
    exposure), so the baked colours match the Cycles render exactly. Rows of 4096 in a float image, saved
    and read back as an 8-bit PNG."""
    sc = bpy.data.scenes["KeroOffice"]
    n = len(lin)
    w = 4096
    h = (n + w - 1) // w
    px = np.ones((h * w, 4), dtype=np.float32)
    px[:n, :3] = lin
    img = bpy.data.images.new("_tone", w, h, float_buffer=True, alpha=False)
    img.pixels.foreach_set(px.ravel())
    st = sc.render.image_settings
    keep = (st.file_format, st.color_depth, st.color_management)
    st.file_format, st.color_depth, st.color_management = "PNG", "8", "FOLLOW_SCENE"
    path = os.path.join(OUT, "_tone.png")
    img.save_render(path, scene=sc)
    st.file_format, st.color_depth, st.color_management = keep
    bpy.data.images.remove(img)
    back = bpy.data.images.load(path)
    back.colorspace_settings.name = "Non-Color"
    out = np.empty(h * w * 4, dtype=np.float32)
    back.pixels.foreach_get(out)
    bpy.data.images.remove(back)
    os.remove(path)
    # Blender keeps rows bottom-up in memory and writes them top-down: the round trip gives them back as they went in
    return np.clip(np.round(out.reshape(-1, 4)[:n, :3] * 255), 0, 255).astype(np.uint8)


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
    # a vertex where a box sits on a roof or pokes into a wall bakes pitch black (its rays start inside other
    # geometry), and the web smears that black up the whole face. Give such vertices their lit neighbours' colour.
    ed = np.empty(len(me.edges) * 2, dtype=np.int64)
    me.edges.foreach_get("vertices", ed)
    ed = ed.reshape(-1, 2)
    for _ in range(6):
        dark = col.max(axis=1) < 1e-4
        if not dark.any():
            break
        acc = np.zeros_like(col)
        cnt = np.zeros(n)
        for a, b in ((0, 1), (1, 0)):
            src, dst = ed[:, a], ed[:, b]
            use = dark[dst] & ~dark[src]
            np.add.at(acc, dst[use], col[src[use]])
            np.add.at(cnt, dst[use], 1)
        fix = dark & (cnt > 0)
        col[fix] = acc[fix] / cnt[fix, None]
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
    n_all = n
    luvq = None
    if LM:
        # one vertex per (vertex, lightmap UV): a vertex on a UV seam, or on the lightmap's edge, is split
        uv = np.empty(len(me.loops) * 2, dtype=np.float32)
        me.uv_layers["LM"].data.foreach_get("uv", uv)
        luv = uv.reshape(-1, 2)[np.arange(len(idx)).reshape(-1, 3)[vis].ravel()]   # triangulated: loop i is idx[i]
        tri = tri[vis]
        has = luv[:, 0] > NO_UV / 2
        qu = np.where(has[:, None], np.clip(np.round(luv * 65534), 0, 65534), 65535).astype(np.uint64)
        key = (tri.ravel().astype(np.uint64) << np.uint64(32)) | (qu[:, 0] << np.uint64(16)) | qu[:, 1]
        uk, inv = np.unique(key, return_inverse=True)
        src = (uk >> np.uint64(32)).astype(np.int64)
        idx = inv.astype(np.uint32).ravel()
        luvq = np.stack([(uk >> np.uint64(16)) & np.uint64(0xFFFF), uk & np.uint64(0xFFFF)], axis=1).astype(np.uint16)
        co, col, tile = co[src], col[src], tile[src]
        n = len(src)
    else:
        tri = tri[vis]
        used = np.unique(tri)
        remap = np.zeros(n, dtype=np.uint32)
        remap[used] = np.arange(len(used), dtype=np.uint32)
        idx = remap[tri].astype(np.uint32).ravel()
        co, col, tile = co[used], col[used], tile[used]
        n = len(used)
    pos = np.concatenate([web(co), web(gco)]) if len(gco) else web(co)
    lo, hi = pos.min(axis=0), pos.max(axis=0)
    q = np.round((pos - lo) / (hi - lo) * 65535).astype(np.uint16)

    def srgb(c):
        c = np.array(c)
        return [float(v) for v in np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1 / 2.4) - 0.055)]
    head = {"verts": int(n), "glassVerts": int(len(gco)), "tris": int(len(idx) // 3), "glassTris": int(len(gidx) // 3),
            "min": [float(v) for v in lo], "max": [float(v) for v in hi], "lm": LM,
            "tiles": {str(TILES[k]): {**{kk: srgb(v[kk]) for kk in ("mean", "c1", "c2", "seam")}, "w": v["w"], "h": v["h"], "m": v["m"], "off": v["off"]} for k, v in tiles.items()}}
    hb = json.dumps(head).encode()
    hb += b" " * ((4 - len(hb) % 4) % 4)
    os.makedirs(os.path.join(OUT, "web"), exist_ok=True)
    with open(os.path.join(OUT, "web", "office.kom"), "wb") as f:
        # "KOM1", header length, header JSON, uint16 xyz per vertex (solid then glass), uint8 tile per solid vertex
        # (padded to 4), uint32 indices (solid then glass, glass indices are relative to the glass vertices),
        # then if head.lm: uint16 uv per solid vertex into office-<TIME>-lm.webp (65535 = not in the lightmap)
        f.write(b"KOM1" + struct.pack("<I", len(hb)) + hb)
        f.write(q.tobytes())
        f.write(b"\0" * ((4 - (q.nbytes % 4)) % 4))
        f.write(tile.tobytes() + b"\0" * ((4 - n % 4) % 4))
        f.write(idx.tobytes() + gidx.tobytes())
        if LM:
            f.write(luvq.tobytes())
    with open(os.path.join(OUT, "web", f"office-{TIME}.col"), "wb") as f:
        f.write((_display(col) if TONE == "agx" else _tone(col)).tobytes())
    if LM:
        lin = np.load(os.path.join(OUT, f"_lm_{TIME}.npy"))                 # rows bottom-up, as Blender keeps them
        lm = (_display(lin.reshape(-1, 3)) if TONE == "agx" else _tone(lin)).reshape(LM, LM, 3)
        img = bpy.data.images.new(f"LM_{TIME}", LM, LM, alpha=False)
        img.colorspace_settings.name = "Non-Color"                          # already display sRGB: no conversion
        px = np.concatenate([lm.astype(np.float32) / 255, np.ones((LM, LM, 1), np.float32)], axis=2)
        img.pixels.foreach_set(px.ravel())
        img.file_format = "WEBP"
        img.filepath_raw = os.path.join(OUT, "web", f"office-{TIME}-lm.webp")
        sc = bpy.data.scenes["KeroOffice"]
        sc.render.image_settings.file_format = "WEBP"
        sc.render.image_settings.quality = 88
        sc.render.image_settings.color_management = "OVERRIDE"
        sc.render.image_settings.view_settings.view_transform = "Standard"
        img.save_render(img.filepath_raw, scene=sc)
        if LM > 2048:      # phones get a 2048 copy (GPU memory)
            img.scale(2048, 2048)
            img.save_render(os.path.join(OUT, "web", f"office-{TIME}-lm-2k.webp"), scene=sc)
    return {"verts_before": int(n_all), **{k: head[k] for k in ("verts", "tris", "glassVerts", "glassTris")}, "kom_mb": round(os.path.getsize(os.path.join(OUT, "web", "office.kom")) / 1e6, 2),
            "mean_lin": [round(float(v), 3) for v in col.mean(axis=0)], "p99_lin": round(float(np.percentile(col, 99)), 2)}


with _ctx():
    INFO = {"prep": prep, "lmprep": lmprep, "bake": bake, "denoise": denoise, "export": export}[STEP]()
