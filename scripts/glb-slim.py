#!/usr/bin/env python3
"""Slim the Tripo character GLBs for Kero Office.

  python3 scripts/glb-slim.py public/live/characters/*.glb

* Animation keyframes: drops every key that linear interpolation between its
  neighbours already reproduces (rotations within ~0.1°, translations within
  0.3% of the channel's range). Tripo bakes one key per frame, so most go.
* Textures: a PNG without real transparency becomes a JPEG (q=88).
  Anything larger than 1024 px is scaled down to 1024.
* Clip names lose Blender's ".001"-style suffixes ("walk.097" -> "walk").
* walk: the hips' travel is taken out (a straight ramp, so the bob stays) —
  the app moves the character, the clip must stay in place.
* Morph targets (the face cards) may be sparse; morph-weight tracks (STEP) keep
  only the keys where the face changes.
* Rewrites the binary chunk so nothing unused is left behind.

Idempotent; prints the worst reconstruction error per file.
"""
import io
import json
import math
import re
import struct
import sys

from PIL import Image

MAX_TEX = 1024
COMP = {5126: ('f', 4), 5123: ('H', 2), 5121: ('B', 1), 5125: ('I', 4), 5122: ('h', 2), 5120: ('b', 1)}
NCOMP = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


def read_glb(path):
    d = open(path, 'rb').read()
    assert d[:4] == b'glTF'
    jl = struct.unpack('<I', d[12:16])[0]
    j = json.loads(d[20:20 + jl])
    off = 20 + jl
    bl = struct.unpack('<I', d[off:off + 4])[0]
    b = d[off + 8:off + 8 + bl]
    return j, b


def accessor_data(j, b, i):
    a = j['accessors'][i]
    bv = j['bufferViews'][a['bufferView']]
    fmt, size = COMP[a['componentType']]
    n = NCOMP[a['type']]
    start = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    stride = bv.get('byteStride', size * n)
    out = []
    for k in range(a['count']):
        o = start + k * stride
        out.append(list(struct.unpack_from('<' + fmt * n, b, o)))
    return out


def lerp(a, b, t):
    return [x + (y - x) * t for x, y in zip(a, b)]


def nlerp(a, b, t):
    if sum(x * y for x, y in zip(a, b)) < 0:
        b = [-y for y in b]
    q = lerp(a, b, t)
    n = math.sqrt(sum(x * x for x in q)) or 1
    return [x / n for x in q]


def qdiff(a, b):
    # q and -q are the same rotation
    return min(max(abs(x - y) for x, y in zip(a, b)), max(abs(x + y) for x, y in zip(a, b)))


def vdiff(a, b):
    return max(abs(x - y) for x, y in zip(a, b))


def reduce(times, vals, path, interp):
    if len(times) <= 2:
        return times, vals
    if interp == 'STEP':
        keep = [0] + [i for i in range(1, len(times)) if vals[i] != vals[i - 1]]
        if keep[-1] != len(times) - 1:
            keep.append(len(times) - 1)
        return [times[i] for i in keep], [vals[i] for i in keep]
    if path == 'rotation':
        tol = 0.0009  # quaternion component, ~0.1°
        f = nlerp
        diff = qdiff
    else:
        lo = [min(v[c] for v in vals) for c in range(len(vals[0]))]
        hi = [max(v[c] for v in vals) for c in range(len(vals[0]))]
        rng = max(h - l for h, l in zip(hi, lo))
        tol = max(rng * 0.003, 1e-6)
        f = lerp
        diff = vdiff
    keep = [0]
    i = 1
    while i < len(times) - 1:
        a = keep[-1]
        # extend the segment a..j as far as every key between stays within tol
        j = i + 1
        ok = True
        for k in range(a + 1, j):
            t = (times[k] - times[a]) / ((times[j] - times[a]) or 1)
            if diff(f(vals[a], vals[j], t), vals[k]) > tol:
                ok = False
                break
        if ok:
            i += 1
        else:
            keep.append(i)
            i += 1
    keep.append(len(times) - 1)
    return [times[k] for k in keep], [vals[k] for k in keep]


