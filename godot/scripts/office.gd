extends Node3D
## Kero Office in Godot: the baked rooftop, the Blender camera, ten animals on the floor plan,
## moods from LiveFeed. Phone first (portrait), works landscape on desktop too.
##
## Extra args after `--`:  --demo   --shot=<png> [--after=<s>] [--focus=<team id>]

const DESK_SIT_FALLBACK := 0.39
# Same look as components/live/baked.ts LIGHT (hemisphere + key), tuned for Godot's light units.
const LIGHT := {
	"day": {"sky": Color("fff0d6"), "ground": Color("d9b488"), "key": Color("ffdc9c"), "edge": Color("f6e2bd"), "amb": 0.85, "sun": 1.1},
	"dusk": {"sky": Color("e6b4d0"), "ground": Color("c98a66"), "key": Color("ffb48a"), "edge": Color("8f7fb0"), "amb": 0.8, "sun": 0.9},
	"night": {"sky": Color("5a6ab0"), "ground": Color("b07850"), "key": Color("ffb070"), "edge": Color("141a3c"), "amb": 0.6, "sun": 0.75},
}
const SKY := {
	"day": [Color("a9d3ee"), Color("fbe3c4")],
	"dusk": [Color("4b3f7e"), Color("f0a07c")],
	"night": [Color("0d1230"), Color("2c2b5c")],
}
const IMAGE := {"day": 0, "dusk": 1, "night": 2} # colour set / lightmap: morning, dusk, night
const LM := ["morning", "dusk", "night"]
const ZOOM_MIN := 0.8
const ZOOM_MAX := 6.0

var office: Dictionary
var nav: OfficeNav
var animals: Array[OfficeAnimal] = []
var by_id: Dictionary = {}
var moods: Dictionary = {}
var daypart := "day"

var _cam: Camera3D
var _target := Vector3.ZERO
var _offset := Vector3.ZERO
var _right := Vector3.ZERO
var _up := Vector3.ZERO
var _cx := 0.0
var _cy := 0.0
var _zm := 1.0
var _rest := Vector2.ZERO
var _roof_mat: ShaderMaterial
var _env: Environment
var _sun: DirectionalLight3D
var _hud: OfficeHud
var _live: LiveFeed
var _touches := {}
var _drag_moved := false
var _pinch_d := 0.0
var _selected := ""
var _lounge_taken := {}


func _ready() -> void:
	office = JSON.parse_string(FileAccess.get_file_as_string("res://assets/office/rooftop-office.json"))
	if office == null:
		push_error("assets missing: run tools/sync_assets.gd first (see godot/README.md)")
		return
	nav = OfficeNav.new(office)
	daypart = _daypart_now()
	_build_sky()
	_build_world()
	_build_camera()
	_spawn_animals()
	_hud = OfficeHud.new()
	add_child(_hud)
	_hud.closed.connect(func() -> void: _select(""))
	_live = LiveFeed.new()
	add_child(_live)
	_live.updated.connect(_on_live)
	_live.failed.connect(func(r: String) -> void: _hud.set_status(r, false))
	get_viewport().size_changed.connect(_apply_view)
	_apply_view()
	_shot_mode()


# ── world ──

