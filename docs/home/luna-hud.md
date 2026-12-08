# Luna HUD（竖屏副屏）

`/hud` 是给竖屏副屏（1080×1920）常亮用的 Luna 画面：上面是 Luna 和她现在的状态，中间是你和 Luna 的对话，下面是天气、课、家里状态、ElevenLabs 额度。课来自 Kero Office 的课表，其余都由 Home Assistant 推过来。

## 打开

副屏上的浏览器登录 Kero Office，打开 `https://<你的域名>/hud`，按 F11 全屏。画面会按屏幕大小缩放，每几分钟整体挪几个像素防烧屏，凌晨 1–7 点 Luna 安静 10 分钟以上会自动调暗。

## 钥匙

用接课表时那把「家里的 Luna」钥匙（`kerohome_…`，在 日程 → 课表 → 接上家里的 Luna 生成）。这把钥匙只能读课表、往 HUD 推消息，别的都做不了。放进 HA 的 `secrets.yaml`：

```yaml
kero_home_auth: "Bearer kerohome_xxxxxxxx"
```

## HA：一个通用的 rest_command

`configuration.yaml`：

```yaml
rest_command:
  luna_hud:
    url: "https://<你的域名>/api/home/luna"
    method: POST
    headers:
      authorization: !secret kero_home_auth
    content_type: "application/json"
    payload: "{{ body | to_json }}"
```

在 Luna 听到你说话、自己开口、说完的地方各调一次：

```yaml
# 你说的话
- action: rest_command.luna_hud
  data: { body: { say: { who: me, text: "{{ trigger.sentence | default(heard) }}" } } }
# Luna 的回答（同一句还在往外说时，带同一个 ref 再发，画面会更新这一行）
- action: rest_command.luna_hud
  data: { body: { say: { who: luna, text: "{{ answer }}", ref: "{{ answer_id }}" } } }
# 说完
- action: rest_command.luna_hud
  data: { body: { status: idle } }
```

`status` 可以是 `idle`（待命）、`listening`（在听）、`thinking`（在想）、`speaking`（正在回答）。发 `say` 时不带 status，会自动算：你说的 → 在想，Luna 说的 → 正在回答。忘了发 idle 也没关系，2 分钟后自动回到待命。

## HA：每 5 分钟推一次家里状态

```yaml
automation:
  - alias: Luna HUD 家里状态
    triggers: [{ trigger: time_pattern, minutes: "/5" }]
    actions:
      - action: rest_command.luna_hud
        data:
          body:
            home:
              lights: "{{ states.light | selectattr('state','eq','on') | map(attribute='name') | list }}"
              openings: "{{ states.binary_sensor | selectattr('attributes.device_class','in',['door','window','opening']) | selectattr('state','eq','on') | map(attribute='name') | list }}"
              leaks: "{{ states.binary_sensor | selectattr('attributes.device_class','eq','moisture') | selectattr('state','eq','on') | map(attribute='name') | list }}"
              lowBattery: >-
                {% set ns = namespace(l=[]) %}
                {% for s in states.sensor | selectattr('attributes.device_class','eq','battery') %}
                  {% if s.state | is_number and s.state | float < 20 %}{% set ns.l = ns.l + [{'name': s.name, 'pct': s.state | float}] %}{% endif %}
                {% endfor %}{{ ns.l }}
            weather:
              temp: "{{ state_attr('weather.home','temperature') }}"
              text: "{{ states('weather.home') }}"
              place: NYC
            voice:
              used: "{{ states('sensor.elevenlabs_used') }}"
              limit: "{{ state_attr('sensor.elevenlabs_used','character_limit') }}"
              resetAt: "{{ state_attr('sensor.elevenlabs_used','next_character_count_reset_unix') }}"
```

ElevenLabs 额度可以用一个 REST 传感器读（`xi-api-key` 也放 secrets）：

```yaml
sensor:
  - platform: rest
    name: elevenlabs_used
    resource: https://api.elevenlabs.io/v1/user/subscription
    headers: { xi-api-key: !secret elevenlabs_key }
    value_template: "{{ value_json.character_count }}"
    json_attributes_path: "$"
    json_attributes: [character_limit, next_character_count_reset_unix]
    scan_interval: 900
```

每一部分都可以单独发，没发的部分保持上一次的值。
