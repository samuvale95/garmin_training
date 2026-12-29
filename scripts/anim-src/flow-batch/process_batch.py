#!/usr/bin/env python3
"""Turn the Flow clips in clips/ into transparent looping strips under out/.

Run with a Python that has numpy, Pillow and scipy (~/personal/venvs/cad/bin/python).
Requires ffmpeg and img2webp; node with web/node_modules/sharp only to weigh the atlas.
Writes nothing outside out/.

    process_batch.py              all clips (4 processes), summary.json and overview.png
    process_batch.py race swim    only these clips, then rebuild summary and overview
"""

import json
import subprocess
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "flow-easy"))
from process_clip import (  # noqa: E402
    FRAME_HEIGHT as H, FRAME_WIDTH as W, WORK_HEIGHT, WORK_WIDTH,
    decode_masks, ffmpeg, write_preview, write_strip,
)

CLIPS, OUT = HERE / "clips", HERE / "out"
WEB = HERE.parents[2] / "web"
SOURCE_FPS = 24
MEAL_FPS = 12

# Strip pixels per source pixel that draws the Flow character at run.png's size
# (cap about 84 px wide, standing figure about 508 px high).
DRAWING_SCALE = 0.76
GROUND = 515          # exclusive bottom row of the contact line, as run/walk/idle
MARGIN = 2
# Stroke growth, in strip pixels per side, to match the line weight of run.png.
THICKEN = 0.5
THICKEN_OVERRIDE = {"swim": 0.7}     # thinner source lines than the other clips
# Marks detached from the figure are dropped when their longest side (source px) is below this.
DETACHED_SIDE = 22                   # hair wisps, motion dashes
DETACHED_SIDE_OVERRIDE = {"swim": 28}  # lone drops; the long wave strokes stay
# Second pass after scaling, in strip px: faint droplets that only come apart there.
STRIP_SPECK = {"swim": 14}

# Shadow masks that follow the back edge of each planted shoe in fartlek-02.
# Each entry gives the first row, the edge on that row and ten rows lower,
# and the left boundary (keeps the other shoe when both are on the floor).
FARTLEK_CONTACT_EDGES = {
    40: [(1084, 288, 326, 0)],
    42: [(1081, 305, 321, 0)],
    43: [(1082, 304, 319, 0)],
    44: [(1082, 307, 326, 0)],
    60: [(1092, 405, 430, 0)],
    61: [(1091, 376, 409, 0)],
    62: [(1092, 315, 339, 0)],
    63: [(1091, 301, 326, 0)],
    66: [(1089, 260, 283, 0)],
    67: [(1089, 252, 274, 0)],
    68: [(1088, 255, 280, 0)],
    69: [(1087, 245, 270, 0)],
    70: [(1088, 241, 255, 0)],
    71: [(1089, 231, 245, 0)],
    72: [(1089, 222, 239, 0)],
    73: [(1089, 218, 234, 0), (1083, 399, 425, 300)],
    74: [(1089, 216, 229, 0), (1085, 383, 420, 300)],
    75: [(1085, 360, 390, 300)],
    76: [(1085, 344, 373, 300)],
    77: [(1085, 331, 365, 300)],
    78: [(1085, 317, 356, 300)],
    79: [(1085, 306, 346, 285)],
}

# start, end: source frames (0-based), end excluded; `end` repeats the pose of `start`.
# head: cap size relative to the drink clip (template match, checked by eye).
# fit: run = contact line from the 90th percentile; stand = median bottom; width = swim.
# pose: source frame shown in overview.png.
# swap: {source frame: cleaner neighbour} for smeared drawings; used only on the take in `take`.
def clip(start, end, fps, head, fit="stand", step=1, pose=None, swap=None, take=1):
    return dict(start=start, end=end, fps=fps, head=head, fit=fit, step=step,
                pose=start if pose is None else pose, swap=swap or {}, take=take)


