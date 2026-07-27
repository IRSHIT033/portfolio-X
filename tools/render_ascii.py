#!/usr/bin/env python3
"""
plate.mp4 -> transparent ASCII exports.

Mirrors components/ascii-video.tsx: same grid, same colour grade, same
exposure/local-contrast blend, same monochrome palette, same matte handling.
Constants live in lib/ascii.ts — change them in both places.

The one deliberate difference: the browser approximates the local mean with a
3-pass box blur (O(n), cheap per frame); here we use a true Gaussian of the
same radius. Visually equivalent.

Outputs (into exports/ — these are deliverables, not site assets; only
plate.mp4 needs to live in public/):

    ascii.webm   VP9 + alpha   true transparency, Chrome/Firefox/Edge
    ascii.mp4    H.264         flattened onto the page black
    ascii.gif    transparent   coarser grid so glyphs stay legible small
    ascii.mov    ProRes 4444   --mov; alpha for editing tools, ~300 MB

ASCII is high-frequency detail, which is expensive to encode — the alpha WebM
lands around 10 MB for five seconds. That is the cost of the format, not a
misconfiguration.

Note: ffprobe reports ascii.webm as yuv420p and ffmpeg decodes its alpha as
fully opaque. That is an ffmpeg limitation — it does not read VP9's alpha
side-track. Browsers do; verified in Chrome, where the file decodes with
alpha 0..255. Do not "fix" the encode based on ffprobe output.

Run with the venv:  tools/.venv/bin/python tools/render_ascii.py
"""

import argparse
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

# ── must match lib/ascii.ts ────────────────────────────────────────────
RAMP = " .:-=+*#%@"
CHAR_ASPECT = 1.8
SATURATE, CONTRAST = 1.15, 1.05

EXPOSURE_LO, EXPOSURE_HI = 0.08, 0.69
BLUR_RADIUS = 6
DETAIL = 1.7
BASE = 0.60
GLOBAL_MIX = 0.30
PERCENTILE_MIX = 0.65
FLOOR = 0.13
MATTE_LO, MATTE_HI = 0.25, 0.75

PALETTE_STOPS = [(0.00, (0x2b, 0x09, 0x03)), (0.45, (0xf9, 0x48, 0x1f)), (1.00, (0xff, 0xd2, 0xb8))]

BLOOM_RADIUS, BLOOM_ALPHA = 6.0, 0.34
BG_RGB = (0x08, 0x08, 0x09)

# ── geometry ──────────────────────────────────────────────────────────
TW, TH = 15, 27           # glyph tile, px (27/15 = 1.8)
W, H = 576, 1024          # one half of the plate
FONT_PATH = "/System/Library/Fonts/Menlo.ttc"

ROOT = Path(__file__).resolve().parent.parent
PLATE = ROOT / "public" / "plate.mp4"
OUT = ROOT / "exports"
WORK = ROOT / "tools" / "frames"


def rows_for(cols: int) -> int:
    return max(2, round(cols * (H / W) / CHAR_ASPECT))


def build_palette() -> np.ndarray:
    xs = np.linspace(0, 1, 256)
    lut = np.zeros((256, 3), np.float32)
    for c in range(3):
        lut[:, c] = np.interp(xs, [s[0] for s in PALETTE_STOPS],
                              [s[1][c] for s in PALETTE_STOPS]) / 255.0
    return lut


def glyph_masks() -> np.ndarray:
    size = TW
    for probe in range(TW, TW * 4):
        if ImageFont.truetype(FONT_PATH, probe).getlength("M") > TW:
            break
        size = probe
    font = ImageFont.truetype(FONT_PATH, size)

    m = np.zeros((len(RAMP), TH, TW), np.float32)
    for i, ch in enumerate(RAMP):
        if ch == " ":
            continue
        im = Image.new("L", (TW, TH), 0)
        ImageDraw.Draw(im).text((TW / 2, TH / 2), ch, fill=255, font=font, anchor="mm")
        m[i] = np.asarray(im, np.float32) / 255.0
    return m


