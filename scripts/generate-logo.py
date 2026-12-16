#!/usr/bin/env python3
"""Generate the FriendsBD "Two Friends" logo (Option B) assets.

Design: rounded navy/blue gradient tile (#172f6e -> #1e3a8a -> #2563eb
-> #0ea5e9), two friend figures (sky-blue + gold) with a gold heart
above/between them. Bold shapes + white keylines so it stays readable
at 16-64px (favicon / push icon / sidebar).

Outputs into public/:
  logo.svg / favicon.svg          SVG master (same geometry as PNGs)
  favicon.ico (16/32/48), favicon-16.png, favicon-32.png
  apple-touch-icon.png (180, full-bleed: iOS masks the corners)
  icon-192.png, icon-512.png      PWA "any" + push icon (192)
  icon-maskable-192.png, icon-maskable-512.png  (safe-zone padded)
  badge-96.png                    monochrome white-on-transparent badge
  og-image.png (1200x630)         social share card
  friends_bd_logo.png (512)       legacy filename, NEW artwork, so any
                                  cached manifest/push payload that still
                                  points at the old path shows the new logo

Requires only Pillow. Run: python3 scripts/generate-logo.py
"""
import math
import os

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
PUBLIC = os.path.join(ROOT, "public")
SS = 4  # supersample factor

NAVY = (23, 47, 110)
NAVY2 = (30, 58, 138)
BLUE = (37, 99, 235)
SKY = (14, 165, 233)
SKY_HEAD = (125, 211, 252)
SKY_BODY = (56, 189, 248)
GOLD_HEAD = (252, 211, 77)
GOLD_BODY = (245, 158, 11)
HEART = (251, 191, 36)
WHITE = (255, 255, 255)
FACE = (30, 58, 138)


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def gradient(size, stops=((0.0, NAVY), (0.38, NAVY2), (0.75, BLUE), (1.0, SKY))):
    """Diagonal (top-left -> bottom-right) gradient, `size` x `size`."""
    n = min(size, 256)  # compute small, upscale: gradient is smooth
    img = Image.new("RGB", (n, n))
    px = img.load()
    for y in range(n):
        for x in range(n):
            t = (x + y) / (2 * (n - 1))
            for (t0, c0), (t1, c1) in zip(stops, stops[1:]):
                if t <= t1:
                    px[x, y] = lerp(c0, c1, (t - t0) / (t1 - t0) if t1 > t0 else 0)
                    break
            else:
                px[x, y] = stops[-1][1]
    return img.resize((size, size), Image.BILINEAR) if size != n else img


def heart_points(cx, cy, w):
    """Heart outline points; (cx, cy) is the visual centre, w = width."""
    pts = []
    for i in range(121):
        t = 2 * math.pi * i / 120
        x = 16 * math.sin(t) ** 3
        y = (13 * math.cos(t) - 5 * math.cos(2 * t)
             - 2 * math.cos(3 * t) - math.cos(4 * t))
        pts.append((cx + x * w / 34.0, cy - y * w / 34.0))
    return pts


def draw_figures(d, s, mono=False):
    """Two friends + heart, in a 512-unit space scaled by s.

    mono=True draws a single-colour white silhouette with the heart
    left to the caller to cut out (badge)."""
    def P(v):
        return v * s

    sky_head = WHITE if mono else SKY_HEAD
    sky_body = WHITE if mono else SKY_BODY
    gold_head = WHITE if mono else GOLD_HEAD
    gold_body = WHITE if mono else GOLD_BODY
    key = None if mono else WHITE
    kw = max(1, round(P(9)))

    # Bodies first (gold overlaps sky in the middle), then heads, then heart.
    for cx, body in ((186, sky_body), (326, gold_body)):
        d.pieslice([P(cx - 94), P(300), P(cx + 94), P(520)], 180, 360,
                   fill=body, outline=key, width=kw)
        d.rectangle([P(cx - 94), P(410), P(cx + 94), P(448)],
                    fill=body)
        if key:
            d.line([P(cx - 94), P(410), P(cx - 94), P(448)], fill=key, width=kw)
            d.line([P(cx + 94), P(410), P(cx + 94), P(448)], fill=key, width=kw)
            d.line([P(cx - 94), P(448), P(cx + 94), P(448)], fill=key, width=kw)
    for cx, head in ((186, sky_head), (326, gold_head)):
        d.ellipse([P(cx - 56), P(166), P(cx + 56), P(278)],
                  fill=head, outline=key, width=kw)
        if not mono:
            for ex in (cx - 20, cx + 20):
                d.ellipse([P(ex - 6.5), P(210.5), P(ex + 6.5), P(223.5)], fill=FACE)
            d.arc([P(cx - 17), P(219), P(cx + 17), P(251)], 15, 165,
                  fill=FACE, width=max(1, round(P(7))))
    if not mono:
        d.polygon(heart_points(P(256), P(118), P(96)), fill=HEART)
        d.line(heart_points(P(256), P(118), P(96)) + [heart_points(P(256), P(118), P(96))[0]],
               fill=WHITE, width=kw, joint="curve")