CONFIG = {
    # running: one full stride cycle (two steps)
    "tempo": clip(19, 48, 30, 1.02, "run", take=2,
                  swap={25: 24, 28: 29, 39: 38, 41: 42, 43: 44}),
    "long": clip(43, 75, 24, 1.02, "run", pose=50, take=2),
    "race": clip(50, 74, 30, 1.02, "run"),
    # rhythm really changes: whole clip; starts after the opening hold (frames 0-4)
    "intervals": clip(5, 94, 24, 1.00, "run",
                      swap={11: 10, 13: 14, 63: 62, 64: 65, 89: 90}),
    "fartlek": clip(40, 80, 30, 0.98, "run", pose=43, take=2,
                    swap={41: 42, 64: 63, 65: 66}),
    # one pedal revolution, one full arm stroke
    "bike": clip(57, 85, 24, 1.00),
    "swim": clip(50, 94, 24, 1.00, "width", pose=54),
    # calm actions: whole clip on twos
    "stretch": clip(9, 95, 12, 1.04, step=2, pose=30),
    "celebrate": clip(0, 95, 12, 0.98, step=2, pose=34,
                      swap={28: 30, 44: 42, 48: 49, 64: 62}),
    "laces": clip(0, 95, 12, 1.52, step=2),
    "drink": clip(0, 95, 12, 1.00, step=2, pose=44),
    "finish": clip(2, 96, 12, 0.98, step=2, pose=10, take=2,
                   swap={20: 18, 22: 23, 72: 71, 92: 93}),
    "recover": clip(0, 96, 12, 1.48, step=2, pose=40),
    "strength": clip(8, 88, 12, 0.96, step=2, pose=56, take=2,
                     swap={44: 46, 48: 49}),
}


def clean(mask, name, fit):
    """Drop codec specks and ground dashes; pixels of the drawing are left as they are."""
    alpha = np.frombuffer(mask, np.uint8).reshape(WORK_HEIGHT, WORK_WIDTH).copy()
    labels, count = ndimage.label(alpha > 0, structure=np.ones((3, 3)))
    if not count:
        return alpha, 0
    sizes = np.bincount(labels.ravel(), minlength=count + 1)
    sizes[0] = 0
    peaks = ndimage.maximum(alpha, labels, np.arange(1, count + 1))
    boxes = ndimage.find_objects(labels)
    drop = np.zeros(count + 1, bool)
    dashes = 0
    for index, box in enumerate(boxes, 1):
        height, width = box[0].stop - box[0].start, box[1].stop - box[1].start
        if peaks[index - 1] < 48 or sizes[index] < 4:
            drop[index] = True
        elif (fit == "run" and index != sizes.argmax() and height <= 14
              and width >= 2.5 * height and box[0].start > 940):
            drop[index] = True
            dashes += 1
    alpha[drop[labels]] = 0
    alpha = drop_detached(alpha, DETACHED_SIDE_OVERRIDE.get(name, DETACHED_SIDE))
    if name == "fartlek":
        # Contact shadows just under a sole: flat strong strokes of their own on the floor
        # rows. Their soft halo goes too; pixels touching any other strong stroke stay.
        strong = alpha >= 128
        labels, _ = ndimage.label(strong, structure=np.ones((3, 3)))
        flat = []
        for index, box in enumerate(ndimage.find_objects(labels), 1):
            height, width = box[0].stop - box[0].start, box[1].stop - box[1].start
            if box[0].start <= 985 or height > 13 or width < 2.5 * height:
                continue
            # A midsole line has the outsole under it; a ground stroke has nothing.
            if strong[box[0].stop:box[0].stop + 18, box[1]].any(0).mean() < 0.2:
                flat.append(index)
        if flat:
            shadow = np.isin(labels, flat)
            keep = ndimage.binary_dilation(strong & ~shadow, structure=np.ones((3, 3)))
            alpha[ndimage.binary_dilation(shadow, iterations=3) & ~keep] = 0
            dashes += len(flat)
        # Faint leftovers of those shadows: flat marks on the floor rows, apart from the figure.
        labels, _ = ndimage.label(alpha >= 24, structure=np.ones((3, 3)))
        largest = np.bincount(labels.ravel())[1:].argmax() + 1
        for index, box in enumerate(ndimage.find_objects(labels), 1):
            height, width = box[0].stop - box[0].start, box[1].stop - box[1].start
            if index != largest and box[0].start > 985 and height <= 14 and width >= 2.5 * height:
                mark = ndimage.binary_dilation(labels == index, iterations=3)
                alpha[mark & ((labels == index) | (labels == 0))] = 0
                dashes += 1
    return alpha, dashes


