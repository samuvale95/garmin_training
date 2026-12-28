#!/usr/bin/env python3
"""Turn a white-background running clip into a Passo strip and looping WebP.

Run with the project's .venv/bin/python. Requires ffmpeg and libwebp's img2webp.
"""

import argparse
import math
import shutil
import struct
import subprocess
import tempfile
import zlib
from pathlib import Path


WORK_WIDTH, WORK_HEIGHT = 720, 1280
REFERENCE = Path(__file__).resolve().parents[1] / "run.png"
FRAME_WIDTH, FRAME_HEIGHT = 393, 521
# Levels of 232 and above are paper or compression specks: a single speck would widen the shared box.
LUMA_TO_ALPHA = bytes(max(0, round((232 - value) * 255 / 232)) for value in range(256))


def ffmpeg(arguments, *, data=None):
    command = ["ffmpeg", "-hide_banner", "-loglevel", "error", *arguments]
    return subprocess.run(command, input=data, capture_output=True, check=True).stdout


def decode_masks(source, fps):
    filters = (
        f"fps={fps},scale={WORK_WIDTH}:{WORK_HEIGHT}:"
        "force_original_aspect_ratio=decrease:reset_sar=1,format=gray,"
        f"pad={WORK_WIDTH}:{WORK_HEIGHT}:(ow-iw)/2:(oh-ih)/2:white"
    )
    luma = ffmpeg(["-i", str(source), "-map", "0:v:0", "-vf", filters, "-an",
                   "-f", "rawvideo", "-pix_fmt", "gray", "-"])
    frame_size = WORK_WIDTH * WORK_HEIGHT
    return [
        luma[offset:offset + frame_size].translate(LUMA_TO_ALPHA)
        for offset in range(0, len(luma), frame_size)
    ]


def frame_signature(mask):
    return b"".join(
        mask[row * WORK_WIDTH:(row + 1) * WORK_WIDTH:8]
        for row in range(0, WORK_HEIGHT, 8)
    )


