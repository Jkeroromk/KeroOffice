class_name OfficeNav
extends RefCounted
## The office floor as a walk grid, from the plan Blender writes next to the bake
## (public/live/scenes/rooftop-office.json: obstacles, walkable areas, bounds), like components/live/nav.ts.
## Godot's AStarGrid2D does the search; the route is then string-pulled into straight lines.

const CELL := 0.1
const PAD := 0.21 # body radius (0.3) minus the cell the grid rounds out by

var grid := AStarGrid2D.new()
var origin := Vector2.ZERO
var size := Vector2i.ZERO


func _init(office: Dictionary) -> void:
	var b: Array = office.bounds
	origin = Vector2(b[0], b[1])
	size = Vector2i(ceili((b[2] - b[0]) / CELL), ceili((b[3] - b[1]) / CELL))
	grid.region = Rect2i(Vector2i.ZERO, size)
	grid.cell_size = Vector2.ONE
	grid.diagonal_mode = AStarGrid2D.DIAGONAL_MODE_ONLY_IF_NO_OBSTACLES
	grid.default_compute_heuristic = AStarGrid2D.HEURISTIC_OCTILE
	grid.default_estimate_heuristic = AStarGrid2D.HEURISTIC_OCTILE
	grid.update()
	var areas: Array[PackedVector2Array] = []
	for a in office.walkable:
		var poly := PackedVector2Array()
		for p in a:
			poly.append(Vector2(p[0], p[1]))
		areas.append(poly)
	if not areas.is_empty():
		for j in size.y:
			for i in size.x:
				var w := cell_centre(Vector2i(i, j))
				var inside := false
				for poly in areas:
					if Geometry2D.is_point_in_polygon(w, poly):
						inside = true
						break
				if not inside:
					grid.set_point_solid(Vector2i(i, j))
	for r in office.obstacles:
		var c0 := to_cell(Vector2(r[0] - PAD, r[1] - PAD))
		var c1 := to_cell(Vector2(r[2] + PAD, r[3] + PAD))
		grid.fill_solid_region(Rect2i(c0, c1 - c0 + Vector2i.ONE).intersection(grid.region))


func to_cell(p: Vector2) -> Vector2i:
	return Vector2i(clampi(floori((p.x - origin.x) / CELL), 0, size.x - 1), clampi(floori((p.y - origin.y) / CELL), 0, size.y - 1))


func cell_centre(c: Vector2i) -> Vector2:
	return origin + (Vector2(c) + Vector2(0.5, 0.5)) * CELL


func walkable(p: Vector2) -> bool:
	var c := Vector2i(floori((p.x - origin.x) / CELL), floori((p.y - origin.y) / CELL))
	return grid.is_in_boundsv(c) and not grid.is_point_solid(c)


## Nearest free cell to p (spots often stand right against furniture).
func _free_near(p: Vector2) -> Vector2i:
	var c := to_cell(p)
	if not grid.is_point_solid(c):
		return c
	for r in range(1, 8):
		for dj in range(-r, r + 1):
			for di in range(-r, r + 1):
				var n := c + Vector2i(di, dj)
				if grid.is_in_boundsv(n) and not grid.is_point_solid(n):
					return n
	return c


## World points from `from` to `to` (both x/z on the floor), or empty when there is no way.
func find(from: Vector2, to: Vector2) -> PackedVector2Array:
	var cells := grid.get_id_path(_free_near(from), _free_near(to))
	if cells.is_empty():
		return PackedVector2Array()
	var pts := PackedVector2Array()
	for c in cells:
		pts.append(cell_centre(c))
	pts[pts.size() - 1] = to
	# string-pull: keep only the corners we can't see past
	var out := PackedVector2Array([from])
	var i := 0
	while i < pts.size() - 1:
		var j := pts.size() - 1
		while j > i + 1 and not _clear(out[out.size() - 1], pts[j]):
			j -= 1
		out.append(pts[j])
		i = j
	if out.size() == 1:
		out.append(to)
	return out


func _clear(a: Vector2, b: Vector2) -> bool:
	var n := ceili(a.distance_to(b) / (CELL * 0.5))
	for k in range(1, n):
		if not walkable(a.lerp(b, float(k) / n)):
			return false
	return true
