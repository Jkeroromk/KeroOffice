#!/usr/bin/env python3
"""Cut a 4-pose sprite sheet (stand, walk, sit, wave on a transparent
background, left to right) into a compact atlas for Kero Office.

  python3 scripts/sprite-slice.py <sheet.png> <animal>
  -> public/live/sprites/<animal>.webp + <animal>.json

Poses are found from the alpha channel (columns with nothing opaque split
them), trimmed, scaled so the standing pose is STAND_PX tall, and packed in a
row. The JSON gives each frame's rect and its foot point (centre of the
lowest opaque rows), which the renderer pins to the floor.
"""
import json
import os
import sys

import numpy as np
from PIL import Image

POSES = ['stand', 'walk', 'sit', 'wave']
STAND_PX = 360
PAD = 6


def segments(mask_cols, min_w=60):
    segs = []
    start = None
    for i, on in enumerate(mask_cols):
        if on and start is None:
            start = i
        elif not on and start is not None:
            if i - start >= min_w:
                segs.append((start, i))
            start = None
    if start is not None and len(mask_cols) - start >= min_w:
        segs.append((start, len(mask_cols)))
    return segs


def main(path, animal):
    im = Image.open(path).convert('RGBA')
    a = np.asarray(im)[:, :, 3]
    cols = (a > 12).sum(axis=0) > 3
    segs = segments(cols)
    # merge tiny gaps (e.g. a wing tip separated from the body)
    merged = []
    for s in segs:
        if merged and s[0] - merged[-1][1] < 18:
            merged[-1] = (merged[-1][0], s[1])
        else:
            merged.append(s)
    if len(merged) != 4:
        raise SystemExit(f'{animal}: expected 4 poses, found {len(merged)}: {merged}')
    crops = []
    for x0, x1 in merged:
        sub = a[:, x0:x1]
        rows = np.where((sub > 12).sum(axis=1) > 2)[0]
        y0, y1 = rows[0], rows[-1] + 1
        crops.append((x0, y0, x1, y1))
    stand_h = crops[0][3] - crops[0][1]
    k = STAND_PX / stand_h
    frames = {}
    tiles = []
    x = PAD
    H = 0
    for pose, (x0, y0, x1, y1) in zip(POSES, crops):
        tile = im.crop((x0, y0, x1, y1))
        tw, th = max(1, round((x1 - x0) * k)), max(1, round((y1 - y0) * k))
        tile = tile.resize((tw, th), Image.LANCZOS)
        ta = np.asarray(tile)[:, :, 3]
        # foot point: centre of the opaque pixels in the lowest 8% of the tile
        band = ta[int(th * 0.92):, :] > 40
        xs = np.where(band.any(axis=0))[0]
        fx = float(xs.mean()) if len(xs) else tw / 2
        frames[pose] = {'x': x, 'y': PAD, 'w': tw, 'h': th, 'fx': round(fx, 1), 'fy': th}
        tiles.append((tile, x))
        x += tw + PAD
        H = max(H, th)
    W = x
    H += 2 * PAD
    atlas = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    for tile, tx in tiles:
        atlas.paste(tile, (tx, PAD))
    out = os.path.join(os.path.dirname(__file__), '..', 'public', 'live', 'sprites')
    os.makedirs(out, exist_ok=True)
    atlas.save(os.path.join(out, f'{animal}.webp'), 'WEBP', quality=88, method=6)
    meta = {'w': W, 'h': H, 'standPx': frames['stand']['h'], 'frames': frames}
    json.dump(meta, open(os.path.join(out, f'{animal}.json'), 'w'))
    print(animal, W, H, {p: (f['w'], f['h']) for p, f in frames.items()}, os.path.getsize(os.path.join(out, f'{animal}.webp')) // 1024, 'KB')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
