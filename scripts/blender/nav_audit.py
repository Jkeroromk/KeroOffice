import json, sys, math
RS=[float(a) for a in sys.argv[2].split(',')]
from collections import deque
d = json.load(open(sys.argv[1])); S = d["spots"]; OB = d["obstacles"]; W = d["walkable"]
G = 0.05; X0, Z0, X1, Z1 = d["bounds"]; nx = int((X1 - X0) / G) + 1; nz = int((Z1 - Z0) / G) + 1
def inpoly(x, z, poly):
    c = False
    for i in range(len(poly)):
        (ax, az), (bx, bz) = poly[i], poly[i - 1]
        if (az > z) != (bz > z) and x < (bx - ax) * (z - az) / (bz - az) + ax: c = not c
    return c
def dist_rect(x, z, r): return math.hypot(max(r[0] - x, 0, x - r[2]), max(r[1] - z, 0, z - r[3]))
walk = [[any(inpoly(X0 + i * G, Z0 + j * G, p) for p in W) for j in range(nz)] for i in range(nx)]
clear = [[min(dist_rect(X0 + i * G, Z0 + j * G, r) for r in OB) if walk[i][j] else 0 for j in range(nz)] for i in range(nx)]
spots = {}
for k, dk in enumerate(S["desks"]):
    spots[f"desk{k}.seat"] = dk["seat"]; spots[f"desk{k}.wave"] = dk["wave"]
for k, s in enumerate(S["lounge"]): spots[f"lounge{k}"] = s
for k, s in enumerate(S["meetSeats"]): spots[f"meet{k}"] = s
spots["inbox"] = S["inbox"]
def cell(x, z): return int(round((x - X0) / G)), int(round((z - Z0) / G))
for R in RS:
    free = lambda i, j: 0 <= i < nx and 0 <= j < nz and walk[i][j] and clear[i][j] >= R
    comp = {}; cid = 0
    for i in range(nx):
        for j in range(nz):
            if free(i, j) and (i, j) not in comp:
                cid += 1; q = deque([(i, j)]); comp[(i, j)] = cid
                while q:
                    a, b = q.popleft()
                    for da, db in ((1,0),(-1,0),(0,1),(0,-1)):
                        n = (a + da, b + db)
                        if free(*n) and n not in comp: comp[n] = cid; q.append(n)
    sizes = {}
    for v in comp.values(): sizes[v] = sizes.get(v, 0) + 1
    main = max(sizes, key=sizes.get)
    bad = []; own = []
    for name, (x, z, f) in spots.items():
        ci, cj = cell(x, z); best = None
        for i in range(ci - 18, ci + 19):
            for j in range(cj - 18, cj + 19):
                if comp.get((i, j)) == main:
                    dd = math.hypot(i - ci, j - cj) * G
                    if best is None or dd < best: best = dd
        c = clear[ci][cj] if 0 <= ci < nx and 0 <= cj < nz else -1
        if best is None: bad.append(name)
        elif not name.endswith("seat") and not name.startswith("meet") and (best > 0.05): own.append((name, round(best, 2), round(c, 2)))
    print(f"R={R}: main area {sizes[main]*G*G:.1f} m2, islands {len(sizes)-1}; unreachable: {bad}; standing spots not free: {own}")
R = RS[0]
free = lambda i, j: 0 <= i < nx and 0 <= j < nz and walk[i][j] and clear[i][j] >= R
print("full map, 0.2 m cells, x right 0..12, z down -5..11.5")
for j in range(0, nz, 4):
    print(f"{Z0 + j*G:5.1f} " + "".join(" " if not walk[i][j] else ("." if clear[i][j] >= R else "#") for i in range(0, nx, 4)))
