"""Kero Office — motion test in Blender: walk the animals along nav paths, sit one at a desk, let one relax.

Run after build_rooftop.py (STEP="build") in the same Blender session:

    runpy.run_path(".../anim_test.py", init_globals={"ASSETS": base, "OUT": base + "/scenes", "STEP": "setup"})
    runpy.run_path(".../anim_test.py", init_globals={..., "STEP": "render", "F0": 1, "F1": 48})

paths.json (next to this file) comes from the nav audit: {"owl": [[x, z], ...], ..., "_spots": {...}}.
Coordinates are the web app's (x, z, y up); Blender location = (x, -z, y).
"""
import json
import math
import os

import bpy
from mathutils import Quaternion, Vector

ASSETS = globals().get("ASSETS")
OUT = globals().get("OUT")
STEP = globals().get("STEP", "setup")
CHAR_H = 1.25
SPEED = 1.2          # m/s
WALK_SCALE = 0.42    # walk clip time scale (the clip is a slow stroll)
FPS = 24
END = 288
HERE = os.path.dirname(os.path.abspath(__file__))


def P(x, z, y=0.0):
    return (x, -z, y)


def channelbags(act):
    if getattr(act, "layers", None):
        return [cb for layer in act.layers for strip in layer.strips for cb in strip.channelbags]
    return [act]


def load(name, sc, col):
    before_o, before_a = set(bpy.data.objects), set(bpy.data.actions)
    bpy.ops.import_scene.gltf(filepath=os.path.join(ASSETS, "characters", f"{name}.glb"))
    new = [o for o in bpy.data.objects if o not in before_o]
    acts = {a.name.split(".")[0]: a for a in bpy.data.actions if a not in before_a}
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
    k = CHAR_H / (max(zs) - min(zs))
    root.scale = (k, k, k)
    root["ground"] = -min(zs) * k
    arm = next(o for o in new if o.type == "ARMATURE")
    ad = arm.animation_data or arm.animation_data_create()
    ad.action = None
    for t in list(ad.nla_tracks):
        ad.nla_tracks.remove(t)
    return root, arm, acts


def strip(arm, act, start, name, scale=1.0, until=None, blend=0):
    ad = arm.animation_data
    tr = ad.nla_tracks.new()
    st = tr.strips.new(name, int(start), act)
    st.scale = scale
    if until is not None:
        length = (st.action_frame_end - st.action_frame_start) * scale
        st.repeat = max(0.05, (until - start) / length)
    st.blend_in = blend
    st.extrapolation = "NOTHING" if until is not None else "HOLD_FORWARD"
    return st


def in_place(act):
    """Drop root motion from a walk clip so the path keyframes own the position."""
    dropped = []
    for cb in channelbags(act):
        for fc in list(cb.fcurves):
            if "Hips" in fc.data_path and fc.data_path.endswith("location") and len(fc.keyframe_points) > 1:
                v = [kp.co[1] for kp in fc.keyframe_points]
                if abs(v[-1] - v[0]) > 0.15 * max(1e-6, max(v) - min(v)) and abs(v[-1] - v[0]) > 0.02:
                    dropped.append((fc.array_index, round(v[-1] - v[0], 3)))
                    cb.fcurves.remove(fc)
    return dropped