func _build_world() -> void:
	var L: Dictionary = LIGHT[daypart]
	var mesh: ArrayMesh = load("res://assets/office/office.res")
	var roof := MeshInstance3D.new()
	roof.mesh = mesh
	roof.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	roof.extra_cull_margin = 1000.0
	_roof_mat = ShaderMaterial.new()
	_roof_mat.shader = load("res://shaders/roof.gdshader")
	var tiles: Dictionary = mesh.get_meta("tiles", {})
	# plain Arrays: the compatibility renderer drops Packed*Array uniforms for vec3[] / vec4[]
	var dims: Array[Vector4] = []
	var c1: Array[Vector3] = []
	var c2: Array[Vector3] = []
	var seam: Array[Vector3] = []
	var mean: Array[Vector3] = []
	for i in [1, 2, 3]:
		var t: Dictionary = tiles.get(str(i), {})
		dims.append(Vector4(t.get("w", 1.0), t.get("h", 1.0), t.get("m", 0.0), t.get("off", 0.0)))
		for pair in [[c1, "c1"], [c2, "c2"], [seam, "seam"], [mean, "mean"]]:
			var v: Array = t.get(pair[1], [1, 1, 1])
			(pair[0] as Array).append(Vector3(v[0], v[1], v[2]))
	_roof_mat.set_shader_parameter("dims", dims)
	_roof_mat.set_shader_parameter("c1", c1)
	_roof_mat.set_shader_parameter("c2", c2)
	_roof_mat.set_shader_parameter("seam", seam)
	_roof_mat.set_shader_parameter("mean", mean)
	var lm: Texture2D = load("res://assets/office/lm-%s.webp" % LM[IMAGE[daypart]])
	_roof_mat.set_shader_parameter("lm_a", lm)
	_roof_mat.set_shader_parameter("lm_b", lm)
	_roof_mat.set_shader_parameter("lm_on", 1.0 if lm and not "--nolm" in OS.get_cmdline_user_args() else 0.0)
	_roof_mat.set_shader_parameter("set_a", IMAGE[daypart])
	_roof_mat.set_shader_parameter("set_b", IMAGE[daypart])
	roof.set_surface_override_material(0, _roof_mat)
	if mesh.get_surface_count() > 1:
		var glass := StandardMaterial3D.new()
		glass.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		glass.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
		glass.cull_mode = BaseMaterial3D.CULL_DISABLED
		glass.albedo_color = Color(Color("b9b0ee"), 0.16)
		roof.set_surface_override_material(1, glass)
	add_child(roof)

	_env = Environment.new()
	_env.background_mode = Environment.BG_CANVAS # the sky gradient below (_build_sky)
	_env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	_env.ambient_light_color = (L.sky as Color).lerp(L.ground, 0.35)
	_env.ambient_light_energy = L.amb
	_env.tonemap_mode = Environment.TONE_MAPPER_LINEAR
	var we := WorldEnvironment.new()
	we.environment = _env
	add_child(we)
	_sun = DirectionalLight3D.new()
	_sun.light_color = L.key
	_sun.light_energy = L.sun
	_sun.rotation = Vector3(deg_to_rad(-55), deg_to_rad(35), 0)
	add_child(_sun)


## An orthographic camera sees the same sky everywhere, so the sky is a 2D gradient behind the 3D view.
func _build_sky() -> void:
	var c: Array = SKY[daypart]
	var g := Gradient.new()
	g.set_color(0, c[0])
	g.set_color(1, c[1])
	var tex := GradientTexture2D.new()
	tex.gradient = g
	tex.fill_from = Vector2(0, 0)
	tex.fill_to = Vector2(0, 1)
	tex.width = 4
	tex.height = 256
	var layer := CanvasLayer.new()
	layer.layer = -1
	var rect := TextureRect.new()
	rect.texture = tex
	rect.stretch_mode = TextureRect.STRETCH_SCALE
	rect.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	rect.set_anchors_preset(Control.PRESET_FULL_RECT)
	rect.mouse_filter = Control.MOUSE_FILTER_IGNORE
	layer.add_child(rect)
	add_child(layer)


func _daypart_now() -> String:
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--daypart="):
			return a.get_slice("=", 1)
	var h: int = Time.get_datetime_dict_from_system().hour
	if h >= 6 and h < 17:
		return "day"
	if h >= 17 and h < 20:
		return "dusk"
	return "night"


# ── camera: the Blender one (rooftop-office.json camera), orthographic ──

func _build_camera() -> void:
	var c: Dictionary = office.camera
	_target = Vector3(c.target[0], c.target[1], c.target[2])
	_offset = Vector3(c.offset[0], c.offset[1], c.offset[2])
	_cam = Camera3D.new()
	_cam.projection = Camera3D.PROJECTION_ORTHOGONAL
	_cam.keep_aspect = Camera3D.KEEP_WIDTH
	_cam.near = 1.0
	_cam.far = 400.0
	add_child(_cam)
	_cam.look_at_from_position(_target + _offset, _target)
	_right = _cam.global_transform.basis.x
	_up = _cam.global_transform.basis.y


