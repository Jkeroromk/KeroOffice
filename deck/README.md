# KeroDeck — Kero Office on a Stream Deck

![preview](preview.png)

One key per animal, plus the Kero-Bridge runner and the office's weather. The animal's face is its mood (the same
emote sprites the office uses), the title is its speech bubble.

| Key | Shows | Press |
|---|---|---|
| 小动物 (×10) | face = mood: 干活 (blue ring) / 等你 (orange, "!") / 完成 / 空闲 / 睡觉 (grey) / 出错 (red); title = bubble | opens that animal in the **Kero Office desktop app** (0.4+, via `kerooffice://live?team=<id>`), or on the website when the app is not installed |
| Runner | 家里的 Claude Code, like the desktop orb: blue progress ring with step n/m, orange 等你回复, red 卡住了, green 做完, grey 空闲 / 已暂停 | issue when it waits for you, else the report; **hold 1 s** = 暂停 / 继续接任务 (the orb's button: the `PAUSE` file) |
| 天气 | Kero Office weather (sync broken = storm, a lot waiting = rain) + how many things wait on you | opens Kero Office (desktop app first, website otherwise) |

**Animated (1.2):** Runner running = a comet spins round the progress ring, 等你 = slow breathing glow, 卡住了 = a
short shake every few seconds; an idle animal sways now and then, one waiting for you hops; 天气 = rain falling, or a
light sweep across the sun. Calm states (空闲, 暂停, 没在线, 完成, 睡觉) stay still. Frames are baked PNGs
(`imgs/anim/`, `python deck/bake.py`) cycled with `setImage`, ≤ 10 fps per key, only for keys on the current page;
measured with 7 keys moving: ~0.2 % of one CPU core, ~14 images/s in total. `"animate": false` in `office.json` turns
it off. The Runner key's hold-1-s pause is the same switch as the orb's 暂停 and Kero Office's 任务 → 暂停.

A new 小动物 key takes the next animal not yet on that Stream Deck (蜜柚 → 墨白 → 豆豆 → 青柠 → 栗子 → 阿木 → 小橘 →
球球 → 团子 → 波波); change it in the key's settings. Suggested MK.2 layout (15 keys, all on one page):

| | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| row 1 | 蜜柚 | 墨白 | 豆豆 | 青柠 | 栗子 |
| row 2 | 阿木 | Runner | 天气 | 小橘 | 球球 |
| row 3 | ◀ (page back) | 团子 | 波波 | — | — |

小橘 / 球球 / 团子 / 波波 (task 029) show their emoji until their emote sprites exist; then drop
`public/live/sprites/<animal>-emotes.webp` in and re-run `python deck/bake.py` (Windows: uses Segoe UI Emoji for
the placeholders).

## How the data flows

```
Kero-Bridge runner ──status.py──▶ status.json ──▶ desktop orb
        │                              └──────────▶ KeroDeck Runner key (read every 2 s, works offline)
        └──office.py (signed POST)──▶ Kero Office /api/live/runner ──▶ 阿木 in the office (web + Tauri)
                                              /api/live/deck ◀── KeroDeck animal + 天气 keys (signed GET, every 20 s)
```

Both directions are signed with one secret, `KERO_DECK_SECRET` (HMAC-SHA256 of `<unix ts>.<body>`, headers
`x-hive-source: kero-deck`, `x-hive-timestamp`, `x-hive-signature`), like the office's other machine routes. The deck
route returns only moods and one-line bubbles; no mail content leaves the office through it.

## Setup (once)

1. **Kero Office (Vercel)**: add the env var `KERO_DECK_SECRET` = 64 random hex chars
   (`openssl rand -hex 32`, or PowerShell `-join ((1..32) | % { '{0:x2}' -f (Get-Random -Max 256) })`) and redeploy.
2. **The PC**: create `%LOCALAPPDATA%\KeroBridge\office.json` (the runner and the plugin share it):
   ```json
   { "url": "https://<your Kero Office domain>", "secret": "<the same KERO_DECK_SECRET>" }
   ```
   Check the runner side with `python tools\runner\office.py test` in the Kero-Bridge repo.
3. **Stream Deck**: double-click `KeroDeck.streamDeckPlugin` (or copy the `com.kero.deck.sdPlugin` folder into
   `%APPDATA%\Elgato\StreamDeck\Plugins\` and restart the Stream Deck app). Then drag the keys from the
   **Kero Office** category.

Without `office.json` the animal keys say 没设置; when the office cannot be reached they say 连不上 and ask again every
minute. The Runner key keeps working from the local `status.json` either way.

## Files

- `com.kero.deck.sdPlugin/bin/plugin.js` — the whole plugin, plain Node.js with no dependencies and no build step
  (it speaks Stream Deck's WebSocket protocol itself).
- `com.kero.deck.sdPlugin/ui/animal.html` — the 小动物 key's settings (which animal).
- `com.kero.deck.sdPlugin/imgs/` — baked by `python deck/bake.py` from `public/live/sprites/*-emotes.webp`; re-run it
  when the sprites or room colours change.
- Logs: Stream Deck writes the plugin's log to `%APPDATA%\Elgato\StreamDeck\logs\com.kero.deck*.log`.

## Pack

```
cd deck && python -c "import shutil; shutil.make_archive('KeroDeck', 'zip', '.', 'com.kero.deck.sdPlugin')" && move KeroDeck.zip KeroDeck.streamDeckPlugin
```