def render(size, rounded=True, content_scale=1.0):
    """Full-colour logo at `size` px. content_scale < 1 pads the
    figures into the maskable safe zone."""
    big = size * SS
    base = gradient(big).convert("RGBA")
    # Soft highlight blobs, clipped to the tile below.
    glow = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([big * 0.55, -big * 0.30, big * 1.15, big * 0.30], fill=(255, 255, 255, 22))
    gd.ellipse([-big * 0.28, big * 0.68, big * 0.30, big * 1.26], fill=(255, 255, 255, 16))
    base.alpha_composite(glow)

    fig = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    draw_figures(ImageDraw.Draw(fig), big / 512.0)
    if content_scale != 1.0:
        inner = round(big * content_scale)
        fig = fig.resize((inner, inner), Image.LANCZOS)
        canvas = Image.new("RGBA", (big, big), (0, 0, 0, 0))
        canvas.alpha_composite(fig, ((big - inner) // 2, (big - inner) // 2))
        fig = canvas
    base.alpha_composite(fig)

    if rounded:
        mask = Image.new("L", (big, big), 0)
        ImageDraw.Draw(mask).rounded_rectangle(
            [0, 0, big - 1, big - 1], radius=big * 112 / 512, fill=255)
        out = Image.new("RGBA", (big, big), (0, 0, 0, 0))
        out.paste(base, (0, 0), mask)
        base = out
    return base.resize((size, size), Image.LANCZOS)


def render_badge(size):
    """Monochrome badge: white silhouette, heart cut out, transparent bg."""
    big = size * SS
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    draw_figures(ImageDraw.Draw(img), big / 512.0, mono=True)
    # Cut the heart out so it reads as a gap between the two heads.
    cut = Image.new("L", (big, big), 0)
    ImageDraw.Draw(cut).polygon(
        heart_points(big / 2, big * 118 / 512, big * 96 / 512), fill=255)
    alpha = img.split()[3]
    alpha = Image.composite(Image.new("L", (big, big), 0), alpha, cut)
    img.putalpha(alpha)
    return img.resize((size, size), Image.LANCZOS)


def render_og():
    """1200x630 share card: logo tile + wordmark on the navy gradient."""
    w, h = 1200, 630
    bg = gradient(w).crop((0, 0, w, h)).convert("RGBA")
    glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([820, -260, 1420, 340], fill=(255, 255, 255, 20))
    gd.ellipse([-220, 380, 380, 980], fill=(255, 255, 255, 14))
    bg.alpha_composite(glow)
    logo = render(360, rounded=True)
    bg.alpha_composite(logo, (110, (h - 360) // 2))
    d = ImageDraw.Draw(bg)
    font_dir = "/usr/share/fonts/truetype/dejavu"
    bold = os.path.join(font_dir, "DejaVuSans-Bold.ttf")
    regular = os.path.join(font_dir, "DejaVuSans.ttf")
    title = ImageFont.truetype(bold, 104)
    sub = ImageFont.truetype(regular, 40)
    x = 540
    d.text((x, 208), "Friends", font=title, fill=WHITE)
    fw = d.textlength("Friends", font=title)
    d.text((x + fw, 208), "BD", font=title, fill=HEART)
    d.text((x + 4, 345), "Bondhuder adda, protidin", font=sub, fill=(219, 234, 254))
    d.text((x + 4, 405), "Bangladesh's social community", font=sub, fill=(191, 219, 254))
    return bg.convert("RGB")


SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="FriendsBD logo">
  <title>FriendsBD — Two Friends</title>
  <defs>
    <linearGradient id="tile" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#172f6e"/>
      <stop offset="0.38" stop-color="#1e3a8a"/>
      <stop offset="0.75" stop-color="#2563eb"/>
      <stop offset="1" stop-color="#0ea5e9"/>
    </linearGradient>
    <clipPath id="tileClip"><rect width="512" height="512" rx="112"/></clipPath>
  </defs>
  <g clip-path="url(#tileClip)">
    <rect width="512" height="512" fill="url(#tile)"/>
    <circle cx="435" cy="0" r="154" fill="#ffffff" opacity="0.09"/>
    <circle cx="5" cy="497" r="148" fill="#ffffff" opacity="0.06"/>
    <!-- bodies -->
    <path d="M92 448 L92 410 A94 110 0 0 1 280 410 L280 448 Z" fill="#38bdf8" stroke="#ffffff" stroke-width="9"/>
    <path d="M232 448 L232 410 A94 110 0 0 1 420 410 L420 448 Z" fill="#f59e0b" stroke="#ffffff" stroke-width="9"/>
    <!-- heads -->
    <circle cx="186" cy="222" r="56" fill="#7dd3fc" stroke="#ffffff" stroke-width="9"/>
    <circle cx="326" cy="222" r="56" fill="#fcd34d" stroke="#ffffff" stroke-width="9"/>
    <!-- faces -->
    <circle cx="166" cy="217" r="6.5" fill="#1e3a8a"/>
    <circle cx="206" cy="217" r="6.5" fill="#1e3a8a"/>
    <circle cx="306" cy="217" r="6.5" fill="#1e3a8a"/>
    <circle cx="346" cy="217" r="6.5" fill="#1e3a8a"/>
    <path d="M170 233 Q186 247 202 233" fill="none" stroke="#1e3a8a" stroke-width="7" stroke-linecap="round"/>
    <path d="M310 233 Q326 247 342 233" fill="none" stroke="#1e3a8a" stroke-width="7" stroke-linecap="round"/>
    <!-- gold heart -->
    <path d="M256 170 C250 154 208 132 208 102 C208 82 222 70 238 70 C248 70 254 76 256 84 C258 76 264 70 274 70 C290 70 304 82 304 102 C304 132 262 154 256 170 Z"
          fill="#fbbf24" stroke="#ffffff" stroke-width="9" stroke-linejoin="round"/>
  </g>
</svg>
"""


def save(img, name):
    path = os.path.join(PUBLIC, name)
    img.save(path)
    print(f"{name}: {img.size[0]}x{img.size[1]}")


def main():
    os.makedirs(PUBLIC, exist_ok=True)
    for name in ("logo.svg", "favicon.svg"):
        with open(os.path.join(PUBLIC, name), "w", encoding="utf-8") as f:
            f.write(SVG)
        print(f"{name}: svg")
    save(render(16), "favicon-16.png")
    save(render(32), "favicon-32.png")
    render(48).save(os.path.join(PUBLIC, "favicon.ico"),
                    sizes=[(16, 16), (32, 32), (48, 48)])
    print("favicon.ico: 16/32/48")
    save(render(180, rounded=False, content_scale=0.94), "apple-touch-icon.png")
    save(render(192), "icon-192.png")
    save(render(512), "icon-512.png")
    save(render(192, rounded=False, content_scale=0.8), "icon-maskable-192.png")
    save(render(512, rounded=False, content_scale=0.8), "icon-maskable-512.png")
    save(render_badge(96), "badge-96.png")
    save(render(512), "friends_bd_logo.png")  # legacy path, new artwork
    save(render_og(), "og-image.png")


if __name__ == "__main__":
    main()
