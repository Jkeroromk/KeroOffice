import json, sys, math, heapq
d = json.load(open(sys.argv[1])); S = d["spots"]; OB = d["obstacles"]; W = d["walkable"]
G = 0.05; R = 0.3; X0, Z0, X1, Z1 = d["bounds"]; nx = int((X1 - X0) / G) + 1; nz = int((Z1 - Z0) / G) + 1
def inpoly(x, z, poly):
    c = False
    for i in range(len(poly)):
        (ax, az), (bx, bz) = poly[i], poly[i - 1]
        if (az > z) != (bz > z) and x < (bx - ax) * (z - az) / (bz - az) + ax: c = not c
    return c
def dr(x, z, r): return math.hypot(max(r[0] - x, 0, x - r[2]), max(r[1] - z, 0, z - r[3]))
clear = [[(min(dr(X0 + i * G, Z0 + j * G, r) for r in OB) if any(inpoly(X0 + i * G, Z0 + j * G, p) for p in W) else 0) for j in range(nz)] for i in range(nx)]
free = lambda i, j: 0 <= i < nx and 0 <= j < nz and clear[i][j] >= R
def cell(x, z): return int(round((x - X0) / G)), int(round((z - Z0) / G))
def near(x, z):
    ci, cj = cell(x, z); best = None
    for i in range(ci - 20, ci + 21):
        for j in range(cj - 20, cj + 21):
            if free(i, j):
                dd = (i - ci) ** 2 + (j - cj) ** 2
                if best is None or dd < best[0]: best = (dd, i, j)
    return best[1], best[2]
def astar(a, b):
    s, t = near(*a), near(*b); pq = [(0, s)]; g = {s: 0}; par = {}
    while pq:
        f, c = heapq.heappop(pq)
        if c == t: break
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                n = (c[0] + di, c[1] + dj)
                if (di or dj) and free(*n) and free(c[0] + di, c[1]) and free(c[0], c[1] + dj):
                    ng = g[c] + math.hypot(di, dj) * (1 + 0.6 * max(0, 0.5 - clear[n[0]][n[1]]))   # prefer the middle of aisles
                    if ng < g.get(n, 1e9):
                        g[n] = ng; par[n] = c; heapq.heappush(pq, (ng + math.hypot(n[0] - t[0], n[1] - t[1]), n))
    p = [t]
    while p[-1] != s: p.append(par[p[-1]])
    p = p[::-1]
    def los(u, v):
        n = int(max(abs(u[0] - v[0]), abs(u[1] - v[1]))) + 1
        return all(clear[round(u[0] + (v[0] - u[0]) * k / n)][round(u[1] + (v[1] - u[1]) * k / n)] >= R + 0.08 for k in range(n + 1))
    out = [p[0]]; i = 0
    while i < len(p) - 1:
        j = len(p) - 1
        while j > i + 1 and not los(p[i], p[j]): j -= 1
        out.append(p[j]); i = j
    pts = [list(a)] + [[round(X0 + i * G, 2), round(Z0 + j * G, 2)] for i, j in out] + [list(b)]
    return pts, round(min(clear[i][j] for i, j in p), 2), round(sum(math.hypot(pts[k+1][0]-pts[k][0], pts[k+1][1]-pts[k][1]) for k in range(len(pts)-1)), 1)
dk = S["desks"]; L = S["lounge"]; M = S["meetSeats"]
routes = {"owl": (dk[4]["wave"], L[9]), "frog": (S["inbox"], M[6]), "beaver": (L[14], L[12]), "squirrel": (L[7], L[0])}
out = {}
for n, (a, b) in routes.items():
    pts, mc, ln = astar(a[:2], b[:2]); out[n] = pts; print(n, "len", ln, "min clearance", mc, "waypoints", len(pts))
out["_spots"] = {"bee": dk[0]["seat"], "bichon": L[1]}
json.dump(out, open("paths.json", "w"))