def grade(rgb: np.ndarray) -> np.ndarray:
    """CSS filter: saturate() -> contrast(), on 0..1 float."""
    s = SATURATE
    mat = np.array([
        [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s],
        [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s],
        [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s],
    ], np.float32)
    return np.clip(((rgb @ mat.T) - 0.5) * CONTRAST + 0.5, 0, 1)


def gaussian(a: np.ndarray, radius: float) -> np.ndarray:
    """Blur a float array, channel-wise, preserving range."""
    if a.ndim == 2:
        im = Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8))
        return np.asarray(im.filter(ImageFilter.GaussianBlur(radius)), np.float32) / 255.0
    out = np.empty_like(a)
    for c in range(a.shape[2]):
        out[:, :, c] = gaussian(a[:, :, c], radius)
    return out


def blur_rgba(rgba: np.ndarray, radius: float) -> np.ndarray:
    """Premultiply -> blur -> unpremultiply, so transparent pixels don't bleed."""
    a = rgba[..., 3:4]
    pm = gaussian(rgba[..., :3] * a, radius)
    ab = gaussian(a[..., 0], radius)[..., None]
    return np.dstack([pm / np.maximum(ab, 1e-4), ab])


def over(top: np.ndarray, bottom: np.ndarray) -> np.ndarray:
    """Straight-alpha source-over."""
    at, ab = top[..., 3:4], bottom[..., 3:4]
    a = at + ab * (1 - at)
    rgb = (top[..., :3] * at + bottom[..., :3] * ab * (1 - at)) / np.maximum(a, 1e-4)
    return np.dstack([rgb, a])