def walk(root, pts, face_end):
    seg = [math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) for i in range(len(pts) - 1)]
    total = sum(seg)

    def at(s):
        s = max(0.0, min(total, s))
        for i, L in enumerate(seg):
            if s <= L or i == len(seg) - 1:
                t = s / L if L else 0
                return pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t
            s -= L

    arrive = int(total / SPEED * FPS) + 1
    prev = None
    root.rotation_mode = "XYZ"
    for f in range(1, min(arrive, END) + 1, 2):
        s = (f - 1) / FPS * SPEED
        x, z = at(s)
        ax, az = at(s + 0.35)
        if math.hypot(ax - x, az - z) > 1e-3:
            ang = math.atan2(ax - x, az - z)
            if prev is not None:      # unwrap, then ease so corners are turned, not snapped
                while ang - prev > math.pi:
                    ang -= 2 * math.pi
                while ang - prev < -math.pi:
                    ang += 2 * math.pi
                ang = prev + (ang - prev) * 0.45
            prev = ang
        root.location = P(x, z, root["ground"])
        root.rotation_euler[2] = prev or 0.0
        root.keyframe_insert("location", frame=f)
        root.keyframe_insert("rotation_euler", frame=f)
    if arrive < END - 12:
        x, z = pts[-1]
        while face_end - prev > math.pi:
            face_end -= 2 * math.pi
        while face_end - prev < -math.pi:
            face_end += 2 * math.pi
        root.location = P(x, z, root["ground"])
        root.rotation_euler[2] = face_end
        root.keyframe_insert("location", frame=arrive + 2)
        root.keyframe_insert("rotation_euler", frame=arrive + 12)
    return arrive, round(total, 1)


def sit(root, arm, act, x, z, face, seat_y=0.5):
    """Sitting idle: the idle clip without its leg channels, thighs forward, shins down, hips on the seat."""
    act = act.copy()
    for cb in channelbags(act):
        for fc in list(cb.fcurves):
            if any(k in fc.data_path for k in ('Leg"', "Foot", "Toe")):
                cb.fcurves.remove(fc)
    strip(arm, act, 1, "sit_idle")
    root.location = P(x, z, root["ground"])
    root.rotation_euler[2] = face
    bpy.context.view_layer.update()
    fwd = Vector((math.sin(face), -math.cos(face), 0.0))
    info = {}
    for side in ("Left", "Right"):
        up, lo = arm.pose.bones[f"mixamorig:{side}UpLeg"], arm.pose.bones[f"mixamorig:{side}Leg"]
        up.rotation_mode = lo.rotation_mode = "QUATERNION"
        # which axis and sign is "forward" depends on the rig's bone roll: try them, keep the one that points ahead
        best = None
        for axis in ((1, 0, 0), (0, 0, 1)):
            for sgn in (1, -1):
                up.rotation_quaternion = Quaternion(axis, sgn * 1.4)
                bpy.context.view_layer.update()
                d = (arm.matrix_world @ lo.head - arm.matrix_world @ up.head).normalized().dot(fwd)
                if best is None or d > best[0]:
                    best = (d, axis, sgn)
        up.rotation_quaternion = Quaternion(best[1], best[2] * 1.4)
        best2 = None
        for axis in ((1, 0, 0), (0, 0, 1)):
            for sgn in (1, -1):
                lo.rotation_quaternion = Quaternion(axis, sgn * 1.35)
                bpy.context.view_layer.update()
                d = -(arm.matrix_world @ lo.tail - arm.matrix_world @ lo.head).normalized().z
                if best2 is None or d > best2[0]:
                    best2 = (d, axis, sgn)
        lo.rotation_quaternion = Quaternion(best2[1], best2[2] * 1.35)
        info[side] = [round(best[0], 2), best[1], best[2], round(best2[0], 2), best2[1], best2[2]]
    bpy.context.scene.frame_set(1)
    bpy.context.view_layer.update()
    hips = arm.matrix_world @ arm.pose.bones["mixamorig:Hips"].head
    thigh_r = 0.1
    root.location.z += (seat_y + thigh_r) - hips.z
    # sit a little back in the chair so the knees clear the desk edge
    root.location.x -= math.sin(face) * 0.06
    root.location.y += math.cos(face) * 0.06
    return info