def worst_error(times, vals, rt, rv, path):
    f = nlerp if path == 'rotation' else lerp
    diff = qdiff if path == 'rotation' else vdiff
    worst = 0.0
    s = 0
    for t, v in zip(times, vals):
        while s < len(rt) - 2 and rt[s + 1] < t:
            s += 1
        span = (rt[s + 1] - rt[s]) or 1
        u = min(1, max(0, (t - rt[s]) / span))
        worst = max(worst, diff(f(rv[s], rv[s + 1], u), v))
    return worst


def slim(path):
    j, b = read_glb(path)
    before = len(b)
    new_bin = bytearray()
    new_views = []

    def add_view(data, target=None):
        while len(new_bin) % 4:
            new_bin.append(0)
        v = {'buffer': 0, 'byteOffset': len(new_bin), 'byteLength': len(data)}
        if target:
            v['target'] = target
        new_bin.extend(data)
        new_views.append(v)
        return len(new_views) - 1

    # 1) keep geometry/skin accessors and images, re-packed view by view
    anim_acc = set()
    for a in j.get('animations', []):
        for sm in a['samplers']:
            anim_acc.update((sm['input'], sm['output']))
    view_map = {}

    def copy_view(vi):
        if vi in view_map:
            return view_map[vi]
        v = j['bufferViews'][vi]
        o = v.get('byteOffset', 0)
        nv = add_view(b[o:o + v['byteLength']], v.get('target'))
        if 'byteStride' in v:
            new_views[nv]['byteStride'] = v['byteStride']
        view_map[vi] = nv
        return nv

    new_acc = []
    acc_map = {}
    # accessors something still points at (a re-run of face_post.py leaves old face tracks behind)
    live = set()
    for m in j.get('meshes', []):
        for pr in m['primitives']:
            live.update(pr['attributes'].values())
            if 'indices' in pr:
                live.add(pr['indices'])
            for tg in pr.get('targets', []):
                live.update(tg.values())
    for sk in j.get('skins', []):
        if 'inverseBindMatrices' in sk:
            live.add(sk['inverseBindMatrices'])
    for i, a in enumerate(j['accessors']):
        if i in anim_acc or i not in live:
            continue
        na = dict(a)
        if 'bufferView' in a:
            na['bufferView'] = copy_view(a['bufferView'])
        if 'sparse' in a:       # morph targets (the face cards) are stored sparse
            sp = json.loads(json.dumps(a['sparse']))
            sp['indices']['bufferView'] = copy_view(sp['indices']['bufferView'])
            sp['values']['bufferView'] = copy_view(sp['values']['bufferView'])
            na['sparse'] = sp
        acc_map[i] = len(new_acc)
        new_acc.append(na)

    # textures: PNG without transparency -> JPEG
    for img in j.get('images', []):
        v = j['bufferViews'][img['bufferView']]
        o = v.get('byteOffset', 0)
        data = b[o:o + v['byteLength']]
        im = Image.open(io.BytesIO(data))
        big = max(im.size) > MAX_TEX
        if big:
            k = MAX_TEX / max(im.size)
            im = im.resize((round(im.size[0] * k), round(im.size[1] * k)), Image.LANCZOS)
        alpha = im.mode in ('RGBA', 'LA') and im.getchannel('A').getextrema()[0] < 250
        if alpha:
            if big:
                out = io.BytesIO()
                im.save(out, 'PNG', optimize=True)
                data = out.getvalue()
                img['mimeType'] = 'image/png'
        elif big or img.get('mimeType') == 'image/png':
            out = io.BytesIO()
            im.convert('RGB').save(out, 'JPEG', quality=88, optimize=True)
            if big or out.tell() < len(data):
                data = out.getvalue()
                img['mimeType'] = 'image/jpeg'
        img['bufferView'] = add_view(data)

    # 2) animations: one reduced input/output pair per sampler
    worst = {'rotation': 0.0, 'translation': 0.0, 'scale': 0.0}
    keys_before = keys_after = 0
    travel = {}
    for an in j.get('animations', []):
        an['name'] = re.sub(r'\.\d+$', '', an.get('name', ''))
        # a sampler no channel uses is dropped
        used = sorted({ch['sampler'] for ch in an['channels']})
        remap = {o: n for n, o in enumerate(used)}
        an['samplers'] = [an['samplers'][o] for o in used]
        for ch in an['channels']:
            ch['sampler'] = remap[ch['sampler']]
        paths = {ch['sampler']: ch['target']['path'] for ch in an['channels']}
        nodes = {ch['sampler']: ch['target'].get('node') for ch in an['channels']}
        for si, sm in enumerate(an['samplers']):
            p = paths.get(si, 'translation')
            times = [x[0] for x in accessor_data(j, b, sm['input'])]
            vals = accessor_data(j, b, sm['output'])
            if p == 'weights':      # morph weights: one value per target per key, flat
                nt = len(vals) // len(times)
                flat0 = [v[0] for v in vals]
                vals = [flat0[k * nt:(k + 1) * nt] for k in range(len(times))]
            if an['name'] == 'walk' and p == 'translation' and 'Hips' in j['nodes'][nodes[si]].get('name', '') and len(times) > 2:
                vals = [list(v) for v in vals]
                span = times[-1] - times[0]
                for ax in range(3):
                    d = vals[-1][ax] - vals[0][ax]
                    rng = max(v[ax] for v in vals) - min(v[ax] for v in vals)
                    if rng > 1e-6 and abs(d) > 0.5 * rng:      # a ramp, not a bob
                        travel[ax] = round(d, 3)
                        for k, t in enumerate(times):
                            vals[k][ax] -= d * (t - times[0]) / span
            interp = sm.get('interpolation', 'LINEAR')
            if interp == 'CUBICSPLINE':
                rt, rv = times, vals
            else:
                rt, rv = reduce(times, vals, p, interp)
                if interp == 'LINEAR' and p in worst:
                    worst[p] = max(worst[p], worst_error(times, vals, rt, rv, p))
            keys_before += len(times)
            keys_after += len(rt)
            vin = add_view(struct.pack('<%df' % len(rt), *rt))
            new_acc.append({'bufferView': vin, 'componentType': 5126, 'count': len(rt), 'type': 'SCALAR', 'min': [min(rt)], 'max': [max(rt)]})
            sm['input'] = len(new_acc) - 1
            n = len(rv[0])
            flat = [x for v in rv for x in v]
            vout = add_view(struct.pack('<%df' % len(flat), *flat))
            if p == 'weights':
                new_acc.append({'bufferView': vout, 'componentType': 5126, 'count': len(flat), 'type': 'SCALAR'})
            else:
                new_acc.append({'bufferView': vout, 'componentType': 5126, 'count': len(rv), 'type': {1: 'SCALAR', 3: 'VEC3', 4: 'VEC4'}[n]})
            sm['output'] = len(new_acc) - 1

    # 3) re-point everything else at the new accessor indices
    for m in j.get('meshes', []):
        for pr in m['primitives']:
            pr['attributes'] = {k: acc_map[v] for k, v in pr['attributes'].items()}
            if 'indices' in pr:
                pr['indices'] = acc_map[pr['indices']]
            for tg in pr.get('targets', []):
                for k in tg:
                    tg[k] = acc_map[tg[k]]
    for sk in j.get('skins', []):
        if 'inverseBindMatrices' in sk:
            sk['inverseBindMatrices'] = acc_map[sk['inverseBindMatrices']]

    j['accessors'] = new_acc
    j['bufferViews'] = new_views
    while len(new_bin) % 4:
        new_bin.append(0)
    j['buffers'] = [{'byteLength': len(new_bin)}]

    js = json.dumps(j, separators=(',', ':')).encode()
    js += b' ' * ((4 - len(js) % 4) % 4)
    total = 12 + 8 + len(js) + 8 + len(new_bin)
    out = struct.pack('<4sII', b'glTF', 2, total) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(new_bin), 0x004E4942) + bytes(new_bin)
    open(path, 'wb').write(out)
    print(f'  clips {[a["name"] for a in j.get("animations", [])]}, walk travel removed {travel}')
    print(f'{path}: bin {before/1e6:.2f}MB -> {len(new_bin)/1e6:.2f}MB, keys {keys_before} -> {keys_after}, '
          f'worst rot {worst["rotation"]:.5f} trans {worst["translation"]:.5f} scale {worst["scale"]:.5f}')


if __name__ == '__main__':
    for p in sys.argv[1:]:
        slim(p)
