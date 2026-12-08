"""Bakes every key picture KeroDeck shows from the office's own sprites, so the plugin only swaps whole PNGs
(no drawing at run time, nothing to install).

    python deck/bake.py          (needs Pillow; writes into deck/com.kero.deck.sdPlugin/imgs/)

Re-run it when the sprites in public/live/sprites/*-emotes.webp or the room colours in lib/live/teams.ts change.
"""
import os
from PIL import Image, ImageDraw, ImageEnhance, ImageFont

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
SWAY = (2, 4, -2, -4)
HOP = (-8, -16)
RAIN = 4
SWEEP = 8


def main():
    for animal in ROOMS:
        for mood in EMOTES:
            save(animal_key(animal, mood), "keys/%s-%s" % (animal, mood))
    for w in ("sunny", "cloudy", "rain", "storm"):
        save(office_key(w), "office/%s" % w)
    # animation frames (bin/plugin.js cycles them with setImage; the still pictures above are frame 0 / the rest pose)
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
    save(office_key("sunny"), "default/office", ((72, 72), (144, 144)))
    for kind in ("animal", "office"):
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
