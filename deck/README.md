# KeroDeck — Kero Office on a Stream Deck

![preview](preview.png)

One key per animal, plus the office's weather. The animal's face is its mood (the same
emote sprites the office uses), the title is its speech bubble.

| Key | Shows | Press |
|---|---|---|
| 小动物 (×10) | face = mood, from the office's real events (1.4): 干活 (blue ring) / 等你 (orange, "!") / 做完 (green, a few minutes) / 卡住·出错 (red, up to 2 h) / 空闲 / 睡觉 (grey); title = bubble, or what the event was + how long ago (`12分前`) | opens that animal in the **Kero Office desktop app** (0.4+, via `kerooffice://live?team=<id>`), or on the website when the app is not installed |
| 天气 | Kero Office weather (sync broken = storm, a lot waiting = rain) + how many things wait on you | opens Kero Office (desktop app first, website otherwise) |

**Animated (1.2):** an idle animal sways now and then, one waiting for you hops; 天气 = rain falling, or a light sweep
across the sun. The other faces (干活, 做完, 卡住, 睡觉) stay still. Frames are baked PNGs
(`imgs/anim/`, `python deck/bake.py`) cycled with `setImage`, ≤ 10 fps per key, only for keys on the current page;
measured with 7 keys moving: ~0.2 % of one CPU core, ~14 images/s in total. `"animate": false` in `office.json` turns
it off.

A new 小动物 key takes the next animal not yet on that Stream Deck (蜜柚 → 墨白 → 豆豆 → 青柠 → 栗子 → 阿木 → 小橘 →
球球 → 团子 → 波波); change it in the key's settings. Suggested MK.2 layout (15 keys, all on one page):

| | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| row 1 | 蜜柚 | 墨白 | 豆豆 | 青柠 | 栗子 |
| row 2 | 阿木 | 天气 | 小橘 | 球球 | 团子 |
| row 3 | ◀ (page back) | 波波 | — | — | — |

**1.4 — real events.** The animal keys now follow the same events as the office's 动态 (`lib/live/activity.ts`): an
animal only shows 干活 when it really started something (or a task you handed over is running), not
because it has things on its plate. 卡住 / 出错 turn the key red for up to 2 hours unless something newer happens; a
finished job shows 做完 for a few minutes. When an event set the face, the second line says how long ago. All ten
animals use the 2D emote sheets (`public/live/sprites/<animal>-emotes.webp`, re-run `python deck/bake.py` after
changing them).

## How the data flows

```
Kero Office /api/live/deck ◀── KeroDeck animal + 天气 keys (signed GET, every 20 s)
```

**1.5 — no more Runner key.** Kero-Bridge and its runner were removed on 2026-12-07, and the Runner key with them
(the status.json / PAUSE file it read). A Runner key still on your Stream Deck shows as missing; drag it off.

The request is signed with `KERO_DECK_SECRET` (HMAC-SHA256 of `<unix ts>.<body>`, headers
`x-kero-source: kero-deck`, `x-kero-timestamp`, `x-kero-signature`), like the office's other machine routes. The deck
route returns only moods and one-line bubbles; no mail content leaves the office through it.

## Setup (once)

1. **Kero Office (Vercel)**: add the env var `KERO_DECK_SECRET` = 64 random hex chars
   (`openssl rand -hex 32`, or PowerShell `-join ((1..32) | % { '{0:x2}' -f (Get-Random -Max 256) })`) and redeploy.
2. **The PC**: create `%LOCALAPPDATA%\KeroDeck\office.json`:
   ```json
   { "url": "https://<your Kero Office domain>", "secret": "<the same KERO_DECK_SECRET>" }
   ```
   An older setup keeps working: while there is no `KeroDeck\office.json`, the plugin reads
   `%LOCALAPPDATA%\KeroBridge\office.json` (where 1.4 and the Kero-Bridge runner kept it). Move it over when convenient.
3. **Stream Deck**: double-click `KeroDeck.streamDeckPlugin` (or copy the `com.kero.deck.sdPlugin` folder into
   `%APPDATA%\Elgato\StreamDeck\Plugins\` and restart the Stream Deck app). Then drag the keys from the
   **Kero Office** category.

Without `office.json` the animal keys say 没设置; when the office cannot be reached they say 连不上 and ask again every
minute.

## Files

- `com.kero.deck.sdPlugin/bin/plugin.js` — the whole plugin, plain Node.js with no dependencies and no build step
  (it speaks Stream Deck's WebSocket protocol itself).
- `com.kero.deck.sdPlugin/ui/animal.html` — the 小动物 key's settings (which animal).
- `com.kero.deck.sdPlugin/imgs/` — baked by `python deck/bake.py` from `public/live/sprites/*-emotes.webp`; re-run it
  when the sprites or room colours change.
- Logs: Stream Deck writes the plugin's log to `%APPDATA%\Elgato\StreamDeck\logs\com.kero.deck*.log`.

## Pack

`node scripts/pack-deck.mjs` writes `public/downloads/KeroDeck.streamDeckPlugin`. Vercel runs it on every deploy
(`scripts/vercel-build.sh`), so the official site's 下载插件 button always serves the plugin in this commit.
