"""Retarget clips from the Quaternius Universal Animation Library (CC0) onto the Kero Office animals.

The animals carry Tripo's 65-bone rig with Mixamo bone names; the library uses Rigify DEF- names.
Rotations are copied in world space relative to a shared reference pose (whichever library frame has
the arms closest to the animal's rest pose), so the two rigs do not need matching bone rolls.

    runpy.run_path(".../retarget.py", init_globals={
        "LIB": r"...\\AnimationLibrary_Godot_Standard.glb", "CHAR": r"...\\owl.glb",
        "CLIPS": {"walk2": "Walk_Loop", ...}, "STEP": "test", "OUT": r"...\\scenes"})

The animals are mostly head on short limbs, so ARM_SPREAD (degrees) swings the upper arms outward
to keep the hands out of the belly; tune it per clip with a dict {clip: degrees}.
"""
import math
import os

import bpy
from mathutils import Matrix, Quaternion, Vector

LIB = globals().get("LIB")
CHAR = globals().get("CHAR")
CLIPS = globals().get("CLIPS", {})
OUT = globals().get("OUT")
STEP = globals().get("STEP", "test")
ARM_SPREAD = globals().get("ARM_SPREAD", 14.0)
HIP_GAIN = float(globals().get("HIP_GAIN", 1.0))

MAP = {"DEF-hips": "Hips", "DEF-spine.001": "Spine", "DEF-spine.002": "Spine1", "DEF-spine.003": "Spine2",
       "DEF-neck": "Neck", "DEF-head": "Head"}
for s, m in (("L", "Left"), ("R", "Right")):
    MAP.update({f"DEF-shoulder.{s}": f"{m}Shoulder", f"DEF-upper_arm.{s}": f"{m}Arm", f"DEF-forearm.{s}": f"{m}ForeArm",
                f"DEF-hand.{s}": f"{m}Hand", f"DEF-thigh.{s}": f"{m}UpLeg", f"DEF-shin.{s}": f"{m}Leg",
                f"DEF-foot.{s}": f"{m}Foot", f"DEF-toe.{s}": f"{m}ToeBase"})
T2S = {"mixamorig:" + v: k for k, v in MAP.items()}


def _import(path, scene):
    bo, ba = set(bpy.data.objects), set(bpy.data.actions)
    win = bpy.context.window_manager.windows[0]
    with bpy.context.temp_override(window=win, scene=scene):
        bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in bo]
    acts = {a.name.split(".")[0]: a for a in bpy.data.actions if a not in ba}   # a re-import gets ".001" names
    for o in new:
        for c in list(o.users_collection):
            c.objects.unlink(o)
        scene.collection.objects.link(o)
    return new, acts


def _set_action(obj, act):
    ad = obj.animation_data or obj.animation_data_create()
    for t in list(ad.nla_tracks):
        ad.nla_tracks.remove(t)
    ad.action = act
    if act is not None and getattr(act, "slots", None) and getattr(ad, "action_slot", None) is None:
        ad.action_slot = act.slots[0]


def _src_pose(scene, sarm, frame):
    scene.frame_set(int(frame))
    ev = sarm.evaluated_get(scene.view_layers[0].depsgraph)
    wq = ev.matrix_world.to_quaternion()
    return {pb.name: (wq @ pb.matrix.to_quaternion(), ev.matrix_world @ pb.matrix.translation, ev.matrix_world @ pb.tail) for pb in ev.pose.bones}


