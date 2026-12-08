extends SceneTree
## Copies what the Godot client needs from the web app's public/live/ into res://assets/, and turns the
## baked rooftop (office.kom + office-*.col, written by scripts/blender/bake_export.py) into one Godot mesh.
##
##   godot --headless --path godot --script res://tools/sync_assets.gd
##   godot --headless --path godot --import          # then let Godot import the copied files
##
## Nothing here is checked in (godot/.gitignore): public/live/ stays the one copy of the art.

const SRC := "res://../public/live"
const DST := "res://assets"
const DAYPARTS := ["morning", "dusk", "night"]


func _init() -> void:
	var src := ProjectSettings.globalize_path(SRC).simplify_path()
	var dst := ProjectSettings.globalize_path(DST)
	if not DirAccess.dir_exists_absolute(src):
		push_error("public/live not found at %s" % src)
		quit(1)
		return
	for d in ["characters", "office"]:
		DirAccess.make_dir_recursive_absolute(dst.path_join(d))
	for f in DirAccess.get_files_at(src.path_join("characters")):
		if f.ends_with(".glb"):
			_copy(src.path_join("characters").path_join(f), dst.path_join("characters").path_join(f))
	_copy(src.path_join("scenes/rooftop-office.json"), dst.path_join("office/rooftop-office.json"))
	for p in DAYPARTS:
		# the 2k lightmaps: the 4k ones are for big desktop screens and phones can't spare the memory
		_copy(src.path_join("scenes/office-%s-lm-2k.webp" % p), dst.path_join("office/lm-%s.webp" % p))
	var t0 := Time.get_ticks_msec()
	var mesh := _build_office(src.path_join("scenes"))
	if mesh == null:
		quit(1)
		return
	var err := ResourceSaver.save(mesh, DST.path_join("office/office.res"), ResourceSaver.FLAG_COMPRESS)
	print("office mesh: %s in %d ms" % [error_string(err), Time.get_ticks_msec() - t0])
	quit(0 if err == OK else 1)


func _copy(from: String, to: String) -> void:
	var err := DirAccess.copy_absolute(from, to)
	print("%s %s" % ["copied" if err == OK else "FAILED " + error_string(err), to.get_file()])


## office.kom: "KOM1", u32 header length, JSON header, then (each block padded to 4 bytes)
## u16 positions (verts + glassVerts, normalised to the header's min..max), u8 tile id per vert,
## u32 indices, u32 glass indices, u16 lightmap uv per vert (65535 = no lightmap).
## office-<daypart>.col: u8 rgb per vert, the Cycles light for verts without a lightmap.
func _build_office(dir: String) -> ArrayMesh:
	var buf := FileAccess.get_file_as_bytes(dir.path_join("office.kom"))
	if buf.size() < 8 or buf.slice(0, 4).get_string_from_ascii() != "KOM1":
		push_error("office.kom missing or not KOM1")
		return null
	var hl := buf.decode_u32(4)
	var head: Dictionary = JSON.parse_string(buf.slice(8, 8 + hl).get_string_from_utf8())
	var nv: int = head.verts
	var ng: int = head.glassVerts
	var lo := Vector3(head.min[0], head.min[1], head.min[2])
	var span := Vector3(head.max[0], head.max[1], head.max[2]) - lo
	var o := 8 + hl
	var pos_at := o
	o += (nv + ng) * 6
	o += (4 - ((nv + ng) * 6) % 4) % 4
	var tile_at := o
	o += nv + (4 - nv % 4) % 4
	var idx := buf.slice(o, o + int(head.tris) * 12).to_int32_array()
	o += int(head.tris) * 12
	var gidx := buf.slice(o, o + int(head.glassTris) * 12).to_int32_array()
	o += int(head.glassTris) * 12
	var has_lm: bool = int(head.get("lm", 0)) > 0
	var luv_at := o

	var verts := PackedVector3Array()
	verts.resize(nv)
	var extra := PackedFloat32Array() # CUSTOM1: lightmap u, v, tile id
	extra.resize(nv * 3)
	var k := 1.0 / 65535.0
	for i in nv:
		var p := pos_at + i * 6
		verts[i] = lo + Vector3(buf.decode_u16(p) * k, buf.decode_u16(p + 2) * k, buf.decode_u16(p + 4) * k) * span
		if has_lm:
			extra[i * 3] = buf.decode_u16(luv_at + i * 4) * k
			extra[i * 3 + 1] = buf.decode_u16(luv_at + i * 4 + 2) * k
		else:
			extra[i * 3] = 1.0
			extra[i * 3 + 1] = 1.0
		extra[i * 3 + 2] = buf[tile_at + i]

	var arrays := []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = verts
	arrays[Mesh.ARRAY_INDEX] = idx
	arrays[Mesh.ARRAY_CUSTOM1] = extra
	# The three colour sets (morning, dusk, night) as one CUSTOM0 RGB_FLOAT: each float holds a vertex's
	# rgb bytes under a fixed 0x3F top byte (a plain float, never NaN), unpacked with floatBitsToUint in
	# shaders/roof.gdshader. RGBA8 custom arrays came out red-only on the GL Compatibility renderer.
	var packed := PackedByteArray()
	packed.resize(nv * 12)
	for d in DAYPARTS.size():
		var col := FileAccess.get_file_as_bytes(dir.path_join("office-%s.col" % DAYPARTS[d]))
		for i in nv:
			var at := i * 12 + d * 4
			packed[at] = col[i * 3]
			packed[at + 1] = col[i * 3 + 1]
			packed[at + 2] = col[i * 3 + 2]
			packed[at + 3] = 0x3F
	arrays[Mesh.ARRAY_CUSTOM0] = packed.to_float32_array()
	var fmt := (Mesh.ARRAY_CUSTOM_RGB_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM0_SHIFT) \
		| (Mesh.ARRAY_CUSTOM_RGB_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM1_SHIFT)
	var mesh := ArrayMesh.new()
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays, [], {}, fmt)
	mesh.surface_set_name(0, "roof")

	if ng > 0:
		var g := PackedVector3Array()
		g.resize(ng)
		for i in ng:
			var p := pos_at + (nv + i) * 6
			g[i] = lo + Vector3(buf.decode_u16(p) * k, buf.decode_u16(p + 2) * k, buf.decode_u16(p + 4) * k) * span
		var ga := []
		ga.resize(Mesh.ARRAY_MAX)
		ga[Mesh.ARRAY_VERTEX] = g
		ga[Mesh.ARRAY_INDEX] = gidx
		mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, ga)
		mesh.surface_set_name(1, "glass")
	mesh.set_meta("tiles", head.get("tiles", {}))
	return mesh
