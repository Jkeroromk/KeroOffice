class_name LiveFeed
extends Node
## Where the animals' moods come from.
##
## Connected: GET <url>/api/live/deck every POLL seconds, signed like the KeroDeck Stream Deck plugin
## (HMAC-SHA256 of "<unix seconds>." with KERO_DECK_SECRET, source "kero-deck"; lib/mail/signature.ts).
## That route is read-only and already reports each animal's mood from the real events
## (working / waiting / done / idle / sleeping / error), so the backend needs no change.
##
## Not configured: a demo script that walks the animals through the same moods.
##
## Settings (first found wins):
##   env KERO_URL + KERO_DECK_SECRET   (desktop, CI)
##   user://kero.cfg  [server] url=..., deck_secret=...   (phone: written by the settings sheet later)

signal updated(teams: Array, source: String)
signal failed(reason: String)

const POLL := 20.0

var url := ""
var secret := ""
var demo := true
var _http: HTTPRequest
var _timer: Timer
var _demo_step := 0


func _ready() -> void:
	_load_settings()
	demo = url == "" or secret.length() < 32 or "--demo" in OS.get_cmdline_user_args()
	_timer = Timer.new()
	_timer.wait_time = 45.0 if demo else POLL
	_timer.autostart = true
	_timer.timeout.connect(poll)
	add_child(_timer)
	if not demo:
		_http = HTTPRequest.new()
		_http.timeout = 15
		_http.request_completed.connect(_on_done)
		add_child(_http)
	poll.call_deferred()


func _load_settings() -> void:
	url = OS.get_environment("KERO_URL")
	secret = OS.get_environment("KERO_DECK_SECRET")
	var cfg := ConfigFile.new()
	if (url == "" or secret == "") and cfg.load("user://kero.cfg") == OK:
		url = cfg.get_value("server", "url", url)
		secret = cfg.get_value("server", "deck_secret", secret)
	url = url.strip_edges().trim_suffix("/")
	secret = secret.strip_edges()


func poll() -> void:
	if demo:
		updated.emit(_demo_teams(), "demo")
		_demo_step += 1
		return
	if _http.get_http_client_status() != HTTPClient.STATUS_DISCONNECTED:
		return
	var ts := str(int(Time.get_unix_time_from_system()))
	var hmac := HMACContext.new()
	hmac.start(HashingContext.HASH_SHA256, secret.to_utf8_buffer())
	hmac.update(("%s." % ts).to_utf8_buffer())
	var sig := hmac.finish().hex_encode()
	var headers := PackedStringArray([
		"x-kero-source: kero-deck",
		"x-kero-timestamp: " + ts,
		"x-kero-signature: " + sig,
		"accept: application/json",
	])
	var err := _http.request(url + "/api/live/deck", headers)
	if err != OK:
		failed.emit("request: " + error_string(err))


func _on_done(result: int, code: int, _headers: PackedStringArray, body: PackedByteArray) -> void:
	if result != HTTPRequest.RESULT_SUCCESS:
		failed.emit("连不上（%d）" % result)
		return
	if code != 200:
		failed.emit("服务器 %d" % code)
		return
	var data: Variant = JSON.parse_string(body.get_string_from_utf8())
	if typeof(data) != TYPE_DICTIONARY or not data.has("teams"):
		failed.emit("看不懂的回复")
		return
	updated.emit(data.teams, "live")


## Same shape as /api/live/deck's teams. Moods rotate every 45 s so every state shows up.
func _demo_teams() -> Array:
	var lines := {
		"working": "在做：整理今天的邮件",
		"waiting": "等你：回复草稿要你看一眼",
		"done": "做完：周报已经发到收件台",
		"idle": "没什么事，在休息区",
		"sleeping": "下班了",
		"error": "卡住：NAS 连不上",
	}
	var cycle := ["working", "waiting", "working", "idle", "done", "working", "idle", "sleeping", "working", "error"]
	var out := []
	for i in OfficeTeams.ALL.size():
		var t: Dictionary = OfficeTeams.ALL[i]
		var mood: String = cycle[(i + _demo_step * 3) % cycle.size()] if _demo_step > 0 else cycle[i % cycle.size()]
		out.append({
			"id": t.id, "char": t.char, "animal": t.animal, "name": t.name,
			"mood": mood, "line": lines[mood], "pending": 1 if mood == "waiting" else 0,
		})
	return out
