"""Bakes every key picture KeroDeck shows from the office's own sprites, so the plugin only swaps whole PNGs
(no drawing at run time, nothing to install).

    python deck/bake.py          (needs Pillow; writes into deck/com.kero.deck.sdPlugin/imgs/)

Re-run it when the sprites in public/live/sprites/*-emotes.webp or the room colours in lib/live/teams.ts change.
"""
import math, os
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SPRITES = os.path.join(ROOT, "public", "live", "sprites")
OUT = os.path.join(HERE, "com.kero.deck.sdPlugin", "imgs")
S = 144     # key size (@2x); the plugin sends these as data URLs, Stream Deck scales them for 72 px keys

# lib/live/teams.ts → colors.wall / accent
ROOMS = {
    "bee": ("#fff3cf", "#f2b63d"),
    "owl": ("#eef7e2", "#6fae5a"),
    "bichon": ("#fdeee2", "#e58a5c"),
    "frog": ("#e8f7ef", "#3fb58a"),
    "beaver": ("#f3ecfb", "#9b7ad1"),
    "squirrel": ("#f8efe4", "#b07d4f"),
    # task 029: four new animals. Until their emote sprites exist the key shows the emoji (PLACEHOLDER); drop
    # public/live/sprites/<animal>-emotes.webp in and re-run this script to swap in the real faces
    "fox": ("#fff0e3", "#ee8a3c"),
    "hedgehog": ("#f6f1ea", "#8f7a66"),
    "panda": ("#fbf1f4", "#d97a98"),
    "penguin": ("#edf4fb", "#4d8fd0"),
}
PLACEHOLDER = {"fox": "🦊", "hedgehog": "🦔", "panda": "🐼", "penguin": "🐧"}
EMOJI_FONT = "C:/Windows/Fonts/seguiemj.ttf"     # Segoe UI Emoji (Windows); only needed while a placeholder is in use
EMOTES = ["working", "waiting", "done", "idle", "sleeping", "error"]
MOOD_RING = {"working": "#3b82f6", "waiting": "#f59e0b", "done": "#22c55e", "error": "#ef4444"}


def has_art(animal):
    return os.path.exists(os.path.join(SPRITES, "%s-emotes.webp" % animal))