def drop_detached(alpha, side):
    """Erase small marks lying outside the figure; folds, face and laces are inside or joined."""
    square = np.ones((3, 3))
    labels, count = ndimage.label(alpha >= 24, structure=square)
    if count < 2:
        return alpha
    sizes = np.bincount(labels.ravel())
    sizes[0] = 0
    main = labels == sizes.argmax()
    body = ndimage.binary_fill_holes(ndimage.binary_closing(main, structure=square, iterations=6))
    drop = np.zeros(count + 1, bool)
    for index, box in enumerate(ndimage.find_objects(labels), 1):
        mark = labels[box] == index
        if max(mark.shape) < side and (mark & body[box]).sum() <= mark.sum() / 2:
            drop[index] = True
    marks = drop[labels]
    if marks.any():
        # The faint halo goes with its mark, never pixels touching a stroke that stays.
        keep = ndimage.binary_dilation((alpha >= 24) & ~marks, structure=square)
        alpha[ndimage.binary_dilation(marks, iterations=3) & ~keep] = 0
    return alpha


def thicken(strip, amount):
    """Grow every stroke by `amount` pixels per side; fractions blend with one full step."""
    cross = ndimage.generate_binary_structure(2, 1)[None]
    alpha = strip.astype(np.float32)
    while amount > 0:
        alpha += min(1.0, amount) * (ndimage.grey_dilation(alpha, footprint=cross) - alpha)
        amount -= 1
    return alpha.round().astype(np.uint8)


def source_clip(name):
    """Highest numbered take: <name>-NN.mp4 wins over <name>.mp4, which counts as take 1."""
    takes = {1: CLIPS / f"{name}.mp4"} if (CLIPS / f"{name}.mp4").exists() else {}
    for path in CLIPS.glob(f"{name}-*.mp4"):
        number = path.stem[len(name) + 1:]
        if number.isdigit():
            takes[int(number)] = path
    if not takes:
        return None, 0
    number = max(takes)
    return takes[number], number


def centroid(alpha):
    weight = alpha.astype(float)
    total = weight.sum()
    return ((weight.sum(0) * np.arange(weight.shape[1])).sum() / total,
            (weight.sum(1) * np.arange(weight.shape[0])).sum() / total)


def read_strip(path):
    alpha = np.array(Image.open(path).convert("LA"))[..., 1]
    return alpha.reshape(H, -1, W).transpose(1, 0, 2)


ATLAS_SCRIPT = """
const fs = require('node:fs'), sharp = require('sharp');
const [sw, sh, fw, fh, cols, pad, width, height] = process.argv.slice(1).map(Number);
const alpha = fs.readFileSync(0), rgba = Buffer.alloc(width * height * 4);
(async () => {
  for (let at = 0, i = 0; at < alpha.length; at += sw * sh, i++) {
    const frame = await sharp(alpha.subarray(at, at + sw * sh), { raw: { width: sw, height: sh, channels: 1 } })
      .resize(fw, fh, { fit: 'fill' }).greyscale().raw().toBuffer();
    const x = (i % cols) * (fw + 2 * pad) + pad, y = Math.floor(i / cols) * (fh + 2 * pad) + pad;
    for (let row = 0; row < fh; row++)
      for (let col = 0; col < fw; col++) rgba[((y + row) * width + x + col) * 4 + 3] = frame[row * fw + col];
  }
  fs.writeFileSync(1, await sharp(rgba, { raw: { width, height, channels: 4 } })
    .toColourspace('b-w').png({ adaptiveFiltering: true }).toBuffer());
})().catch(error => { console.error(error); process.exitCode = 1; });
"""


