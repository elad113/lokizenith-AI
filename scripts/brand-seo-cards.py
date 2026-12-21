#!/usr/bin/env python3
"""BUI-48: branded 1200x630 SEO cards in the Lokizenith dark-green style."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import math

OUT = Path("/workspace/lz-wt-bui48/public/media")
LOGO = Image.open(OUT / "lokizenith-logo.png").convert("RGBA")
JAKARTA = "/usr/share/fonts/truetype/sand-box/google/Plus Jakarta Sans/PlusJakartaSans-VariableFont_wght.ttf"
DM = "/usr/share/fonts/truetype/sand-box/google/DM Sans/DMSans-VariableFont_opsz,wght.ttf"
MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"

W, H = 1200, 630
BG = (3, 8, 6)
ACC = (0, 255, 156)
WHITE = (234, 246, 239)
MUTED = (143, 184, 165)
SOFT = (8, 28, 20)
CARD = (13, 28, 22)
LINE = (0, 255, 156, 70)

def font(path, size, weight="Bold"):
    f = ImageFont.truetype(path, size)
    try:
        f.set_variation_by_name(weight)
    except Exception:
        try:
            axes = {"ExtraLight": 200, "Light": 300, "Regular": 400, "Medium": 500,
                    "SemiBold": 600, "Bold": 700, "ExtraBold": 800}
            f.set_variation_by_axes([axes.get(weight, 700)])
        except Exception:
            pass
    return f

def rounded_rect(draw, xy, r, fill=None, outline=None, width=2):
    draw.rounded_rectangle(xy, radius=r, fill=fill, outline=outline, width=width)

def glow_bg():
    img = Image.new("RGB", (W, H), BG)
    overlay = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(overlay)
    # radial-ish glow top-left
    for i, alpha in enumerate(range(70, 0, -2)):
        r = 80 + i * 10
        c = (int(3 + 0 * (1 - i/40)), int(8 + 70 * (alpha/70) * 0.55), int(6 + 45 * (alpha/70) * 0.55))
        d.ellipse((80 - r, 40 - r, 80 + r, 40 + r), fill=c)
    overlay = overlay.filter(ImageFilter.GaussianBlur(48))
    img = Image.blend(img, overlay, 0.85)
    # faint second glow mid-right
    g2 = Image.new("RGB", (W, H), BG)
    d2 = ImageDraw.Draw(g2)
    d2.ellipse((700, 80, 1400, 780), fill=(3, 28, 22))
    g2 = g2.filter(ImageFilter.GaussianBlur(80))
    img = Image.blend(img, g2, 0.35)
    return img

def paste_logo(base, xy, size=96):
    logo = LOGO.resize((size, size), Image.Resampling.LANCZOS)
    # slight green glow
    glow = Image.new("RGBA", (size + 24, size + 24), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.rounded_rectangle((4, 4, size + 20, size + 20), 22, fill=(0, 255, 156, 40))
    glow = glow.filter(ImageFilter.GaussianBlur(8))
    base.paste(glow, (xy[0] - 12, xy[1] - 12), glow)
    base.paste(logo, xy, logo)

def draw_pills(draw, pills, y, x=72):
    f = font(DM, 22, "Medium")
    for p in pills:
        bbox = draw.textbbox((0, 0), p, font=f)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        pad_x, pad_y = 18, 10
        w, h = tw + pad_x * 2, th + pad_y * 2
        rounded_rect(draw, (x, y, x + w, y + h), 999, outline=ACC, width=2)
        draw.text((x + pad_x, y + pad_y - 2), p, font=f, fill=ACC)
        x += w + 12

def text_width(draw, text, fnt):
    b = draw.textbbox((0, 0), text, font=fnt)
    return b[2] - b[0]

def wrap(draw, text, fnt, max_w):
    words = text.split()
    lines, cur = [], ""
    for w in words:
        trial = (cur + " " + w).strip()
        if text_width(draw, trial, fnt) <= max_w:
            cur = trial
        else:
            if cur:
                lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines

def panel(base, box, radius=22):
    """Frosted dark panel."""
    x0, y0, x1, y1 = box
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle(box, radius, fill=(10, 28, 20, 210), outline=(0, 255, 156, 55), width=2)
    base.alpha_composite(layer)

# ---------- right-side illustrations ----------
def illu_chat(base, box):
    panel(base, box, 24)
    d = ImageDraw.Draw(base, "RGBA")
    x0, y0, x1, y1 = box
    fb = font(DM, 16, "Medium")
    bubbles = [
        (False, ["Hi Loki AI"]),
        (True, ["Hello — I'm Loki AI,", "the Lokizenith assistant."]),
        (False, ["What's Stark AI?"]),
        (True, ["Lokizen 4.0 Stark is", "the Stark AI chat model."]),
    ]
    y = y0 + 22
    for mine, lines in bubbles:
        lh, pad_x, pad_y = 22, 14, 10
        bw = max(text_width(d, ln, fb) for ln in lines) + pad_x * 2
        bh = pad_y * 2 + lh * len(lines) - 2
        if mine:
            x = x1 - 22 - bw
            fill = (0, 255, 156, 230)
            col = (3, 20, 12, 255)
        else:
            x = x0 + 22
            fill = (20, 40, 32, 240)
            col = WHITE
        d.rounded_rectangle((x, y, x + bw, y + bh), 14, fill=fill)
        ty = y + pad_y - 2
        for ln in lines:
            d.text((x + pad_x, ty), ln, font=fb, fill=col)
            ty += lh
        y += bh + 12

def illu_model(base, box):
    panel(base, box, 24)
    d = ImageDraw.Draw(base, "RGBA")
    x0, y0, x1, y1 = box
    cx, cy = (x0 + x1) // 2, (y0 + y1) // 2 + 8
    # orbital rings
    for i, (rw, rh, a) in enumerate([(210, 90, 18), (170, 70, -28), (120, 50, 8)]):
        ring = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        rd = ImageDraw.Draw(ring)
        rd.ellipse((cx - rw, cy - rh, cx + rw, cy + rh), outline=(0, 255, 156, 90 - i * 18), width=2)
        ring = ring.rotate(a, center=(cx, cy), resample=Image.Resampling.BICUBIC)
        base.alpha_composite(ring)
    # core
    d.ellipse((cx - 46, cy - 46, cx + 46, cy + 46), fill=(0, 255, 156, 40), outline=ACC, width=3)
    d.ellipse((cx - 18, cy - 18, cx + 18, cy + 18), fill=ACC)
    lab = font(DM, 16, "SemiBold")
    d.text((cx, y0 + 22), "STARK AI MODEL", font=lab, fill=ACC, anchor="mt")

def illu_code(base, box):
    panel(base, box, 24)
    d = ImageDraw.Draw(base, "RGBA")
    x0, y0, x1, y1 = box
    # window dots
    for i, c in enumerate([(255, 90, 90, 200), (255, 200, 70, 200), (0, 255, 156, 200)]):
        d.ellipse((x0 + 22 + i * 18, y0 + 18, x0 + 34 + i * 18, y0 + 30), fill=c)
    title = font(DM, 15, "Medium")
    d.text((x0 + 88, y0 + 16), "LokiCode  ·  demo.lsl", font=title, fill=MUTED)
    mono = ImageFont.truetype(MONO, 16)
    lines = [
        ("kw", "default"),
        ("pun", "{"),
        ("kw", "    state_entry()"),
        ("pun", "    {"),
        ("fn", "        llSay"),
        ("pun", "(0, "),
        ("str", '"Hello from LokiCode"'),
        ("pun", ");"),
        ("pun", "    }"),
        ("pun", "}"),
    ]
    # simpler line-based
    code = [
        (ACC, "default"),
        (MUTED, " {"),
        (WHITE, "    state_entry()"),
        (MUTED, "    {"),
        (ACC, "        llSay"),
        (WHITE, "(0, "),
        ((180, 255, 210), '"Hello from LokiCode"'),
        (WHITE, ");"),
        (MUTED, "    }"),
        (MUTED, "}"),
    ]
    y = y0 + 48
    # render as whole lines with mixed colors - do simple monochrome-ish lines
    simple = [
        ("default {", MUTED),
        ("    state_entry() {", WHITE),
        ('        llSay(0, "Hello from LokiCode");', ACC),
        ("    }", WHITE),
        ("}", MUTED),
        ("", MUTED),
        ("// LSL coding with LokiCode", MUTED),
        ("// 11 languages, live compiler", MUTED),
    ]
    for text, col in simple:
        d.text((x0 + 24, y), text, font=mono, fill=col)
        y += 26

def illu_sites(base, box):
    panel(base, box, 24)
    d = ImageDraw.Draw(base, "RGBA")
    x0, y0, x1, y1 = box
    # browser chrome
    d.rounded_rectangle((x0 + 16, y0 + 16, x1 - 16, y1 - 16), 14, fill=(8, 20, 16, 230), outline=(0, 255, 156, 40))
    for i, c in enumerate([(255, 90, 90, 200), (255, 200, 70, 200), (0, 255, 156, 200)]):
        d.ellipse((x0 + 30 + i * 16, y0 + 28, x0 + 40 + i * 16, y0 + 38), fill=c)
    d.rounded_rectangle((x0 + 90, y0 + 26, x1 - 28, y0 + 42), 8, fill=(20, 40, 32, 255))
    small = font(DM, 13, "Medium")
    d.text((x0 + 100, y0 + 26), "lokizenith.com/sites", font=small, fill=MUTED)
    # hero
    d.rounded_rectangle((x0 + 28, y0 + 56, x1 - 28, y0 + 150), 10, fill=(0, 255, 156, 210))
    t = font(DM, 20, "Bold")
    d.text(((x0 + x1) // 2, y0 + 88), "Your site, built by Lokizen Sites", font=t, fill=(3, 20, 12, 255), anchor="mt")
    # cards
    gap = 10
    inner = (x1 - 28) - (x0 + 28)
    cw = (inner - gap * 2) // 3
    for i in range(3):
        xx = x0 + 28 + i * (cw + gap)
        d.rounded_rectangle((xx, y0 + 164, xx + cw, y1 - 28), 10, fill=(16, 36, 28, 255), outline=(0, 255, 156, 40))
        d.rounded_rectangle((xx + 10, y0 + 176, xx + cw - 10, y0 + 210), 6, fill=(0, 255, 156, 40))
        d.rounded_rectangle((xx + 10, y0 + 222, xx + cw - 10, y0 + 232), 3, fill=MUTED + (180,))
        d.rounded_rectangle((xx + 10, y0 + 240, xx + int(cw * 0.7), y0 + 250), 3, fill=MUTED + (120,))

def illu_voice(base, box):
    panel(base, box, 24)
    d = ImageDraw.Draw(base, "RGBA")
    x0, y0, x1, y1 = box
    cx, cy = (x0 + x1) // 2, (y0 + y1) // 2 - 10
    # orb
    for r, a in [(110, 28), (80, 50), (52, 90)]:
        d.ellipse((cx - r, cy - r, cx + r, cy + r), outline=(0, 255, 156, a), width=2)
    d.ellipse((cx - 36, cy - 36, cx + 36, cy + 36), fill=(0, 255, 156, 50), outline=ACC, width=3)
    # waveform
    bars = 24
    bw = 7
    total = bars * (bw + 5)
    sx = cx - total // 2
    import random
    random.seed(7)
    for i in range(bars):
        h = 18 + int(70 * (0.35 + 0.65 * abs(math.sin(i / 2.4))))
        x = sx + i * (bw + 5)
        d.rounded_rectangle((x, cy + 86, x + bw, cy + 86 + h // 2), 3, fill=(0, 255, 156, 200))
        d.rounded_rectangle((x, cy + 86 - h // 2, x + bw, cy + 86), 3, fill=(0, 255, 156, 200))
    lab = font(DM, 16, "SemiBold")
    d.text((cx, y0 + 22), "LOKI AI VOICE", font=lab, fill=ACC, anchor="mt")

def illu_images(base, box):
    panel(base, box, 24)
    d = ImageDraw.Draw(base, "RGBA")
    x0, y0, x1, y1 = box
    pad = 20
    cols, rows = 2, 2
    inner_w = x1 - x0 - pad * 2
    inner_h = y1 - y0 - pad * 2
    gw, gh = 10, 10
    cw = (inner_w - gw) // 2
    ch = (inner_h - gh) // 2
    labels = ["Portrait", "Landscape", "Product", "Art"]
    for i, lab in enumerate(labels):
        r, c = divmod(i, 2) if False else (i // 2, i % 2)
        x = x0 + pad + c * (cw + gw)
        y = y0 + pad + r * (ch + gh)
        # gradient-like blocks
        shades = [(0, 80, 52), (0, 110, 70), (8, 50, 40), (0, 90, 60)]
        d.rounded_rectangle((x, y, x + cw, y + ch), 12, fill=shades[i] + (255,), outline=(0, 255, 156, 60))
        # mini mountain / circle motif
        if i % 2 == 0:
            d.ellipse((x + cw - 54, y + 12, x + cw - 16, y + 50), fill=(0, 255, 156, 70))
        else:
            d.polygon([(x + 16, y + ch - 16), (x + cw // 2, y + 24), (x + cw - 16, y + ch - 16)], fill=(0, 255, 156, 50))
        f = font(DM, 14, "SemiBold")
        d.text((x + 12, y + ch - 28), lab, font=f, fill=(234, 246, 239) if i % 2 == 0 else (3, 20, 12))

def illu_3d(base, box):
    panel(base, box, 24)
    d = ImageDraw.Draw(base, "RGBA")
    x0, y0, x1, y1 = box
    cx, cy = (x0 + x1) // 2, (y0 + y1) // 2 + 10
    # isometric cube
    s = 110
    top = [(cx, cy - s // 2 - 20), (cx + s, cy - 20), (cx, cy + s // 2 - 20), (cx - s, cy - 20)]
    left = [(cx - s, cy - 20), (cx, cy + s // 2 - 20), (cx, cy + s // 2 + s - 10), (cx - s, cy + s - 10)]
    right = [(cx + s, cy - 20), (cx, cy + s // 2 - 20), (cx, cy + s // 2 + s - 10), (cx + s, cy + s - 10)]
    d.polygon(top, fill=(0, 255, 156, 80), outline=ACC)
    d.polygon(left, fill=(0, 140, 90, 200), outline=ACC)
    d.polygon(right, fill=(0, 200, 120, 200), outline=ACC)
    lab = font(DM, 15, "SemiBold")
    d.text((cx, y0 + 20), "Modeled in 3D by Lokizen 4.0 Stark", font=lab, fill=ACC, anchor="mt")

def illu_lessons(base, box):
    panel(base, box, 24)
    d = ImageDraw.Draw(base, "RGBA")
    x0, y0, x1, y1 = box
    # flashcards stack
    for i, off in enumerate((18, 10, 0)):
        d.rounded_rectangle((x0 + 36 + off, y0 + 40 + off // 2, x1 - 50 + off, y1 - 50 + off // 2), 16,
                            fill=(12, 32, 24, 255), outline=(0, 255, 156, 70 + i * 20), width=2)
    f = font(DM, 18, "Bold")
    d.text(((x0 + x1) // 2, (y0 + y1) // 2 - 20), "LokiLessons", font=f, fill=WHITE, anchor="mt")
    s = font(DM, 15, "Medium")
    d.text(((x0 + x1) // 2, (y0 + y1) // 2 + 12), "Interactive AI study studio", font=s, fill=MUTED, anchor="mt")
    # check marks
    d.ellipse((x0 + 56, y1 - 86, x0 + 80, y1 - 62), outline=ACC, width=2)
    d.line((x0 + 62, y1 - 74, x0 + 68, y1 - 66, x0 + 76, y1 - 80), fill=ACC, width=2)

def illu_platform(base, box):
    panel(base, box, 24)
    d = ImageDraw.Draw(base, "RGBA")
    x0, y0, x1, y1 = box
    items = [
        ("Loki AI chat", "Stark AI"),
        ("LokiCode", "11 languages"),
        ("Lokizen Sites", "Publish the web"),
        ("Rewind 1.5", "Image generation"),
    ]
    f = font(DM, 18, "Bold")
    s = font(DM, 14, "Medium")
    y = y0 + 28
    row_h = (y1 - y0 - 40) // 4
    for title, sub in items:
        d.rounded_rectangle((x0 + 20, y, x1 - 20, y + row_h - 10), 12, fill=(16, 36, 28, 255), outline=(0, 255, 156, 50))
        d.ellipse((x0 + 34, y + 14, x0 + 58, y + 38), fill=(0, 255, 156, 50), outline=ACC, width=2)
        d.text((x0 + 72, y + 10), title, font=f, fill=WHITE)
        d.text((x0 + 72, y + 34), sub, font=s, fill=MUTED)
        y += row_h

ILLU = {
    "chat": illu_chat,
    "model": illu_model,
    "code": illu_code,
    "sites": illu_sites,
    "voice": illu_voice,
    "images": illu_images,
    "3d": illu_3d,
    "lessons": illu_lessons,
    "platform": illu_platform,
}

def make_card(fname, title, title_green, subtitle, pills, illu_key):
    rgb = glow_bg()
    base = rgb.convert("RGBA")
    d = ImageDraw.Draw(base, "RGBA")
    # left column
    paste_logo(base, (64, 56), 88)
    brand_w = font(JAKARTA, 42, "Bold")
    # "Lokizenith" white + "AI" green, like the OG
    bx, by = 168, 72
    d.text((bx, by), "Lokizenith ", font=brand_w, fill=WHITE)
    tw = text_width(d, "Lokizenith ", brand_w)
    d.text((bx + tw, by), "AI", font=brand_w, fill=ACC)

    title_font = font(JAKARTA, 52, "Bold")
    sub_font = font(DM, 24, "Regular")
    # Title may be two-tone
    ty = 200
    max_left = 560
    # If title_green is a suffix of title, color it green
    if title_green and title.endswith(title_green):
        head = title[: -len(title_green)].rstrip()
        # wrap head if needed
        if text_width(d, title, title_font) > max_left and head:
            # two lines: head, then green
            d.text((64, ty), head, font=title_font, fill=WHITE)
            d.text((64, ty + 66), title_green, font=title_font, fill=ACC)
            sub_y = ty + 140
        else:
            hw = text_width(d, head + (" " if head else ""), title_font)
            if head:
                d.text((64, ty), head + " ", font=title_font, fill=WHITE)
            d.text((64 + hw, ty), title_green, font=title_font, fill=ACC)
            sub_y = ty + 78
    else:
        lines = wrap(d, title, title_font, max_left)
        y = ty
        for ln in lines:
            d.text((64, y), ln, font=title_font, fill=WHITE)
            y += 64
        sub_y = y + 8

    for i, ln in enumerate(wrap(d, subtitle, sub_font, max_left)):
        d.text((64, sub_y + i * 32), ln, font=sub_font, fill=MUTED)

    draw_pills(d, pills, 520, 64)

    # site mark
    foot = font(DM, 18, "Medium")
    d.text((W - 40, H - 36), "lokizenith.com", font=foot, fill=MUTED, anchor="rd")

    # illustration
    illu = ILLU[illu_key]
    illu(base, (680, 150, 1148, 500))

    out = base.convert("RGB")
    path = OUT / fname
    out.save(path, "WEBP", quality=88, method=6)
    print(f"wrote {path} {path.stat().st_size//1024}KB")

cards = [
    ("loki-ai-chat.webp", "Loki AI chat", "Loki AI chat",
     "Talk with Loki AI — the Lokizenith AI assistant powered by Lokizen 4.0 Stark.",
     ["Loki AI", "Stark AI", "Lokizenith AI"], "chat"),
    ("lokizen-4-0-stark.webp", "Lokizen 4.0 Stark", "Stark",
     "The flagship Stark AI chat model inside Loki AI (Lokizenith AI).",
     ["Lokizen 4.0 Stark", "Stark AI", "Loki AI"], "model"),
    ("stark-ai-model.webp", "Stark AI model", "Stark AI model",
     "Stark AI is Lokizen 4.0 Stark: fast answers in English and Hebrew.",
     ["Stark AI", "Lokizen 4.0 Stark", "Loki AI"], "model"),
    ("lokicode-lsl-coding.webp", "LokiCode LSL coding", "LokiCode",
     "The AI coding studio in Loki AI: LSL and 10 more languages, with a live compiler.",
     ["LokiCode", "LSL", "Loki AI"], "code"),
    ("lokizen-sites-website-builder.webp", "Lokizen Sites website builder", "Lokizen Sites",
     "Build and publish a multi-file website with the Lokizen Sites AI builder.",
     ["Lokizen Sites", "Loki AI", "Website builder"], "sites"),
    ("loki-ai-voice.webp", "Loki AI voice", "Loki AI voice",
     "Speak with Loki AI in English or Hebrew using Live Voice.",
     ["Loki AI voice", "Live Voice", "Lokizenith AI"], "voice"),
    ("ai-image-generation.webp", "AI image generation", "AI image generation",
     "Create and edit images with Rewind 1.5 inside Loki AI (Lokizenith AI).",
     ["Rewind 1.5", "AI images", "Loki AI"], "images"),
    ("modeled-in-3d-by-lokizen-4-0-stark.webp", "Modeled in 3D by Lokizen 4.0 Stark", "Lokizen 4.0 Stark",
     "Generate 3D models with Lokizen 4.0 Stark, the Stark AI model in Loki AI.",
     ["3D models", "Stark AI", "Loki AI"], "3d"),
    ("lokilessons-study.webp", "LokiLessons study studio", "LokiLessons",
     "Interactive AI lessons, tests and flashcards in Loki AI.",
     ["LokiLessons", "Loki AI", "Study"], "lessons"),
    ("lokizenith-ai-platform.webp", "Lokizenith AI platform", "Loki AI",
     "Also called Loki AI, LokiZenith and Lokizen. Made by Lokiz Studios.",
     ["Loki AI", "Stark AI", "LokiZenith"], "platform"),
]

# For titles, title_green is the green-colored part (suffix match). Adjust titles so the key brand words go green.
# Redefine a bit more carefully after seeing first render if needed.

for c in cards:
    make_card(*c)
print("done")
