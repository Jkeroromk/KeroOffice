# Kero Office · Godot client (prototype)

The same rooftop office and animals as the web client (`components/live/baked.ts`), in Godot 4.6. It is phone first (portrait), and it also runs landscape on desktop.
Godot is MIT licensed, so it fits the repo's AGPL-3.0.

This is a new client only. The backend (Next.js API on Vercel, Kero Engine, the mail relay) is unchanged, and the web app stays.

## What it does

- Draws the **baked rooftop** from the files the web uses: `office.kom` and `office-<daypart>.col` from `scripts/blender/bake_export.py`, plus the lightmaps. It uses the same orthographic Blender camera and the same procedural brick, plank and tile shader (`shaders/roof.gdshader`).
- Places **ten animals** (`public/live/characters/*.glb`, with the retargeted clips) on the floor plan in `rooftop-office.json`. They walk on an A* grid (`scripts/nav.gd`), sit at their desks and go to the lounge.
- Takes their **moods** from `GET /api/live/deck`, the read-only route KeroDeck already uses (`scripts/live.gd`):

  | mood | in the office |
  |---|---|
  | working | sits at its desk (`sit_idle`) |
  | waiting | at its desk talking (`sit_talk`), **等你** over its head |
  | done | at its desk, **做完** |
  | error | at its desk talking, **卡住** |
  | idle | the lounge (`standing_relax` / `play_mobile_game`) |
  | sleeping | the lounge, **zZ** |

- Lets you drag to pan, pinch or use the wheel to zoom, and tap an animal for its card with its current line.

## Setup

You need Godot **4.6** (the standard build, not .NET).

```sh
# 1. copy the art from public/live and build the office mesh (~1 s); nothing of it is committed
godot --headless --path godot --script res://tools/sync_assets.gd
# 2. let Godot import the copied files
godot --headless --path godot --import
# 3. run (or open godot/project.godot in the editor and press F5)
godot --path godot
```

Run step 1 again whenever the bake or a character changes in `public/live/`.

## Connecting to your office

With no settings, it runs a **demo** in which the moods rotate every 45 s. To show the real office, give it the same secret KeroDeck uses (`KERO_DECK_SECRET`, at least 32 characters):

- desktop: set the environment variables `KERO_URL=https://<your Kero Office>` and `KERO_DECK_SECRET=...`
- phone: put `user://kero.cfg` on the device

  ```ini
  [server]
  url="https://<your Kero Office>"
  deck_secret="..."
  ```

  (an in-app settings sheet is a follow-up).

Requests are signed exactly like KeroDeck's: HMAC-SHA256 of `"<unix seconds>."` with the source `kero-deck` (`lib/mail/signature.ts`). That route can only read the deck view: one short line per animal, and no mail bodies.

**Later:** before anyone else installs the app, swap the shared secret for Clerk native sign-in and a bearer token on `/api/live`. A secret inside an app you hand out can be pulled from it.

## Phone builds

- **Android:** `export_presets.cfg` has an arm64 preset with no Gradle build. Install the 4.6 export templates and set the Android SDK path in Editor Settings, then use Project → Export → Android. It can also run on a phone plugged in by USB (one-click deploy).
- **iOS:** the preset is there. Export on a Mac with Xcode and fill in your team ID.

The renderer is **GL Compatibility**, which runs on the widest range of phones. The roof shader writes the baked display colours as they are, which only matches the web on this renderer. Forward+ or Mobile would need the `to_linear()` conversion that is kept in the shader.

## Screenshots without a screen (CI / cloud)

```sh
xvfb-run -a godot --path godot --rendering-driver opengl3 --resolution 780x1688 -- \
  --demo --shot=/tmp/phone.png --after=32 --daypart=dusk [--zoom=2.6] [--focus=boss]
```

`--daypart=day|dusk|night` sets the time of day (by default it follows the clock). `--nolm` turns the lightmap off, to check the vertex colours.

## Not in this prototype yet

Patrolling as the manager, AI animals walking up to talk, the meeting room, the task box, mail and push notifications. The plan is to build those here on top of this scene.
