class_name OfficeAnimal
extends Node3D
## One animal: its glb (public/live/characters/<animal>.glb, clips from scripts/blender/retarget.py),
## where it is headed, and the bubble over its head.

const CHAR_H := 1.25
const SPEED := 0.95
const WALK_RATE := 2.3 # the walk clip is a slow stroll
const LOOPS := ["idle", "walk", "sit_idle", "sit_talk", "standing_relax", "play_mobile_game", "sit"]

var team_id := ""
var index := 0
var display_name := ""
var mood := "idle"
var line := ""

var _anim: AnimationPlayer
var _model: Node3D
var _bubble: Label3D
var _shadow: MeshInstance3D
var _path := PackedVector2Array()
var _goal := {} # x, z, face, clip, lift, key, via
var _arrived := true
var _lift := 0.0
var _face := 0.0
var _clip := ""


func setup(id: String, i: int, animal: String, start: Array) -> void:
	team_id = id
	index = i
	name = id
	position = Vector3(start[0], 0, start[1])
	_face = start[2]
	rotation.y = _face
	var scene: PackedScene = load("res://assets/characters/%s.glb" % animal)
	if scene == null:
		push_warning("no model for %s" % animal)
		return
	_model = scene.instantiate()
	add_child(_model)
	var box := _aabb(_model, Transform3D.IDENTITY)
	var k := CHAR_H / maxf(box.size.y, 0.001)
	_model.scale = Vector3.ONE * k
	_model.position.y = -box.position.y * k
	_anim = _model.find_child("AnimationPlayer", true, false)
	if _anim:
		for lib_name in _anim.get_animation_library_list():
			var lib := _anim.get_animation_library(lib_name)
			for a in lib.get_animation_list():
				if a in LOOPS:
					lib.get_animation(a).loop_mode = Animation.LOOP_LINEAR
	_play("idle")

	_shadow = MeshInstance3D.new()
	var disc := CylinderMesh.new()
	disc.top_radius = 0.36
	disc.bottom_radius = 0.36
	disc.height = 0.002
	disc.radial_segments = 24
	var sm := StandardMaterial3D.new()
	sm.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	sm.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	sm.albedo_color = Color(0.1, 0.06, 0.08, 0.22)
	disc.material = sm
	_shadow.mesh = disc
	_shadow.top_level = true
	add_child(_shadow)

	_bubble = Label3D.new()
	_bubble.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	_bubble.no_depth_test = true
	_bubble.fixed_size = true
	_bubble.pixel_size = 0.0016
	_bubble.font_size = 30
	_bubble.outline_size = 14
	_bubble.position = Vector3(0, CHAR_H + 0.35, 0)
	_bubble.render_priority = 10
	_bubble.outline_render_priority = 9
	_bubble.visible = false
	add_child(_bubble)


func _aabb(n: Node, xf: Transform3D) -> AABB:
	var out := AABB()
	var first := true
	var t := xf
	if n is Node3D:
		t = xf * (n as Node3D).transform
	if n is MeshInstance3D and (n as MeshInstance3D).mesh:
		out = t * (n as MeshInstance3D).mesh.get_aabb()
		first = false
	for c in n.get_children():
		var b := _aabb(c, t)
		if b.size == Vector3.ZERO:
			continue
		out = b if first else out.merge(b)
		first = false
	return out


func head_position() -> Vector3:
	return global_position + Vector3(0, CHAR_H * 0.7, 0)


func set_bubble(text: String, color: Color) -> void:
	if not _bubble:
		return
	_bubble.visible = text != ""
	_bubble.text = text
	_bubble.modulate = color
	_bubble.outline_modulate = Color(0.12, 0.08, 0.16, 0.92)


func go(goal: Dictionary, nav: OfficeNav) -> void:
	if _goal.get("key", "") == goal.key:
		_goal = goal
		if _arrived:
			_play(goal.clip)
		return
	var leaving: Variant = _goal.get("via") if _arrived else null
	_goal = goal
	_arrived = false
	var from := Vector2(position.x, position.z)
	var to: Vector2 = goal.via if goal.has("via") else Vector2(goal.x, goal.z)
	var head := PackedVector2Array()
	if leaving != null:
		head.append(leaving)
		from = leaving
	var p := nav.find(from, to)
	if p.is_empty():
		p = PackedVector2Array([from, to])
	_path = head + p.slice(1)
	if goal.has("via"):
		_path.append(Vector2(goal.x, goal.z))


func _process(delta: float) -> void:
	if _shadow:
		_shadow.global_position = Vector3(position.x, 0.01, position.z)
	if _arrived:
		_lift = move_toward(_lift, _goal.get("lift", 0.0), delta * 1.5)
		position.y = _lift
		rotation.y = lerp_angle(rotation.y, _goal.get("face", rotation.y), minf(1.0, delta * 8.0))
		return
	_lift = move_toward(_lift, 0.0, delta * 1.5)
	position.y = _lift
	if _path.is_empty():
		_arrived = true
		_play(_goal.clip)
		return
	var here := Vector2(position.x, position.z)
	var next := _path[0]
	var step := SPEED * delta
	var d := here.distance_to(next)
	if d <= step:
		position.x = next.x
		position.z = next.y
		_path.remove_at(0)
		return
	var dir := (next - here) / d
	position.x += dir.x * step
	position.z += dir.y * step
	rotation.y = lerp_angle(rotation.y, atan2(dir.x, dir.y), minf(1.0, delta * 10.0))
	_play("walk", WALK_RATE)


func _play(clip: String, rate := 1.0) -> void:
	if not _anim:
		return
	if not _anim.has_animation(clip):
		clip = "idle"
	if clip == _clip:
		_anim.speed_scale = rate
		return
	_clip = clip
	_anim.speed_scale = rate
	_anim.play(clip, 0.25)
