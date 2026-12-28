#!/usr/bin/env python3
"""Copie locali delle figure a 393x521 (le strisce sorgente), impaginate a griglia.

Uso: ~/personal/venvs/cad/bin/python docs/mockups/tabellone/tools/pack_anim.py
"""
from pathlib import Path
import json
import math

from PIL import Image

HERE = Path(__file__).resolve().parents[1]
SRC = HERE.parents[2] / "scripts/anim-src"
W, H, COLS, LEVELS = 393, 521, 10, 16

# nome: (striscia, fps, fotogramma fermo)
FIGURES = {
    "run": (SRC / "run.png", 30, 5),
    "walk": (SRC / "walk.png", 20, 7),
    **{n: (SRC / f"flow-batch/out/{n}/strip.png", fps, still) for n, fps, still in (
        ("intervals", 24, 0), ("recover", 12, 0), ("finish", 12, 29), ("race", 30, 0), ("laces", 12, 0),
        ("celebrate", 12, 18), ("stretch", 12, 0))},
}

# solo un tratto del ciclo (primo fotogramma, quanti): nelle ripetute i fotogrammi 24-55 sono cammino
TRATTI = {"intervals": (62, 27)}

meta = {}
for name, (path, fps, still) in FIGURES.items():
    alpha = Image.open(path).getchannel("A")
    count = alpha.width // W
    out = Image.new("L", (COLS * W, math.ceil(count / COLS) * H))
    for i in range(count):
        out.paste(alpha.crop((i * W, 0, (i + 1) * W, H)), ((i % COLS) * W, (i // COLS) * H))
    indexed = out.point([round(i * (LEVELS - 1) / 255) for i in range(256)])
    indexed.putpalette([0, 0, 0] * LEVELS)
    indexed.save(HERE / "anim" / f"{name}.png", bits=4, optimize=True,
                 transparency=bytes(round(i * 255 / (LEVELS - 1)) for i in range(LEVELS)))
    # riquadro dell'inchiostro su tutto il ciclo, in frazioni del fotogramma
    boxes = [alpha.crop((i * W, 0, (i + 1) * W, H)).point(lambda v: 255 if v > 40 else 0).getbbox()
             for i in range(count)]
    box = [min(b[0] for b in boxes) / W, min(b[1] for b in boxes) / H,
           max(b[2] for b in boxes) / W, max(b[3] for b in boxes) / H]
    start, length = TRATTI.get(name, (0, count))
    meta[name] = {"da": start, "n": length, "fps": fps, "still": still, "box": [round(v, 3) for v in box]}

(HERE / "anim.js").write_text(
    "// Generato da tools/pack_anim.py\nwindow.ANIM = " + json.dumps(meta, indent=1) + ";\n")
print(json.dumps(meta))