def bake(scene, sarm, sacts, tarm, clips, spread=ARM_SPREAD):
    """clips: {new clip name: library clip name}. Returns {new name: action}."""
    tb = tarm.data.bones
    twq = tarm.matrix_world.to_quaternion()
    tw3 = tarm.matrix_world.to_3x3()
    rest = {b.name: b.matrix_local.to_quaternion() for b in tb}
    order = [b for b in tb]                     # parents come before children
    # reference pose: the library frame whose upper arm points most like the animal's rest arm
    t_arm = (tw3 @ (tb["mixamorig:LeftArm"].tail_local - tb["mixamorig:LeftArm"].head_local)).normalized()
    best = None
    for cname in [n for n in sacts if "TPose" in n] or list(sacts)[:1]:
        _set_action(sarm, sacts[cname])
        f0, f1 = sacts[cname].frame_range
        for f in range(int(f0), int(f1) + 1):
            p = _src_pose(scene, sarm, f)
            d = (p["DEF-upper_arm.L"][2] - p["DEF-upper_arm.L"][1]).normalized().dot(t_arm)
            if best is None or d > best[0]:
                best = (d, p)
    ref = best[1]
    s_hip_h = ref["DEF-hips"][1].z - min(ref["DEF-foot.L"][1].z, ref["DEF-toe.L"][2].z)
    t_hip = tarm.matrix_world @ tb["mixamorig:Hips"].head_local
    t_foot = tarm.matrix_world @ tb["mixamorig:LeftToeBase"].tail_local
    ratio = (t_hip.z - t_foot.z) / s_hip_h
    fwd = Vector((0, -1, 0))                    # both rigs face -Y after the glTF import
    # The two rest poses differ (A-pose library, T-pose animals), so each bone gets the shortest turn that
    # lines its rest direction up with the library bone's reference direction: after that the animal's bones
    # point exactly where the library's do, whatever the rest poses were.
    align = {}
    for b in tb:
        sname = T2S.get(b.name)
        if sname and sname in ref:
            dt = (tw3 @ (b.tail_local - b.head_local)).normalized()
            ds = (ref[sname][2] - ref[sname][1]).normalized()
            align[b.name] = dt.rotation_difference(ds) if b.name.split(":")[-1] not in ("Hips", "Head", "Neck") else Quaternion()
    out, info = {}, {"ref_match": round(best[0], 3), "hip_ratio": round(ratio, 3)}
    for pb in tarm.pose.bones:
        pb.rotation_mode = "QUATERNION"
    for new_name, src_name in clips.items():
        sact = sacts[src_name]
        _set_action(sarm, sact)
        act = bpy.data.actions.new(new_name)
        _set_action(tarm, act)
        deg = spread.get(new_name, 0.0) if isinstance(spread, dict) else spread
        f0, f1 = int(sact.frame_range[0]), int(sact.frame_range[1])
        prev = {}
        hip0 = None
        for f in range(f0, f1 + 1):
            p = _src_pose(scene, sarm, f)
            pose = {}
            for b in order:
                parent = b.parent
                base = (pose[parent.name] @ rest[parent.name].inverted() @ rest[b.name]) if parent else rest[b.name]
                sname = T2S.get(b.name)
                if sname and sname in p:
                    want = twq.inverted() @ (p[sname][0] @ ref[sname][0].inverted()) @ align[b.name] @ twq @ rest[b.name]
                    if deg and b.name.endswith(("LeftArm", "RightArm")):
                        sgn = 1 if "Left" in b.name else -1
                        want = (twq.inverted() @ Quaternion(fwd, math.radians(sgn * deg)) @ twq) @ want
                    q = base.inverted() @ want
                    pose[b.name] = want
                else:
                    q = Quaternion()
                    pose[b.name] = base
                if b.name in prev and q.dot(prev[b.name]) < 0:
                    q.negate()
                prev[b.name] = q
                if sname or f == f0:
                    pb = tarm.pose.bones[b.name]
                    pb.rotation_quaternion = q
                    pb.keyframe_insert("rotation_quaternion", frame=f - f0)
            # hips travel, scaled to the animal's leg length; x/y (the walk plane) is kept only as sway
            d = (p["DEF-hips"][1] - ref["DEF-hips"][1]) * ratio * HIP_GAIN
            if hip0 is None:
                hip0 = d.copy()
            d.x -= hip0.x
            d.y -= hip0.y
            hips = tarm.pose.bones["mixamorig:Hips"]
            hips.location = rest["mixamorig:Hips"].inverted() @ (tw3.inverted() @ d)
            hips.keyframe_insert("location", frame=f - f0)
        out[new_name] = act
        info[new_name] = {"frames": f1 - f0, "hips_drop": round(min(0.0, d.z), 3)}
    return out, info


