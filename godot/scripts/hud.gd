class_name OfficeHud
extends CanvasLayer
## The thin layer over the office: name + connection at the top, who is busy, and a card for the
## animal you tapped. Kept quiet on purpose (ui-principles: clean, no anxiety, no duplicate entries).

signal closed

const INK := Color("2b2140")
const PAPER := Color(1, 0.98, 0.95, 0.94)

var _status: Label
var _dot: ColorRect
var _summary: Label
var _card: PanelContainer
var _card_title: Label
var _card_line: Label
var _top: MarginContainer
var _bottom: MarginContainer


func _ready() -> void:
	var root := Control.new()
	root.set_anchors_preset(Control.PRESET_FULL_RECT)
	root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(root)

	var top := MarginContainer.new()
	_top = top
	top.set_anchors_preset(Control.PRESET_TOP_WIDE)
	top.mouse_filter = Control.MOUSE_FILTER_IGNORE
	for side in ["left", "right"]:
		top.add_theme_constant_override("margin_" + side, 14)
	top.add_theme_constant_override("margin_top", 14)
	root.add_child(top)
	var bar := PanelContainer.new()
	bar.add_theme_stylebox_override("panel", _box(PAPER, 18))
	bar.mouse_filter = Control.MOUSE_FILTER_IGNORE
	top.add_child(bar)
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 10)
	bar.add_child(row)
	var title := _label("Kero Office", 19, INK)
	row.add_child(title)
	var gap := Control.new()
	gap.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(gap)
	_dot = ColorRect.new()
	_dot.custom_minimum_size = Vector2(9, 9)
	_dot.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_dot.color = Color("c9c2d6")
	row.add_child(_dot)
	_status = _label("连接中…", 14, Color("6b6080"))
	row.add_child(_status)

	var sum_wrap := MarginContainer.new()
	sum_wrap.set_anchors_preset(Control.PRESET_TOP_WIDE)
	sum_wrap.add_theme_constant_override("margin_top", 74)
	sum_wrap.add_theme_constant_override("margin_left", 22)
	sum_wrap.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.add_child(sum_wrap)
	_summary = _label("", 14, Color(1, 1, 1, 0.92))
	_summary.add_theme_color_override("font_outline_color", Color(0.12, 0.08, 0.16, 0.7))
	_summary.add_theme_constant_override("outline_size", 6)
	sum_wrap.add_child(_summary)

	var bottom := MarginContainer.new()
	_bottom = bottom
	bottom.set_anchors_preset(Control.PRESET_BOTTOM_WIDE)
	bottom.grow_vertical = Control.GROW_DIRECTION_BEGIN
	for side in ["left", "right", "bottom"]:
		bottom.add_theme_constant_override("margin_" + side, 14)
	bottom.mouse_filter = Control.MOUSE_FILTER_IGNORE
	root.add_child(bottom)
	_card = PanelContainer.new()
	_card.add_theme_stylebox_override("panel", _box(PAPER, 22))
	_card.visible = false
	_card.gui_input.connect(func(e: InputEvent) -> void:
		if (e is InputEventMouseButton or e is InputEventScreenTouch) and not e.pressed:
			closed.emit())
	bottom.add_child(_card)
	var col := VBoxContainer.new()
	col.add_theme_constant_override("separation", 6)
	_card.add_child(col)
	_card_title = _label("", 18, INK)
	col.add_child(_card_title)
	_card_line = _label("", 15, Color("4a4060"))
	_card_line.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	col.add_child(_card_line)
	get_viewport().size_changed.connect(_fit)
	_fit()


## Phone: full width. Wide screens: the bar and the card stay phone-sized, top left / bottom left.
func _fit() -> void:
	var w := get_viewport().get_visible_rect().size.x
	var right := maxf(14.0, w - 14.0 - 440.0)
	_top.add_theme_constant_override("margin_right", int(right))
	_bottom.add_theme_constant_override("margin_right", int(right))


func _box(c: Color, r: int) -> StyleBoxFlat:
	var s := StyleBoxFlat.new()
	s.bg_color = c
	s.set_corner_radius_all(r)
	s.content_margin_left = 16
	s.content_margin_right = 16
	s.content_margin_top = 11
	s.content_margin_bottom = 11
	s.shadow_color = Color(0.1, 0.05, 0.15, 0.18)
	s.shadow_size = 8
	s.shadow_offset = Vector2(0, 3)
	return s


func _label(t: String, size: int, c: Color) -> Label:
	var l := Label.new()
	l.text = t
	l.add_theme_font_size_override("font_size", size)
	l.add_theme_color_override("font_color", c)
	l.mouse_filter = Control.MOUSE_FILTER_IGNORE
	return l


func set_status(text: String, ok: bool) -> void:
	_status.text = text
	_dot.color = Color("6fcf7f") if ok else Color("ff8a7a")


func set_summary(working: int, waiting: int) -> void:
	var parts := PackedStringArray()
	if working:
		parts.append("%d 个在干活" % working)
	if waiting:
		parts.append("%d 个等你" % waiting)
	_summary.text = " · ".join(parts)


func show_card(title: String, line: String) -> void:
	_card.visible = title != ""
	_card_title.text = title
	_card_line.text = line