def render_sequence(cols: int, outdir: Path) -> tuple[int, int, int]:
    """Bake RGBA PNGs. -> (frame count, width, height)"""
    rows = rows_for(cols)
    masks, lut = glyph_masks(), build_palette()

    if outdir.exists():
        shutil.rmtree(outdir)
    outdir.mkdir(parents=True)

    proc = subprocess.Popen(
        ["ffmpeg", "-v", "error", "-i", str(PLATE), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        stdout=subprocess.PIPE,
    )
    assert proc.stdout is not None
    chunk = W * H * 2 * 3

    n = len(RAMP)
    idx = 0
    while True:
        raw = proc.stdout.read(chunk)
        if len(raw) < chunk:
            break

        plate = np.frombuffer(raw, np.uint8).reshape(H * 2, W, 3)
        frame, matte_full = plate[:H], plate[H:, :, 0]

        small = grade(np.asarray(
            Image.fromarray(frame).resize((cols, rows), Image.LANCZOS), np.float32) / 255.0)
        m_raw = np.asarray(
            Image.fromarray(matte_full).resize((cols, rows), Image.LANCZOS), np.float32) / 255.0
        matte = np.clip((m_raw - MATTE_LO) / (MATTE_HI - MATTE_LO), 0, 1)

        lum = small @ np.array([0.2126, 0.7152, 0.0722], np.float32)

        # matte-weighted local mean
        mean = gaussian(lum * matte, BLUR_RADIUS) / np.maximum(gaussian(matte, BLUR_RADIUS), 1e-3)

        stretched = np.clip((lum - EXPOSURE_LO) / (EXPOSURE_HI - EXPOSURE_LO), 0, 1)
        local = np.clip(BASE + (lum - mean) * DETAIL + (mean - 0.5) * GLOBAL_MIX, 0, 1)
        density = np.clip(stretched * PERCENTILE_MIX + local * (1 - PERCENTILE_MIX), 0, 1)
        density = np.where(matte > 0.02, np.maximum(density, FLOOR), density)

        ci = np.clip((density * n).astype(np.int32), 0, n - 1)
        color = lut[np.clip((density * 255).astype(np.int32), 0, 255)]
        cell_a = np.where(matte > 0.02, matte, 0.0)

        g = masks[ci]                                       # (rows, cols, TH, TW)
        rgb = g[..., None] * color[:, :, None, None, :]
        alpha = g * cell_a[:, :, None, None]

        rgb = rgb.transpose(0, 2, 1, 3, 4).reshape(rows * TH, cols * TW, 3)
        alpha = alpha.transpose(0, 2, 1, 3).reshape(rows * TH, cols * TW)
        sharp = np.dstack([np.divide(rgb, np.maximum(alpha, 1e-4)[..., None],
                                     out=np.zeros_like(rgb), where=alpha[..., None] > 1e-4),
                           alpha])

        glow = blur_rgba(sharp, BLOOM_RADIUS)
        glow[..., 3] *= BLOOM_ALPHA
        out = np.clip(over(sharp, glow), 0, 1)

        img = Image.fromarray((out * 255).astype(np.uint8), "RGBA")
        img = img.resize((W, H), Image.LANCZOS)
        img.save(outdir / f"f{idx:04d}.png")

        idx += 1
        if idx % 30 == 0:
            print(f"  {idx} frames", flush=True)

    proc.stdout.close()
    proc.wait()
    return idx, W, H


def run(cmd: list[str]) -> None:
    subprocess.run(cmd, check=True)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cols", type=int, default=80, help="grid columns for video exports")
    ap.add_argument("--gif-cols", type=int, default=48, help="coarser grid so the GIF stays legible")
    ap.add_argument("--gif-width", type=int, default=380)
    ap.add_argument("--gif-fps", type=int, default=15)
    ap.add_argument("--webm-crf", type=int, default=36)
    ap.add_argument("--mov", action="store_true", help="also emit ProRes 4444 (~300 MB)")
    args = ap.parse_args()

    if not PLATE.exists():
        print(f"missing {PLATE} — run tools/make_plate.py first", file=sys.stderr)
        return 1

    OUT.mkdir(exist_ok=True)

    # ── video exports ─────────────────────────────────────────────────
    print(f"baking video grid @ {args.cols} cols…", flush=True)
    n, w, h = render_sequence(args.cols, WORK)
    print(f"baked {n} frames ({args.cols}x{rows_for(args.cols)})", flush=True)

    src = str(WORK / "f%04d.png")

    webm = OUT / "ascii.webm"
    run(["ffmpeg", "-v", "error", "-y", "-framerate", "30", "-i", src,
         "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "0",
         "-crf", str(args.webm_crf), "-row-mt", "1", str(webm)])
    print(f"wrote {webm.name}", flush=True)

    if args.mov:
        mov = OUT / "ascii.mov"
        run(["ffmpeg", "-v", "error", "-y", "-framerate", "30", "-i", src,
             "-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p10le", str(mov)])
        print(f"wrote {mov.name}", flush=True)

    bg = "0x%02x%02x%02x" % BG_RGB
    mp4 = OUT / "ascii.mp4"
    run(["ffmpeg", "-v", "error", "-y", "-framerate", "30", "-i", src,
         "-filter_complex", f"color=c={bg}:s={w}x{h}:r=30[bg];[bg][0:v]overlay=shortest=1,format=yuv420p",
         "-c:v", "libx264", "-crf", "18", "-preset", "slow",
         "-movflags", "+faststart", str(mp4)])
    print(f"wrote {mp4.name}", flush=True)

    # ── gif: coarser grid, or the glyphs turn to mush when scaled down ──
    print(f"baking gif grid @ {args.gif_cols} cols…", flush=True)
    gwork = ROOT / "tools" / "frames_gif"
    render_sequence(args.gif_cols, gwork)

    gsrc = str(gwork / "f%04d.png")
    gif = OUT / "ascii.gif"
    pal = gwork / "palette.png"
    vf = f"fps={args.gif_fps},scale={args.gif_width}:-1:flags=lanczos"
    run(["ffmpeg", "-v", "error", "-y", "-framerate", "30", "-i", gsrc,
         "-vf", f"{vf},palettegen=max_colors=64:reserve_transparent=1", str(pal)])
    run(["ffmpeg", "-v", "error", "-y", "-framerate", "30", "-i", gsrc, "-i", str(pal),
         "-lavfi", f"{vf}[x];[x][1:v]paletteuse=alpha_threshold=128:dither=bayer:bayer_scale=3",
         "-loop", "0", str(gif)])
    pal.unlink()
    print(f"wrote {gif.name}", flush=True)

    for p in sorted(OUT.glob("ascii.*")):
        print(f"  {p.name:12s} {p.stat().st_size / 1e6:6.2f} MB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