func _half_width() -> float:
	var vs := get_viewport().get_visible_rect().size
	var a := vs.x / maxf(vs.y, 1.0)
	var W: float = office.camera.ortho_scale
	var HH := W * 9.0 / 16.0
	var phone: Dictionary = office.camera.get("phone", {})
	var min_half: float = phone.width / 2.0 if phone else W / 2.0 * 0.62
	return W / 2.0 if a >= 16.0 / 9.0 else maxf(HH / 2.0 * a, min_half)


func _apply_view() -> void:
	if not _cam:
		return
	var vs := get_viewport().get_visible_rect().size
	var a := vs.x / maxf(vs.y, 1.0)
	var W: float = office.camera.ortho_scale
	var HH := W * 9.0 / 16.0
	var phone: Dictionary = office.camera.get("phone", {})
	_rest = Vector2.ZERO
	if phone and HH / 2.0 * a < phone.width / 2.0:
		var d := Vector3(phone.target[0], phone.target[1], phone.target[2]) - _target
		_rest = Vector2(d.dot(_right), d.dot(_up))
	_cam.size = 2.0 * _half_width() / _zm
	var centre := _target + _right * (_rest.x + _cx) + _up * (_rest.y + _cy)
	_cam.global_position = centre + _offset


# ── animals ──

func _spawn_animals() -> void:
	var lounge: Array = office.spots.lounge
	for i in OfficeTeams.ALL.size():
		var t: Dictionary = OfficeTeams.ALL[i]
		var a := OfficeAnimal.new()
		add_child(a)
		a.display_name = "%s · %s" % [t.char, t.name]
		a.setup(t.id, i, t.animal, lounge[(i * 2 + 1) % lounge.size()])
		animals.append(a)
		by_id[t.id] = a


func _desk(i: int) -> Dictionary:
	var td: Array = office.teamDesks
	return office.spots.desks[int(td[i % td.size()])]


func _goal_for(a: OfficeAnimal) -> Dictionary:
	var S: Dictionary = office.spots
	var sit_y: float = S.get("deskSitY", DESK_SIT_FALLBACK)
	var d := _desk(a.index)
	var via := Vector2(d.wave[0], d.wave[1])
	match a.mood:
		"working", "done":
			return {"x": d.seat[0], "z": d.seat[1], "face": d.seat[2], "clip": "sit_idle", "lift": sit_y, "key": "d%d" % a.index, "via": via}
		"waiting", "error":
			# waiting on Jason: at its desk, talking and gesturing instead of quietly working
			return {"x": d.seat[0], "z": d.seat[1], "face": d.seat[2], "clip": "sit_talk", "lift": sit_y, "key": "d%d" % a.index, "via": via}
	# idle / sleeping: the lounge, one spot each
	var lounge: Array = S.lounge
	var key := ""
	for k in _lounge_taken:
		if _lounge_taken[k] == a.team_id:
			key = k
	if key == "":
		for n in lounge.size():
			var j := (a.index * 2 + 1 + n) % lounge.size()
			if not _lounge_taken.has("l%d" % j):
				key = "l%d" % j
				_lounge_taken[key] = a.team_id
				break
	var s: Array = lounge[int(key.substr(1))] if key != "" else lounge[a.index % lounge.size()]
	var clip: String = "idle" if a.mood == "sleeping" else ["standing_relax", "play_mobile_game", "idle"][a.index % 3]
	return {"x": s[0], "z": s[1], "face": s[2], "clip": clip, "lift": 0.0, "key": key}


