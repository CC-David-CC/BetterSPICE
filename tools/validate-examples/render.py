"""Quick layout preview: renders .bsc files to PNG (rough symbols) so example layouts can be eyeballed.

Usage: python tools/validate-examples/render.py OUT_DIR file.bsc [file.bsc ...]
Needs Pillow. Not the product renderer; boxes stand for symbols, dots for pins, red dots for junctions.
"""
import json
import os
import sys

from PIL import Image, ImageDraw

G = 24
TWO = {"res": "R", "cap": "C", "ind": "L", "switch": "S", "fuse": "F", "vdc": "V", "vsin": "~", "vpulse": "P",
       "vpwl": "W", "idc": "I", "isin": "I~", "battery": "B", "diode": "D", "led": "LED", "vref": "REF"}
BODY = {"pot": [-1, 0, 2, 4], "xfmr": [0, 0, 4, 4], "vswitch": [-4, 0, 1, 4], "vcvs": [-4, 0, 1, 4], "vccs": [-4, 0, 1, 4]}


def render(path, out):
    c = json.load(open(path, encoding="utf-8"))
    pts = [q for p in c["parts"] for q in p["pins"]] + [[w[0], w[1]] for w in c.get("wires", [])] + [[w[2], w[3]] for w in c.get("wires", [])]
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    x0, y0 = min(xs) - 4, min(ys) - 4
    W, H = (max(xs) - x0 + 5) * G, (max(ys) - y0 + 5) * G + 30
    im = Image.new("RGB", (W, H), (20, 20, 20))
    d = ImageDraw.Draw(im)
    P = lambda q: ((q[0] - x0) * G, (q[1] - y0) * G + 30)
    for gx in range(0, W, G):
        for gy in range(30, H, G):
            d.point((gx, gy), fill=(60, 60, 60))
    d.text((6, 6), c.get("name", ""), fill=(255, 255, 255))
    deg = {}
    for w in c.get("wires", []):
        d.line([P(w[:2]), P(w[2:])], fill=(90, 200, 90), width=2)
        for q in (tuple(w[:2]), tuple(w[2:])):
            deg[q] = deg.get(q, 0) + 1
    for p in c["parts"]:
        pins = p["pins"]
        for q in pins:
            deg[tuple(q)] = deg.get(tuple(q), 0) + 1
        t = p["type"]
        if t == "gnd":
            x, y = P(pins[0])
            d.line([(x, y), (x, y + 8)], fill=(200, 200, 200), width=2)
            d.line([(x - 10, y + 8), (x + 10, y + 8)], fill=(200, 200, 200), width=2)
            d.line([(x - 6, y + 12), (x + 6, y + 12)], fill=(200, 200, 200), width=2)
            continue
        if len(pins) == 2 and t in TWO:
            a, b = P(pins[0]), P(pins[1])
            d.line([a, b], fill=(160, 160, 220), width=2)
            mx, my = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
            horiz = a[1] == b[1]
            bw, bh = (28, 12) if horiz else (12, 28)
            d.rectangle([mx - bw / 2, my - bh / 2, mx + bw / 2, my + bh / 2], fill=(40, 40, 70), outline=(160, 160, 220))
            d.text((mx + (0 if horiz else 10), my + (10 if horiz else -6)), p["id"], fill=(255, 210, 120))
            # mark pin 0
            d.ellipse([a[0] - 3, a[1] - 3, a[0] + 3, a[1] + 3], fill=(255, 120, 0))
            continue
        xs_ = [P(q)[0] for q in pins]
        ys_ = [P(q)[1] for q in pins]
        bx0, by0, bx1, by1 = min(xs_), min(ys_), max(xs_), max(ys_)
        if bx1 - bx0 < G:
            bx0 -= G / 2; bx1 += G / 2
        if by1 - by0 < G:
            by0 -= G / 2; by1 += G / 2
        d.rectangle([bx0 + 4, by0 + 4, bx1 - 4, by1 - 4], outline=(220, 160, 220), fill=(50, 30, 50))
        d.text((bx0 + 8, by0 + 8), p["id"] + " " + t, fill=(255, 210, 120))
        for i, q in enumerate(pins):
            x, y = P(q)
            d.ellipse([x - 3, y - 3, x + 3, y + 3], fill=(255, 120, 0) if i == 0 else (220, 160, 220))
            d.text((x + 4, y + 2), str(i), fill=(200, 200, 200))
    for q, n in deg.items():
        if n >= 3:
            x, y = P(q)
            d.ellipse([x - 4, y - 4, x + 4, y + 4], fill=(255, 60, 60))
    for l in c.get("labels", []):
        x, y = P(l["at"])
        d.text((x + 4, y - 14), l["name"], fill=(120, 200, 255))
    im.save(out)


if __name__ == "__main__":
    outdir = sys.argv[1]
    os.makedirs(outdir, exist_ok=True)
    for f in sys.argv[2:]:
        render(f, os.path.join(outdir, os.path.basename(f).replace(".bsc", ".png")))
