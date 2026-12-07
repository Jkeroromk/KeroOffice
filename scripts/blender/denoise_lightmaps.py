"""(Superseded 2026-12: bake_export.py DENOISE=1 runs OIDN during the bake; keep this for old bakes only.)

Clean the Cycles noise out of the baked lightmaps (public/live/scenes/office-<TIME>-lm.webp).

The lightmap bake (bake_export.py STEP="lmbake", LM_SAMPLES) has no denoiser, so at 64 samples the
floor, rugs and walls come out grainy: every texel is a separate noisy guess. This runs once after
STEP="export", on the web files it writes:

    pip install opencv-python-headless
    python scripts/blender/denoise_lightmaps.py [public/live/scenes]

A 3x3 median takes out the single bright/dark texels (fireflies), then non-local means smooths the
rest while keeping shadow edges. Both reach far less than the bake margin (16 px), so nothing bleeds
between UV islands. The phone copy (-lm-2k) is rebuilt from the cleaned full-size map.
Run it once per bake: a second run smooths the already clean maps again.
"""
import glob
import os
import sys

import cv2

H = 14  # non-local means strength: 8 still left grain in the shadows, 18 starts to blur contact shadows


def clean(path: str) -> None:
    im = cv2.imread(path, cv2.IMREAD_COLOR)
    out = cv2.fastNlMeansDenoisingColored(cv2.medianBlur(im, 3), None, H, H, 7, 21)
    cv2.imwrite(path, out, [cv2.IMWRITE_WEBP_QUALITY, 88])
    small = path.replace("-lm.webp", "-lm-2k.webp")
    if out.shape[0] > 2048:
        cv2.imwrite(small, cv2.resize(out, (2048, 2048), interpolation=cv2.INTER_AREA), [cv2.IMWRITE_WEBP_QUALITY, 88])
    print(os.path.basename(path), out.shape[1], "px", round(os.path.getsize(path) / 1e6, 2), "MB")


if __name__ == "__main__":
    root = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", "..", "public", "live", "scenes")
    for p in sorted(glob.glob(os.path.join(root, "office-*-lm.webp"))):
        clean(p)
