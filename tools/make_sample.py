"""Draw the sample robot (an original drawing, transparent background) and precompute its depth.

Writes sample.png and sample-depth.json at the repository root. The depth model is
rebuilt from depth-model-1.txt and depth-model-2.txt, so nothing is downloaded.

    pip install onnxruntime pillow numpy
    python3 tools/make_sample.py
"""
import base64
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
S = 2  # supersample
W, H = 720, 900
img = Image.new("RGBA", (W * S, H * S), (0, 0, 0, 0))


def part(box, base, r=18, light=1.0, lines=(), bolts=()):
    """Rounded box with top-left lighting, rim, panel lines and bolts."""
    x0, y0, x1, y1 = [int(v * S) for v in box]
    w, h = x1 - x0, y1 - y0
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u, v = xx / max(w - 1, 1), yy / max(h - 1, 1)
    # cylinder-ish shading: bright toward upper left, dark at lower right edge
    shade = 1.12 - 0.42 * v - 0.25 * u + 0.18 * np.exp(-((u - 0.28) ** 2) / 0.02)
    shade = np.clip(shade * light, 0.25, 1.35)
    rgb = np.clip(np.array(base, np.float32)[None, None, :] * shade[..., None], 0, 255).astype(np.uint8)
    tile = Image.fromarray(np.dstack([rgb, np.full((h, w), 255, np.uint8)]), "RGBA")
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, w - 1, h - 1), radius=r * S, fill=255)
    img.paste(tile, (x0, y0), mask)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((x0, y0, x1 - 1, y1 - 1), radius=r * S, outline=(22, 26, 34, 255), width=3 * S)
    for (ax, ay, bx, by) in lines:
        d.line((x0 + ax * w, y0 + ay * h, x0 + bx * w, y0 + by * h), fill=(30, 34, 44, 255), width=2 * S)
    for (bx, by) in bolts:
        cx, cy, rr = x0 + bx * w, y0 + by * h, 5 * S
        d.ellipse((cx - rr, cy - rr, cx + rr, cy + rr), fill=(215, 220, 228, 255), outline=(30, 34, 44, 255), width=S)


STEEL = (112, 124, 142)
DARK = (58, 66, 80)
ORANGE = (226, 112, 38)
PALE = (188, 196, 208)

# back layer: cannon + backpack
part((440, 60, 500, 330), DARK, r=10, lines=[(0, .2, 1, .2), (0, .8, 1, .8)])
part((425, 40, 515, 90), STEEL, r=8)
part((250, 150, 470, 300), DARK, r=20)
# legs
for x in (228, 402):
    part((x, 520, x + 90, 700), STEEL, r=16, lines=[(0, .45, 1, .45)], bolts=[(.5, .2)])
    part((x - 12, 600, x + 102, 660), ORANGE, r=14)           # knee guard
    part((x - 6, 690, x + 96, 800), DARK, r=14, lines=[(.5, 0, .5, 1)])
    part((x - 30, 790, x + 120, 860), STEEL, r=18, lines=[(.1, .55, .9, .55)])  # foot
# hips
part((250, 470, 470, 545), DARK, r=18, lines=[(.33, 0, .33, 1), (.66, 0, .66, 1)])
# arms
for x, flip in ((92, 0), (538, 1)):
    part((x, 250, x + 90, 430), STEEL, r=18, lines=[(0, .5, 1, .5)])
    part((x - 10, 420, x + 100, 560), DARK, r=20, lines=[(.2, .3, .8, .3), (.2, .5, .8, .5)])
    part((x + 5, 550, x + 85, 620), PALE, r=22)                # fist
# shoulders
part((60, 170, 230, 290), ORANGE, r=30, bolts=[(.25, .5), (.75, .5)])
part((490, 170, 660, 290), ORANGE, r=30, bolts=[(.25, .5), (.75, .5)])
# torso
part((215, 190, 505, 480), STEEL, r=34, lines=[(.5, .55, .5, 1), (0, .55, 1, .55)])
part((255, 225, 465, 335), PALE, r=20, lines=[(.2, .3, .8, .3), (.2, .5, .8, .5), (.2, .7, .8, .7)])  # chest vent
part((325, 365, 395, 435), ORANGE, r=34)                       # core
# head
part((290, 90, 430, 205), STEEL, r=26)
part((305, 125, 415, 160), (40, 190, 220), r=12, light=1.25)    # visor
part((350, 55, 370, 100), DARK, r=6)                           # antenna

img = img.resize((W, H), Image.LANCZOS)
img.save(ROOT / "sample.png", optimize=True)
print("sample.png", img.size)

# ---- depth: same preprocessing as the page (grey backdrop, 518 px long side, multiples of 14) ----
import onnxruntime as ort

model = base64.b64decode((ROOT / "depth-model-1.txt").read_bytes() + (ROOT / "depth-model-2.txt").read_bytes())
sess = ort.InferenceSession(model, providers=["CPUExecutionProvider"])
bg = Image.new("RGBA", img.size, (128, 128, 128, 255))
rgb = Image.alpha_composite(bg, img).convert("RGB")
L = 518
s = L / max(W, H)
tw, th = max(14, round(W * s / 14) * 14), max(14, round(H * s / 14) * 14)
x = np.asarray(rgb.resize((tw, th), Image.BICUBIC), np.float32) / 255.0
x = (x - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]
x = x.transpose(2, 0, 1)[None].astype(np.float32)
d = sess.run(None, {sess.get_inputs()[0].name: x})[0][0]
n = (d - d.min()) / (d.max() - d.min())
depth16 = (n * 65535).astype("<u2").tobytes()
h, w = d.shape
with open(ROOT / "sample-depth.json", "w") as f:
    json.dump({"w": w, "h": h, "encoding": "uint16-le-base64", "data": base64.b64encode(depth16).decode()}, f)
print("sample-depth.json", w, "x", h)