def atlas_weight(frames):
    """Size in bytes of the 228x302 atlas, packed like render_sports.write_atlas (nothing saved)."""
    width, height = 5 * 236, -(-len(frames) // 5) * 310
    png = subprocess.run(
        ["node", "-e", ATLAS_SCRIPT, *map(str, (W, H, 228, 302, 5, 4, width, height))],
        cwd=WEB, input=frames.tobytes(), check=True, capture_output=True,
    ).stdout
    return len(png), [width, height]


def paint(alpha):
    return Image.fromarray(255 - alpha)


def process_meal(source):
    """Keep the original ink, including the thin steam and the painted shadow."""
    masks = decode_masks(source, SOURCE_FPS)
    frames = np.frombuffer(b"".join(masks[::SOURCE_FPS // MEAL_FPS]), np.uint8)
    frames = frames.reshape(-1, WORK_HEIGHT, WORK_WIDTH).copy()

    # Use the full excursion, including source frames between output samples.
    envelope = np.frombuffer(b"".join(masks), np.uint8).reshape(-1, WORK_HEIGHT, WORK_WIDTH).max(0)
    y, x = np.nonzero(envelope)
    left, right, top, bottom = x.min(), x.max() + 1, y.min(), y.max() + 1
    side = max(right - left, bottom - top) + 32
    x0, y0 = (left + right - side) // 2, (top + bottom - side) // 2
    box = (x0, y0, x0 + side, y0 + side)

    # The fork is back in its opening pose by the tail. Fade only the steam
    # around it, excluding the handle's diagonal, bottle and food below it.
    yy, xx = np.ogrid[:WORK_HEIGHT, :WORK_WIDTH]
    fork_x = np.interp(yy, [490, 530, 610, 670], [238, 251, 282, 318])
    outside_fork = (yy < 480) | (np.abs(xx - fork_x) > 24)
    steam = outside_fork & (xx < 452) & (yy < 670)
    opening_steam = frames[0][steam].astype(float)
    for frame, mix in zip(frames[-7:], np.linspace(0, 1, 7)):
        frame[steam] = np.rint((1 - mix) * frame[steam] + mix * opening_steam)

    directory = OUT / "meal"
    directory.mkdir(parents=True, exist_ok=True)
    strip = Image.new("LA", (side * len(frames), side))
    for index, frame in enumerate(frames):
        tile = Image.new("LA", (side, side))
        tile.putalpha(Image.fromarray(frame).crop(box))
        strip.paste(tile, (index * side, 0))
    path = directory / "strip.png"
    strip.save(path)

    result = {
        "source": source.name, "fps": MEAL_FPS, "frames": len(frames),
        "source_frames": [0, len(masks)], "source_frame_size": [int(side), int(side)],
        "source_crop": list(map(int, box)), "strip_bytes": path.stat().st_size,
    }
    (directory / "metrics.json").write_text(json.dumps(result, indent=2) + "\n")
    return "meal", result


def contact_rows(frames):
    return np.array([np.nonzero((frame > 127).any(1))[0].max() + 1 for frame in frames])


def process(name):
    source, take = source_clip(name)
    if name == "meal":
        return process_meal(source)
    config = CONFIG[name]
    masks = decode_masks(source, SOURCE_FPS)
    start, end, fit = config["start"], config["end"], config["fit"]
    picks = list(range(start, end, config["step"]))
    if take == config["take"]:
        picks = [config["swap"].get(index, index) for index in picks]
    needed = set(picks) | {start, min(end, len(masks) - 1)}
    cleaned = {index: clean(masks[index], name, fit) for index in needed}
    if source.name == "fartlek-02.mp4":
        for index in needed & FARTLEK_CONTACT_EDGES.keys():
            alpha, dashes = cleaned[index]
            edges = FARTLEK_CONTACT_EDGES[index]
            for top, first_x, next_x, left in edges:
                for row in range(top, 1110):
                    edge = round(first_x + (next_x - first_x) * (row - top) / 10)
                    alpha[row, left:edge] = 0
            cleaned[index] = alpha, dashes + len(edges)
    frames = np.stack([cleaned[index][0] for index in picks])

    vertical_ratio = 1.0
    if name == "fartlek" and take == config["take"]:
        # Keep the quick hop, shortening its flight so the figure can fill the frame.
        # These shifts stay inside the source padding. The raised hand needs a little
        # extra headroom even after the flight is shortened.
        feet = contact_rows(frames)
        shifts = np.rint(0.68 * (np.percentile(feet, 90) - feet)).astype(int)
        frames = np.stack([np.roll(frame, shift, axis=0) for frame, shift in zip(frames, shifts)])
        vertical_ratio = 0.90

    # One box, one scale and one offset for the whole clip.
    envelope = frames.max(0) >= 24
    rows, columns = np.nonzero(envelope)
    left, right, top, bottom = columns.min(), columns.max() + 1, rows.min(), rows.max() + 1
    width, height = right - left, bottom - top
    contact = np.percentile(contact_rows(frames), 90 if fit == "run" else 50)
    wanted = DRAWING_SCALE / config["head"]
    limits = [(W - 2 * MARGIN) / width, (H - 2 * MARGIN) / (height * vertical_ratio)]
    if fit == "width":
        scale = min(limits)
    else:
        scale = min(wanted, *limits, (GROUND - MARGIN) / ((contact - top) * vertical_ratio))
    out_width, out_height = int(width * scale), int(height * scale * vertical_ratio)

    body_x = np.median([centroid(frame)[0] for frame in frames])
    target_x = run_centre()
    x = round(target_x - (body_x - left) * scale)
    x = max(MARGIN, min(x, W - MARGIN - out_width))
    if fit == "width":
        x, y = (W - out_width) // 2, (H - out_height) // 2
    else:
        y = round(GROUND - (contact - top) * scale * vertical_ratio)
        y = max(MARGIN, min(y, H - MARGIN - out_height))

    scaled = ffmpeg(["-f", "rawvideo", "-pixel_format", "gray", "-video_size", f"{width}x{height}",
                     "-i", "-", "-vf", f"scale={out_width}:{out_height}:flags=lanczos",
                     "-f", "rawvideo", "-pix_fmt", "gray", "-"],
                    data=frames[:, top:bottom, left:right].tobytes())
    scaled = np.frombuffer(scaled, np.uint8).reshape(-1, out_height, out_width).copy()
    scaled[scaled < 24] = 0
    strip = np.zeros((len(picks), H, W), np.uint8)
    strip[:, y:y + out_height, x:x + out_width] = scaled
    if name in STRIP_SPECK:
        strip = np.stack([drop_detached(frame.copy(), STRIP_SPECK[name]) for frame in strip])
    stroke = THICKEN_OVERRIDE.get(name, THICKEN)
    strip = thicken(strip, stroke)

    directory = OUT / name
    directory.mkdir(parents=True, exist_ok=True)
    raw = [frame.tobytes() for frame in strip]
    write_strip(directory / "strip.png", raw)
    with tempfile.TemporaryDirectory(prefix=".preview-", dir=directory) as temp:
        write_preview(Path(temp), raw, config["fps"])
        (Path(temp) / "preview.webp").replace(directory / "preview.webp")

    sheet = Image.new("L", (W * 6, H * 2), 255)
    draw = ImageDraw.Draw(sheet)
    for i in range(12):
        k = i * len(picks) // 12
        px, py = i % 6 * W, i // 6 * H
        sheet.paste(paint(strip[k]), (px, py))
        draw.text((px + 8, py + 8), f"{k + 1}/{len(picks)}", fill=90)
        draw.rectangle([px, py, px + W - 1, py + H - 1], outline=200)
    sheet.save(directory / "sheet.png")

    values = strip.astype(np.int16)
    steps = [np.abs(values[i + 1] - values[i]).mean() for i in range(len(values) - 1)]
    seam = np.abs(values[0] - values[-1]).mean()
    first, again = centroid(cleaned[start][0]), centroid(cleaned[min(end, len(masks) - 1)][0])
    ink_rows, ink_columns = np.nonzero(strip.max(0))
    weight, size = atlas_weight(strip)
    result = {
        "source": source.name,
        "thicken_px": stroke,
        "fps": config["fps"],
        "frames": len(picks),
        "duration_s": round(len(picks) / config["fps"], 3),
        "source_frames": [start, end],
        "source_frame_count": end - start,
        "scale": round(float(scale), 4),
        "character_size_vs_run_pct": round(float(100 * scale / wanted)),
        "seam_diff": round(float(seam), 2),
        "mean_step_diff": round(float(np.mean(steps)), 2),
        "seam_to_mean": round(float(seam / np.mean(steps)), 2),
        "drift_px": [round(float((again[0] - first[0]) * scale), 1),
                     round(float((again[1] - first[1]) * scale), 1)],
        "margins_px": {"left": int(ink_columns.min()), "top": int(ink_rows.min()),
                       "right": int(W - 1 - ink_columns.max()), "bottom": int(H - 1 - ink_rows.max())},
        "ink_kept_ratio": round(float(strip.sum() / (frames.sum() * scale * scale * vertical_ratio)), 3),
        "ground_dashes_removed": int(sum(cleaned[i][1] for i in picks)),
        "atlas_228x302_bytes": weight,
        "atlas_size": size,
        "strip_bytes": (directory / "strip.png").stat().st_size,
    }
    (directory / "metrics.json").write_text(json.dumps(result, indent=2) + "\n")
    return name, result


def run_centre():
    """Median horizontal centre of the ink in run.png, so bodies line up between clips."""
    return float(np.median([centroid(frame)[0] for frame in read_strip(HERE.parent / "run.png")]))


def collect():
    summary, poses = {}, []
    for name, config in CONFIG.items():
        path = OUT / name / "metrics.json"
        if not path.exists():
            continue
        summary[name] = json.loads(path.read_text())
        frames = read_strip(OUT / name / "strip.png")
        start, end = config["start"], config["end"]
        k = min(len(frames) - 1, round((config["pose"] - start) * len(frames) / (end - start)))
        poses.append((name, frames[k]))
    meal_metrics = OUT / "meal" / "metrics.json"
    if meal_metrics.exists():
        meal = summary["meal"] = json.loads(meal_metrics.read_text())
        width, height = meal["source_frame_size"]
        with Image.open(OUT / "meal" / "strip.png") as strip:
            poses.append(("meal", np.array(strip.getchannel("A").crop((0, 0, width, height)))))
    (OUT / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    poses.insert(0, ("run (riferimento)", read_strip(HERE.parent / "run.png")[0]))
    cell_w, cell_h = 168 + 16, 223 + 24
    overview = Image.new("L", (cell_w * 5, cell_h * -(-len(poses) // 5)), 255)
    draw = ImageDraw.Draw(overview)
    for i, (name, frame) in enumerate(poses):
        x, y = i % 5 * cell_w, i // 5 * cell_h
        if name == "meal":
            overview.paste(paint(frame).resize((168, 168), Image.LANCZOS), (x + 8, y + 45))
        else:
            overview.paste(paint(frame).resize((168, 223), Image.LANCZOS), (x + 8, y + 18))
            draw.line([x + 8, y + 18 + round(GROUND * 223 / H), x + 176, y + 18 + round(GROUND * 223 / H)], fill=215)
        draw.text((x + 8, y + 4), name, fill=60)
    overview.save(OUT / "overview.png")


def main():
    available = (*CONFIG, "meal")
    names = sys.argv[1:] or available
    unknown = [name for name in names if name not in available]
    if unknown:
        raise SystemExit(f"unknown clips: {', '.join(unknown)}")
    takes = {name: source_clip(name) for name in names}
    missing = [name for name in names if not takes[name][0]]
    for name, (path, take) in takes.items():
        if name != "meal" and path and take != CONFIG[name]["take"]:
            print(f"{name}: using {path.name}; CONFIG was tuned on take {CONFIG[name]['take']}")
    if missing:
        print("missing clips:", ", ".join(missing))
    with ProcessPoolExecutor(max_workers=4) as pool:
        for name, r in pool.map(process, [n for n in names if n not in missing]):
            if name == "meal":
                print(f"{name:10} {r['frames']:2}f @{r['fps']:2}  crop {r['source_crop']}")
                continue
            print(f"{name:10} {r['frames']:2}f @{r['fps']:2}  seam/step {r['seam_to_mean']:.2f}  "
                  f"drift {r['drift_px']}  size {r['character_size_vs_run_pct']}%  "
                  f"margins {list(r['margins_px'].values())}  ink {r['ink_kept_ratio']}  "
                  f"atlas {r['atlas_228x302_bytes'] // 1024} KB")
    collect()


if __name__ == "__main__":
    main()