def best_loop(masks, fps):
    """Match poses roughly one running stride apart, ending before the repeated pose."""
    if len(masks) < 3:
        raise ValueError("the clip must contain at least three sampled frames")
    if len(masks) == 3:
        return 0, 3

    signatures = [frame_signature(mask) for mask in masks]
    ink = [sum(frame) for frame in signatures]
    shortest = min(len(masks) - 1, max(3, round(0.65 * fps)))
    longest = min(len(masks) - 1, max(shortest, round(1.6 * fps)))
    best = None
    for start, first in enumerate(signatures[:-shortest]):
        for end in range(start + shortest, min(len(masks), start + longest + 1)):
            span = end - start
            if not (ink[start] and ink[end]):
                continue
            middle = signatures[start + span // 2]
            # A static hold can match exactly. Require movement somewhere in the window.
            if first == middle and all(first == pose for pose in signatures[start + 1:end]):
                continue
            seam = sum(abs(a - b) for a, b in zip(first, signatures[end]))
            score = seam / (ink[start] + ink[end]) + 0.04 * abs(span / fps - 1.1)
            candidate = score, start, end
            if best is None or candidate < best:
                best = candidate
    if best is None:
        raise ValueError("could not find a moving loop with visible ink at both ends")
    return best[1], best[2]


def vertical_extent(mask, width):
    """Top and bottom (exclusive) rows holding solid ink."""
    solid = mask.translate(bytes(value > 127 for value in range(256)))
    first, last = solid.find(1), solid.rfind(1)
    if first < 0:
        raise ValueError("no visible ink in a frame")
    return first // width, last // width + 1


def median_figure(masks, width):
    """Median figure height and foot line across frames."""
    extents = [vertical_extent(mask, width) for mask in masks]
    heights = sorted(bottom - top for top, bottom in extents)
    bottoms = sorted(bottom for _, bottom in extents)
    return heights[len(heights) // 2], bottoms[len(bottoms) // 2]


def reference_figure(reference):
    data = ffmpeg(["-i", str(reference), "-vf", "format=ya8,alphaextract,format=gray",
                   "-f", "rawvideo", "-pix_fmt", "gray", "-"])
    width = len(data) // FRAME_HEIGHT
    frames = [
        b"".join(data[y * width + x:y * width + x + FRAME_WIDTH] for y in range(FRAME_HEIGHT))
        for x in range(0, width, FRAME_WIDTH)
    ]
    return median_figure(frames, FRAME_WIDTH)


def fit_frames(masks):
    """Scale all frames alike so height and foot line match the reference runner."""
    # One shared box and scale preserve head movement and foot placement.
    envelope = bytes(map(max, zip(*masks)))
    left, top, right, bottom = WORK_WIDTH, WORK_HEIGHT, 0, 0
    for y in range(WORK_HEIGHT):
        row = envelope[y * WORK_WIDTH:(y + 1) * WORK_WIDTH]
        trimmed = row.strip(b"\0")
        if trimmed:
            offset = row.index(trimmed)
            left, right = min(left, offset), max(right, offset + len(trimmed))
            top, bottom = min(top, y), y + 1
    if right <= left:
        raise ValueError("no visible ink in selected frames")

    target_height, target_bottom = reference_figure(REFERENCE)
    figure_height, figure_bottom = median_figure(masks, WORK_WIDTH)
    width, height = right - left, bottom - top
    scale = min(target_height / figure_height,
                (FRAME_WIDTH - 4) / width, (FRAME_HEIGHT - 4) / height)
    out_width, out_height = round(width * scale), round(height * scale)
    x = (FRAME_WIDTH - out_width) // 2
    y = round(target_bottom - (figure_bottom - top) * scale)
    y = max(2, min(y, FRAME_HEIGHT - 2 - out_height))

    cropped = b"".join(
        mask[row * WORK_WIDTH + left:row * WORK_WIDTH + right]
        for mask in masks for row in range(top, bottom)
    )
    fitted = ffmpeg(["-f", "rawvideo", "-pixel_format", "gray", "-video_size", f"{width}x{height}",
                     "-i", "-", "-vf", f"scale={out_width}:{out_height}:flags=lanczos",
                     "-f", "rawvideo", "-pix_fmt", "gray", "-"], data=cropped)
    # Drop resampling ringing and codec haze (under 10% opacity).
    fitted = fitted.translate(bytes(0 if value < 24 else value for value in range(256)))
    print(f"Scale {scale:.4f} (source pixels to strip), offset x={x} y={y}")
    frames = []
    for start in range(0, len(fitted), out_width * out_height):
        canvas = bytearray(FRAME_WIDTH * FRAME_HEIGHT)
        for row in range(out_height):
            at = (y + row) * FRAME_WIDTH + x
            source = start + row * out_width
            canvas[at:at + out_width] = fitted[source:source + out_width]
        frames.append(bytes(canvas))
    return frames


def png_chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


def write_strip(destination, masks):
    """Write PNG color type 4 (gray + alpha), with black ink and horizontal frames."""
    width = FRAME_WIDTH * len(masks)
    pixels = bytearray((width * 2 + 1) * FRAME_HEIGHT)
    for row in range(FRAME_HEIGHT):
        start = row * FRAME_WIDTH
        row_alpha = b"".join(mask[start:start + FRAME_WIDTH] for mask in masks)
        offset = row * (width * 2 + 1)
        pixels[offset + 2:offset + 2 * width + 1:2] = row_alpha

    header = struct.pack(">IIBBBBB", width, FRAME_HEIGHT, 8, 4, 0, 0, 0)
    destination.write_bytes(
        b"\x89PNG\r\n\x1a\n" + png_chunk(b"IHDR", header)
        + png_chunk(b"IDAT", zlib.compress(pixels)) + png_chunk(b"IEND", b"")
    )


def write_preview(directory, masks, fps):
    arguments = ["img2webp", "-loop", "0", "-m", "1"]
    for index, mask in enumerate(masks):
        path = directory / f"frame-{index:04d}.png"
        write_strip(path, [mask])
        duration = round((index + 1) * 1000 / fps) - round(index * 1000 / fps)
        arguments.extend(["-d", str(duration), str(path)])
    subprocess.run([*arguments, "-o", str(directory / "preview.webp")], capture_output=True, check=True)


def process(source, output, fps, frame_count):
    protected = (Path(__file__).resolve().parents[3] / "web/public/anim").resolve()
    if output.is_relative_to(protected):
        raise ValueError(f"choose an output directory outside {protected}")
    for program in ("ffmpeg", "img2webp"):
        if shutil.which(program) is None:
            raise ValueError(f"required executable not found: {program}")

    masks = decode_masks(source, fps)
    start, end = best_loop(masks, fps)
    span = end - start
    count = frame_count if frame_count is not None else span
    selected = [masks[start + index * span // count] for index in range(count)]
    fitted = fit_frames(selected)

    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".process-clip-", dir=output) as temp:
        staging = Path(temp)
        write_strip(staging / "strip.png", fitted)
        write_preview(staging, fitted, fps)
        for name in ("strip.png", "preview.webp"):
            (staging / name).replace(output / name)

    print(f"Loop: source frames [{start}, {end}) at {fps:g} fps; "
          f"{count} frames of {FRAME_WIDTH}x{FRAME_HEIGHT} written to {output}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="input MP4")
    parser.add_argument("output", type=Path, help="directory for strip.png and preview.webp")
    parser.add_argument("--fps", type=float, default=24, help="sampling and playback fps (default: 24)")
    parser.add_argument("--frames", type=int, help="resample the selected cycle to this many frames")
    args = parser.parse_args()
    if not math.isfinite(args.fps) or not 1 <= args.fps <= 120:
        parser.error("--fps must be between 1 and 120")
    if args.frames is not None and args.frames < 2:
        parser.error("--frames must be at least 2")
    try:
        process(args.input.resolve(), args.output.resolve(), args.fps, args.frames)
    except subprocess.CalledProcessError as error:
        parser.exit(1, f"{error.cmd[0]}: {error.stderr.decode(errors='replace').strip()}\n")
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
