"""Kero Office — rebuild and re-bake one daypart headless, start to finish.

    blender -b --python scripts/blender/rebake.py -- <ASSETS dir> <OUT dir> <TIME> [render]

build_rooftop.py (STEP="build", NEOCITY="-": no licensed KitBash geometry), then optionally the 2560x1440
background render (office-<TIME>.webp + -1280.webp), then bake_export.py prep -> lmprep -> bake -> export
with LM=4096, SAMPLES=256, LM_SAMPLES=1024, DENOISE=1 (override with env KO_SAMPLES / KO_LM_SAMPLES / KO_LM).
Same steps the Blender MCP runs one at a time; headless there is no time limit per step.
"""
import json
import os
import runpy
import sys
import time

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
argv = sys.argv[sys.argv.index("--") + 1:]
ASSETS, OUT, TIME = argv[0], argv[1], argv[2]
RENDER = "render" in argv[3:]
os.makedirs(os.path.join(OUT, "web"), exist_ok=True)


def gpu():
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("OPTIX", "CUDA", "HIP", "METAL", "ONEAPI"):
        try:
            prefs.compute_device_type = kind
        except TypeError:
            continue
        prefs.get_devices()
        devs = [d for d in prefs.devices if d.type == kind]
        if devs:
            for d in prefs.devices:
                d.use = d.type == kind
            return kind, [d.name for d in devs]
    return "NONE", []


log = {"time": TIME, "gpu": gpu()}
g = dict(ASSETS=ASSETS, OUT=OUT, TIME=TIME, NEOCITY="-")
t0 = time.time()
runpy.run_path(os.path.join(HERE, "build_rooftop.py"), init_globals={**g, "STEP": "build"})
log["build_s"] = round(time.time() - t0)

if RENDER:
    t0 = time.time()
    sc = bpy.data.scenes["KeroOffice"]
    sc.cycles.device = "GPU"
    sc.cycles.samples = int(os.environ.get("KO_RENDER_SAMPLES", 256))
    sc.cycles.use_denoising = True
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = 2560, 1440, 100
    sc.render.image_settings.file_format = "WEBP"
    sc.render.image_settings.quality = 90
    sc.render.filepath = os.path.join(OUT, "web", f"office-{TIME}.webp")
    bpy.ops.render.render(write_still=True, scene=sc.name)
    img = bpy.data.images.load(sc.render.filepath)
    img.scale(1280, 720)
    img.save_render(os.path.join(OUT, "web", f"office-{TIME}-1280.webp"), scene=sc)
    log["render_s"] = round(time.time() - t0)

bake = dict(g, LM=int(os.environ.get("KO_LM", 4096)), SAMPLES=int(os.environ.get("KO_SAMPLES", 256)),
            LM_SAMPLES=int(os.environ.get("KO_LM_SAMPLES", 1024)), DENOISE=1)
for step in ("prep", "lmprep", "bake", "export"):
    t0 = time.time()
    res = runpy.run_path(os.path.join(HERE, "bake_export.py"), init_globals={**bake, "STEP": step})
    log[step] = res.get("INFO")
    log[step + "_s"] = round(time.time() - t0)
print("REBAKE_LOG " + json.dumps(log, default=str))
with open(os.path.join(OUT, f"rebake-{TIME}.json"), "w") as f:
    json.dump(log, f, indent=1, default=str)