def test():
    """Bake CLIPS onto CHAR and render the middle frame of each on a plain floor."""
    old = bpy.data.scenes.get("retarget")
    if old:
        for o in list(old.objects):
            bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.scenes.remove(old)
    for act in [x for x in bpy.data.actions if x.users == 0]:
        bpy.data.actions.remove(act)
    sc = bpy.data.scenes.new("retarget")
    src, sacts = _import(LIB, sc)
    sarm = next(o for o in src if o.type == "ARMATURE")
    for o in [o for o in src if o.type == "MESH"]:
        bpy.data.objects.remove(o, do_unlink=True)
    new, _ = _import(CHAR, sc)
    for o in [o for o in new if o.type == "MESH" and not any(m.type == "ARMATURE" for m in o.modifiers)]:
        bpy.data.objects.remove(o, do_unlink=True)
    tarm = next(o for o in bpy.data.objects if o.name in sc.objects and o.type == "ARMATURE" and o is not sarm)
    sarm.location.x = 5.0
    sc.view_layers[0].update()
    acts, info = bake(sc, sarm, sacts, tarm, CLIPS)
    # stage
    me = bpy.data.meshes.new("floor")
    me.from_pydata([(-3, -3, 0), (3, -3, 0), (3, 3, 0), (-3, 3, 0)], [], [(0, 1, 2, 3)])
    fl = bpy.data.objects.new("floor", me)
    sc.collection.objects.link(fl)
    m = bpy.data.materials.new("floor")
    m.diffuse_color = (0.8, 0.74, 0.68, 1)
    me.materials.append(m)
    sd = bpy.data.lights.new("s", "SUN")
    sd.energy = 3.0
    sd.angle = 0.4
    s = bpy.data.objects.new("s", sd)
    sc.collection.objects.link(s)
    s.rotation_euler = (math.radians(55), 0, math.radians(-30))
    w = bpy.data.worlds.new("rt")
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.85, 0.86, 0.92, 1)
    sc.world = w
    cd = bpy.data.cameras.new("c")
    cd.type = "ORTHO"
    cd.ortho_scale = 2.1
    cam = bpy.data.objects.new("c", cd)
    sc.collection.objects.link(cam)
    tgt = Vector((0, 0, 0.5))
    cam.location = tgt + Vector((2.2, -4.0, 1.6))
    cam.rotation_euler = (tgt - cam.location).to_track_quat("-Z", "Y").to_euler()
    sc.camera = cam
    sc.render.engine = "CYCLES"
    sc.cycles.device = "GPU"
    sc.cycles.samples = 32
    sc.render.resolution_x, sc.render.resolution_y = 420, 480
    sc.view_settings.view_transform = "Standard"
    sc.render.image_settings.file_format = "JPEG"
    os.makedirs(os.path.join(OUT, "retarget"), exist_ok=True)
    win = bpy.context.window_manager.windows[0]
    for name, act in acts.items():
        _set_action(tarm, act)
        for tag, fr in (("a", 0.3), ("b", 0.7)):
            sc.frame_set(int(act.frame_range[1] * fr))
            sc.render.filepath = os.path.join(OUT, "retarget", f"{name}_{tag}.jpg")
            with bpy.context.temp_override(window=win):
                bpy.ops.render.render(write_still=True, scene=sc.name)
    return info


def add_clips(char_path, out_path, clips):
    """Bake `clips` onto one animal and write a GLB that carries its old clips plus the new ones."""
    old = bpy.data.scenes.get("retarget")
    if old:
        for o in list(old.objects):
            bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.scenes.remove(old)
    for act in [x for x in bpy.data.actions if x.users == 0]:
        bpy.data.actions.remove(act)
    sc = bpy.data.scenes.new("retarget")
    src, sacts = _import(LIB, sc)
    sarm = next(o for o in src if o.type == "ARMATURE")
    for o in [o for o in src if o.type == "MESH"]:
        bpy.data.objects.remove(o, do_unlink=True)
    new, own = _import(char_path, sc)
    for o in [o for o in new if o.type == "MESH" and not any(m.type == "ARMATURE" for m in o.modifiers)]:
        new.remove(o)
        bpy.data.objects.remove(o, do_unlink=True)
    tarm = next(o for o in new if o.type == "ARMATURE")
    sarm.location.x = 5.0
    sc.view_layers[0].update()
    baked, info = bake(sc, sarm, sacts, tarm, clips)
    # one NLA track per clip: the exporter writes each track as an animation with the track's name
    ad = tarm.animation_data
    ad.action = None
    for t in list(ad.nla_tracks):
        ad.nla_tracks.remove(t)
    for pb in tarm.pose.bones:
        pb.location = (0, 0, 0)
        pb.rotation_quaternion = (1, 0, 0, 0)
    for name, act in list(own.items()) + list(baked.items()):
        tr = ad.nla_tracks.new()
        tr.name = name
        st = tr.strips.new(name, int(act.frame_range[0]), act)
        if getattr(act, "slots", None) and getattr(st, "action_slot", None) is None:
            st.action_slot = act.slots[0]
        tr.mute = True
    keep = set(new)
    for o in [o for o in sc.objects if o not in keep]:      # the library rig must not end up in the file
        bpy.data.objects.remove(o, do_unlink=True)
    win = bpy.context.window_manager.windows[0]
    prev = win.scene
    win.scene = sc              # "active scene" for the exporter is the window's, not the override's
    with bpy.context.temp_override(window=win, scene=sc):
        bpy.ops.export_scene.gltf(filepath=out_path, export_format="GLB", export_animations=True,
                                  export_animation_mode="NLA_TRACKS", export_skins=True, export_yup=True,
                                  use_active_scene=True)      # without it every scene in the file is exported
    win.scene = prev
    info["clips"] = sorted(list(own) + list(baked))
    return info


if STEP == "test":
    INFO = test()
if STEP == "add":
    INFO = add_clips(CHAR, globals()["DST"], CLIPS)