def placeholder(animal, mood):
    """A 300x300 'emote' drawn from the animal's emoji, laid out like the sprite cells (face low in the frame)."""
    img = Image.new("RGBA", (300, 300), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    font = ImageFont.truetype(EMOJI_FONT, 109)       # Segoe UI Emoji draws crisp at 109 px; scale up after
    d.text((0, 0), PLACEHOLDER[animal], font=font, embedded_color=True)
    face = img.crop(img.getbbox())
    k = 190 / max(face.size)
    face = face.resize((int(face.width * k), int(face.height * k)), Image.LANCZOS)
    out = Image.new("RGBA", (300, 300), (0, 0, 0, 0))
    out.alpha_composite(face, ((300 - face.width) // 2, 250 - face.height))
    if mood == "waiting":
        ImageDraw.Draw(out).text((236, 40), "!", font=ImageFont.truetype("C:/Windows/Fonts/arialbd.ttf", 90), fill="#f59e0b")
    return out


def emote(animal, mood):
    if not has_art(animal):
        return placeholder(animal, mood)
    sheet = Image.open(os.path.join(SPRITES, "%s-emotes.webp" % animal)).convert("RGBA")
    i = EMOTES.index(mood)
    return sheet.crop((i * 300, 0, i * 300 + 300, 300))


def shade(img):
    """Dark fade at the bottom so the white key title stays readable over the animal."""
    g = Image.new("L", (1, S))
    for y in range(S):
        g.putpixel((0, y), int(max(0, (y - S * 0.55) / (S * 0.45)) ** 1.4 * 200))
    black = Image.new("RGBA", (S, S), (20, 16, 30, 255))
    black.putalpha(g.resize((S, S)))
    img.alpha_composite(black)


def ring(d, color, width, frac=1.0, inset=0):
    box = (inset + width / 2, inset + width / 2, S - inset - width / 2, S - inset - width / 2)
    if frac >= 1:
        d.rounded_rectangle((inset, inset, S - 1 - inset, S - 1 - inset), radius=22, outline=color, width=width)
    else:
        d.arc(box, -90, -90 + 360 * frac, fill=color, width=width)


def animal_key(animal, mood, dy=0, angle=0):
    """dy / angle: animation frames (a hop moves the animal up, a sway tilts it a few degrees)."""
    wall, accent = ROOMS[animal]
    img = Image.new("RGBA", (S * 2, S * 2), wall)
    e = emote(animal, mood).resize((int(S * 2 * 0.9), int(S * 2 * 0.9)), Image.LANCZOS)
    if angle:
        e = e.rotate(angle, resample=Image.BICUBIC, center=(e.width / 2, e.height * 0.85))
    img.alpha_composite(e, ((S * 2 - e.width) // 2, -6 + dy))
    img = img.resize((S, S), Image.LANCZOS)
    if mood == "sleeping":
        img = ImageEnhance.Color(img).enhance(0.35)
        img = ImageEnhance.Brightness(img).enhance(0.72)
    shade(img)
    d = ImageDraw.Draw(img)
    if mood in MOOD_RING:
        ring(d, MOOD_RING[mood], 8)
    else:
        ring(d, accent if mood == "idle" else "#6b7280", 3)
    return img


RUNNER_RING = {"running": "#3b82f6", "needs_you": "#f59e0b", "blocked": "#ef4444", "done_recently": "#22c55e",
               "idle": "#6b7280", "paused": "#6b7280", "offline": "#374151"}
RUNNER_FACE = {"running": "working", "needs_you": "waiting", "blocked": "error", "done_recently": "done",
               "idle": "idle", "paused": "sleeping", "offline": "sleeping"}


def runner_key(state, frac=None, spin=None, glow=0.0, dx=0):
    """家里的 Claude Code: 阿木's face inside a ring like the desktop orb's pill (dark key, so it reads apart from 阿木).
    Animation frames: spin = angle (deg) of a bright comet running round the ring, glow = 0..1 halo (breathing),
    dx = sideways shake of the face."""
    big = S * 2
    img = Image.new("RGBA", (big, big), "#161b2b")
    face = emote("beaver", RUNNER_FACE[state]).resize((int(big * 0.62), int(big * 0.62)), Image.LANCZOS)
    if state in ("offline", "paused"):
        face = ImageEnhance.Brightness(ImageEnhance.Color(face).enhance(0.2)).enhance(0.6)
    w, c = 18, RUNNER_RING[state]
    box = (w, w, big - w, big - w)
    if glow > 0:                  # soft halo inside the ring, under the face
        halo = Image.new("RGBA", (big, big), (0, 0, 0, 0))
        ImageDraw.Draw(halo).ellipse((w * 2.2, w * 2.2, big - w * 2.2, big - w * 2.2), fill=c)
        halo = halo.filter(ImageFilter.GaussianBlur(26))
        halo.putalpha(halo.getchannel("A").point(lambda a: int(a * 0.55 * glow)))
        img.alpha_composite(halo)
    img.alpha_composite(face, ((big - face.width) // 2 + dx, int(big * 0.09)))
    d = ImageDraw.Draw(img)
    d.ellipse(box, outline="#2a3247", width=w)
    if state == "running" and frac is not None:
        if frac > 0:
            d.arc(box, -90, -90 + 360 * frac, fill=c, width=w)
    elif state == "running":     # no step count: a 3/4 arc that reads as "busy"
        d.arc(box, -90, 180, fill=c, width=w)
    else:
        d.ellipse(box, outline=c, width=w)
    if spin is not None:          # comet: a short bright arc with a fading tail
        for k in range(6):
            a = spin - k * 9
            col = tuple(int(255 - (255 - v) * (k / 6)) for v in (147, 197, 253)) + (int(255 * (1 - k / 6)),)
            d.arc(box, a - 10, a, fill=col, width=w)
    if state == "paused":         # Ⅱ badge
        d.rounded_rectangle((big * 0.40, big * 0.30, big * 0.47, big * 0.62), 6, fill="#e5e7eb")
        d.rounded_rectangle((big * 0.53, big * 0.30, big * 0.60, big * 0.62), 6, fill="#e5e7eb")
    img = img.resize((S, S), Image.LANCZOS)
    shade(img)
    return img


def office_key(weather, phase=None):
    """The whole office at a glance: Kero Office's weather (sync broken = storm, lots waiting = rain).
    phase (0..1): animation frame -- rain drops falling, or a light sweep across a sunny sky."""
    big = S * 2
    sky = {"sunny": "#7cc6f2", "cloudy": "#a9bccb", "rain": "#7c8fa3", "storm": "#4b5563"}[weather]
    img = Image.new("RGBA", (big, big), sky)
    d = ImageDraw.Draw(img)

    def cloud(x, y, k, col):
        for dx, dy, r in ((0, 0, 34), (40, -18, 42), (82, 0, 32), (40, 14, 34)):
            d.ellipse((x + dx * k - r * k, y + dy * k - r * k, x + dx * k + r * k, y + dy * k + r * k), fill=col)

    if weather == "sunny":
        cx, cy, r = big / 2, big * 0.40, 46
        for i in range(12):
            a = i * math.pi / 6
            d.line((cx + math.cos(a) * (r + 12), cy + math.sin(a) * (r + 12), cx + math.cos(a) * (r + 34), cy + math.sin(a) * (r + 34)), fill="#ffd34d", width=10)
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill="#ffc83d")
    else:
        if weather == "cloudy":
            d.ellipse((big * 0.52, big * 0.14, big * 0.82, big * 0.44), fill="#ffd34d")
        col = {"cloudy": "#f8fafc", "rain": "#e2e8f0", "storm": "#9ca3af"}[weather]
        cloud(big * 0.24, big * 0.40, 1.15, col)
        if weather in ("rain", "storm") and phase is None:
            for x in (0.32, 0.48, 0.64):
                d.line((big * x, big * 0.58, big * (x - 0.04), big * 0.70), fill="#93c5fd", width=9)
        elif weather in ("rain", "storm"):     # two staggered rows of short drops sliding down
            for row in (0, 0.5):
                p = (phase + row) % 1
                y0 = 0.56 + p * 0.30
                for i, x in enumerate((0.30, 0.46, 0.62, 0.78)):
                    xs = x - p * 0.06 + (0.08 if row else 0)
                    d.line((big * xs, big * y0, big * (xs - 0.025), big * (y0 + 0.07)), fill="#93c5fd", width=8)
        if weather == "storm":
            d.polygon([(big * 0.52, big * 0.52), (big * 0.42, big * 0.70), (big * 0.52, big * 0.70), (big * 0.46, big * 0.84), (big * 0.64, big * 0.62), (big * 0.54, big * 0.62), (big * 0.60, big * 0.52)], fill="#fde047")
    if weather == "sunny" and phase is not None:   # a soft diagonal band of light crossing the key
        band = Image.new("L", (big, big), 0)
        x = -big * 0.5 + phase * big * 2.0
        ImageDraw.Draw(band).polygon([(x, 0), (x + big * 0.22, 0), (x + big * 0.22 - big * 0.6, big), (x - big * 0.6, big)], fill=110)
        band = band.filter(ImageFilter.GaussianBlur(18))
        light = Image.new("RGBA", (big, big), (255, 255, 240, 0))
        light.putalpha(band)
        img.alpha_composite(light)
    img = img.resize((S, S), Image.LANCZOS)
    shade(img)
    return img


def white_icon(size, kind):
    """Monochrome white icons for the Stream Deck action list (Elgato's style for action / category icons)."""
    k = 8
    img = Image.new("RGBA", (size * k, size * k), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    n = size * k
    if kind == "animal":       # a paw
        d.ellipse((n * .28, n * .45, n * .72, n * .88), fill="white")
        for x, y in ((.18, .30), (.38, .14), (.62, .14), (.82, .30)):
            d.ellipse((n * (x - .11), n * (y - .11), n * (x + .11), n * (y + .11)), fill="white")
    elif kind == "runner":     # the orb's ring
        d.ellipse((n * .1, n * .1, n * .9, n * .9), outline="white", width=int(n * .14))
        d.pieslice((n * .32, n * .32, n * .68, n * .68), 0, 360, fill="white")
    elif kind == "office":     # a little house
        d.polygon([(n * .5, n * .08), (n * .94, n * .46), (n * .06, n * .46)], fill="white")
        d.rectangle((n * .18, n * .44, n * .82, n * .92), fill="white")
        d.rectangle((n * .42, n * .62, n * .58, n * .92), fill=(0, 0, 0, 0))
    else:                      # category: 2×3 dots, the six rooms
        for i in range(6):
            x, y = .25 + (i % 3) * .25, .36 + (i // 3) * .3
            d.ellipse((n * (x - .1), n * (y - .1), n * (x + .1), n * (y + .1)), fill="white")
    return img.resize((size, size), Image.LANCZOS)


def save(img, rel, sizes=None):
    path = os.path.join(OUT, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if sizes:               # name.png + name@2x.png, for the manifest
        img.resize(sizes[0], Image.LANCZOS).save(path + ".png")
        img.resize(sizes[1], Image.LANCZOS).save(path + "@2x.png")
    elif rel.startswith("anim/"):   # frames: 256-colour palette, about a third of the size (less to send per frame)
        img.convert("RGB").quantize(256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.FLOYDSTEINBERG).save(path + ".png", optimize=True)
    else:
        img.save(path + ".png", optimize=True)


# animation frame counts / offsets; the play order and speed live in bin/plugin.js (ANIM)
SPIN = 6
BREATHE = 8
SHAKE = (-8, 8, -5, 5, -2)
SWAY = (2, 4, -2, -4)
HOP = (-8, -16)
RAIN = 4
SWEEP = 8


def main():
    for animal in ROOMS:
        for mood in EMOTES:
            save(animal_key(animal, mood), "keys/%s-%s" % (animal, mood))
    for state in RUNNER_RING:
        save(runner_key(state), "runner/%s" % state)
    for i in range(9):
        save(runner_key("running", i / 8), "runner/running-%d" % i)
    for w in ("sunny", "cloudy", "rain", "storm"):
        save(office_key(w), "office/%s" % w)
    # animation frames (bin/plugin.js cycles them with setImage; the still pictures above are frame 0 / the rest pose)
    for b in list(range(9)) + ["x"]:          # running: a comet round the ring, over every progress step
        for f in range(SPIN):
            save(runner_key("running", None if b == "x" else b / 8, spin=-90 + f * 360 / SPIN), "anim/runner-spin-%s-%d" % (b, f))
    for f in range(BREATHE):                  # needs_you: a slow breathing halo
        save(runner_key("needs_you", glow=(1 - math.cos(2 * math.pi * f / BREATHE)) / 2), "anim/runner-breathe-%d" % f)
    for i, dx in enumerate(SHAKE):            # blocked: a short shake
        save(runner_key("blocked", dx=dx), "anim/runner-shake-%d" % i)
    for animal in ROOMS:
        for i, a in enumerate(SWAY):          # idle: a gentle sway now and then
            save(animal_key(animal, "idle", angle=a), "anim/%s-sway-%d" % (animal, i))
        for i, dy in enumerate(HOP):          # waiting for Jason: a little hop
            save(animal_key(animal, "waiting", dy=dy), "anim/%s-hop-%d" % (animal, i))
    for w in ("rain", "storm"):
        for f in range(RAIN):
            save(office_key(w, f / RAIN), "anim/office-%s-%d" % (w, f))
    for f in range(SWEEP):
        save(office_key("sunny", f / (SWEEP - 1)), "anim/office-sunny-%d" % f)
    # manifest images: key defaults (72 / 144), action icons (20 / 40), category (28 / 56), plugin (256 / 512)
    save(animal_key("bee", "idle"), "default/animal", ((72, 72), (144, 144)))
    save(runner_key("idle"), "default/runner", ((72, 72), (144, 144)))
    save(office_key("sunny"), "default/office", ((72, 72), (144, 144)))
    for kind in ("animal", "runner", "office"):
        save(white_icon(40, kind), "actions/%s" % kind, ((20, 20), (40, 40)))
    save(white_icon(56, "category"), "category", ((28, 28), (56, 56)))
    grid = Image.new("RGBA", (512, 512), "#fff6e5")
    for i, a in enumerate([a for a in ROOMS if has_art(a)][:6]):
        face = emote(a, "idle").resize((170, 170), Image.LANCZOS)
        grid.alpha_composite(face, (0 + (i % 3) * 171, 80 + (i // 3) * 180))
    save(grid, "plugin", ((256, 256), (512, 512)))
    print("baked into", OUT)


if __name__ == "__main__":
    main()