func _on_live(teams: Array, source: String) -> void:
	var working := 0
	var waiting := 0
	for t in teams:
		var a: OfficeAnimal = by_id.get(t.get("id", ""))
		if a == null:
			continue
		var mood: String = t.get("mood", "idle")
		a.line = t.get("line", "")
		a.display_name = "%s · %s" % [t.get("char", ""), t.get("name", "")]
		if mood in ["working", "done"]:
			working += 1
		if mood in ["waiting", "error"]:
			waiting += 1
		if mood in ["working", "done", "waiting", "error"]:
			for k in _lounge_taken.keys():
				if _lounge_taken[k] == a.team_id:
					_lounge_taken.erase(k)
		a.mood = mood
		match mood:
			"waiting": a.set_bubble("等你", Color("ffd34d"))
			"error": a.set_bubble("卡住", Color("ff7a6b"))
			"done": a.set_bubble("做完", Color("8be38b"))
			"sleeping": a.set_bubble("zZ", Color("b9c8ff"))
			_: a.set_bubble("", Color.WHITE)
		a.go(_goal_for(a), nav)
	var clock := Time.get_time_string_from_system().substr(0, 5)
	_hud.set_status(("演示数据" if source == "demo" else "已连接 · " + clock), true)
	_hud.set_summary(working, waiting)
	if _selected != "":
		_select(_selected)


# ── input: drag to pan, pinch / wheel to zoom, tap an animal ──

func _unhandled_input(e: InputEvent) -> void:
	if e is InputEventScreenTouch:
		if e.pressed:
			_touches[e.index] = e.position
			_drag_moved = _drag_moved and _touches.size() > 1
			if _touches.size() == 2:
				_pinch_d = _touches.values()[0].distance_to(_touches.values()[1])
		else:
			_touches.erase(e.index)
			if _touches.is_empty():
				if not _drag_moved:
					_tap(e.position)
				_drag_moved = false
	elif e is InputEventScreenDrag:
		_touches[e.index] = e.position
		if _touches.size() == 1:
			if e.relative.length() > 2.0 or _drag_moved:
				_drag_moved = true
				_pan(e.relative)
		elif _touches.size() == 2:
			_drag_moved = true
			var d: float = _touches.values()[0].distance_to(_touches.values()[1])
			if _pinch_d > 0.0:
				_zoom(d / _pinch_d)
			_pinch_d = d
	elif e is InputEventMagnifyGesture:
		_zoom(e.factor)
	elif e is InputEventMouseButton and e.pressed:
		if e.button_index == MOUSE_BUTTON_WHEEL_UP:
			_zoom(1.1)
		elif e.button_index == MOUSE_BUTTON_WHEEL_DOWN:
			_zoom(1.0 / 1.1)


func _pan(rel: Vector2) -> void:
	var vs := get_viewport().get_visible_rect().size
	var mpp := 2.0 * _half_width() / _zm / vs.x
	var W: float = office.camera.ortho_scale
	_cx = clampf(_cx - rel.x * mpp, -W / 2.0, W / 2.0)
	_cy = clampf(_cy + rel.y * mpp, -W / 3.0, W / 3.0)
	_apply_view()


func _zoom(f: float) -> void:
	_zm = clampf(_zm * f, ZOOM_MIN, ZOOM_MAX)
	_apply_view()


func _tap(p: Vector2) -> void:
	var best := ""
	var best_d := 48.0
	for a in animals:
		var s := _cam.unproject_position(a.head_position())
		var d := s.distance_to(p)
		if d < best_d:
			best_d = d
			best = a.team_id
	_select(best)


func _select(id: String) -> void:
	_selected = id
	var a: OfficeAnimal = by_id.get(id)
	if a == null:
		_hud.show_card("", "")
		return
	_hud.show_card(a.display_name, a.line if a.line != "" else "没什么事")


# ── screenshots for CI / PRs: --shot=<png> --after=<s> --focus=<id> ──

func _shot_mode() -> void:
	var shot := ""
	var after := 10.0
	var focus := ""
	for a in OS.get_cmdline_user_args():
		if a.begins_with("--shot="):
			shot = a.get_slice("=", 1)
		elif a.begins_with("--after="):
			after = float(a.get_slice("=", 1))
		elif a.begins_with("--focus="):
			focus = a.get_slice("=", 1)
		elif a.begins_with("--zoom="):
			_zm = float(a.get_slice("=", 1))
			_apply_view()
	if shot == "":
		return
	await get_tree().create_timer(after).timeout
	if focus != "":
		_select(focus)
	await RenderingServer.frame_post_draw
	await RenderingServer.frame_post_draw
	var img := get_viewport().get_texture().get_image()
	var err := img.save_png(shot)
	print("shot %s: %s" % [shot, error_string(err)])
	get_tree().quit(0 if err == OK else 1)