def setup():
    sc = bpy.data.scenes["KeroOffice"]
    data = json.load(open(os.path.join(HERE, "paths.json")))
    spots = json.load(open(os.path.join(OUT, "office.json")))["spots"]
    old = bpy.data.collections.get("chars")
    if old:
        for o in list(old.objects):
            bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.collections.remove(old)
    col = bpy.data.collections.new("chars")
    sc.collection.children.link(col)
    sc.frame_start, sc.frame_end = 1, END
    sc.render.fps = FPS
    report = {}
    ends = {"owl": spots["lounge"][9][2], "frog": spots["meetSeats"][6][2], "beaver": spots["lounge"][12][2], "squirrel": spots["lounge"][0][2]}
    for name in ("owl", "frog", "beaver", "squirrel"):
        root, arm, acts = load(name, sc, col)
        dropped = in_place(acts["walk"])
        arrive, total = walk(root, data[name], ends[name])
        strip(arm, acts["walk"], 1, "walk", scale=WALK_SCALE, until=min(arrive, END))
        if arrive < END - 12:
            strip(arm, acts["standing_relax" if name == "squirrel" else "idle"], arrive + 1, "rest", blend=8)
        report[name] = {"arrive_s": round(arrive / FPS, 1), "metres": total, "root_motion_dropped": dropped}
    # work: the bee sits at desk 0
    root, arm, acts = load("bee", sc, col)
    x, z, face = spots["desks"][0]["seat"]
    if "sit" in acts:            # Tripo's own sit clip: a floor sit, so lift it onto the seat
        root.location = P(x, z, root["ground"] + float(globals().get("SIT_Y", spots.get("deskSitY", 0.4))))
        root.rotation_euler[2] = face
        strip(arm, acts["sit"], 1, "sit")
        report["bee_sit"] = "clip"
    else:
        report["bee_sit"] = sit(root, arm, acts["idle"], x, z, face)
    # a second sitter on a meeting-room stool
    root, arm, acts = load("bichon", sc, col)
    x, z, face = spots["meetSeats"][0]
    root.location = P(x, z, root["ground"] + spots.get("meetSitY", 0.34))
    root.rotation_euler[2] = face
    strip(arm, acts["sit"], 1, "sit")
    # close-up cameras for the clipping checks (same angle as the main one, tighter)
    main = sc.camera
    for cname, (tx, tz, scale) in {"cam_desk": (2.6, 2.6, 6.5), "cam_lounge": (2.2, 9.6, 6.5), "cam_door": (8.2, 3.6, 8.0), "cam_meet": (9.6, 8.6, 7.0)}.items():
        o = bpy.data.objects.get(cname)
        if o:
            bpy.data.objects.remove(o, do_unlink=True)
        cd = main.data.copy()
        cd.ortho_scale = scale
        o = bpy.data.objects.new(cname, cd)
        sc.collection.objects.link(o)
        o.rotation_euler = main.rotation_euler
        fwd = main.matrix_world.to_quaternion() @ Vector((0, 0, -1))
        o.location = Vector(P(tx, tz, 0.8)) - fwd * 60
    return report


def render(f0, f1, step=3, res=(960, 540), samples=32, cam=None):
    sc = bpy.data.scenes["KeroOffice"]
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.cycles.device = "GPU"
    sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    sc.render.image_settings.file_format = "JPEG"
    sc.render.image_settings.quality = 88
    if cam:
        sc.camera = bpy.data.objects[cam]
    out = os.path.join(OUT, "anim")
    os.makedirs(out, exist_ok=True)
    for f in range(f0, f1 + 1, step):
        sc.frame_set(f)
        sc.render.filepath = os.path.join(out, f"{globals().get('TAG', 'wide')}_{f:04d}.jpg")
        bpy.ops.render.render(write_still=True, scene=sc.name)


def _run(fn):
    win = bpy.context.window_manager.windows[0]
    area = next((a for a in win.screen.areas if a.type == "VIEW_3D"), None) or win.screen.areas[0]
    region = next((r for r in area.regions if r.type == "WINDOW"), area.regions[0])
    with bpy.context.temp_override(window=win, area=area, region=region):
        return fn()


if STEP == "setup":
    REPORT = _run(setup)
elif STEP == "render":
    _run(lambda: render(int(globals().get("F0", 1)), int(globals().get("F1", END)), int(globals().get("FSTEP", 3)),
                        tuple(globals().get("RES", (960, 540))), int(globals().get("SAMPLES", 32)), globals().get("CAM")))
