#!/usr/bin/env python3
"""
source/portrait.png -> public/cloud.png

Bakes the portrait into a compact "cloud" texture the browser reads once and
then renders as a rotatable field of glyphs. One pixel per ASCII cell:

    R  density   which glyph to draw (0..255 -> ramp index)
    G  depth     Z displacement
    B  coverage  how opaque the cell is
    A  255       always — a transparent PNG would be premultiplied on canvas
                 readback and corrupt R/G in the soft edges

Depth is estimated, not measured. There is no monocular depth model in this
pipeline, so it is composed from two cues that happen to agree well on a
portrait:

  * a silhouette dome — the euclidean distance transform inside the matte,
    which gives head and shoulders their rounded volume
  * shape-from-shading — luminance, split into a broad term (overall form)
    and a high-passed term (nose bridge, lips, brow ridge)

That is an approximation. It holds up because the piece only rotates ±18°;
it would fall apart at a profile view.

Run with the venv:  tools/.venv/bin/python tools/make_cloud.py
"""

import argparse
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from scipy.ndimage import distance_transform_edt

# ── must match lib/cloud.ts ───────────────────────────────────────────
RAMP = " .:-=+*#%@"
COLS = 80
CHAR_ASPECT = 1.8

# Depth composition. Swept in tools/sweep_cloud.py: a dome-dominant mix
# sculpts the face into an abstract mass, while a relief-dominant mix keeps
# the eye/nose/lip structure readable at rest and still parallaxes convincingly.
# These weights sit between the two.
DOME_W, BROAD_W, DETAIL_W = 0.28, 0.45, 0.27
DOME_POW = 0.55
BROAD_BLUR, DETAIL_BLUR = 9.0, 2.0
DEPTH_SMOOTH = 1.2

# projection (must match lib/cloud.ts)
Z_AMP = 0.34
PERSP_K = 0.44

# density tone map (luminance inside the matte -> glyph)
EXPOSURE_LO, EXPOSURE_HI = 0.06, 0.92
FLOOR = 0.14
MATTE_LO, MATTE_HI = 0.30, 0.72

PALETTE_STOPS = [(0.00, (0x2b, 0x09, 0x03)), (0.45, (0xf9, 0x48, 0x1f)), (1.00, (0xff, 0xd2, 0xb8))]

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "source" / "portrait.png"
OUT = ROOT / "public" / "cloud.png"
FONT_PATH = "/System/Library/Fonts/Menlo.ttc"


def build_palette() -> np.ndarray:
    xs = np.linspace(0, 1, 256)
    lut = np.zeros((256, 3), np.float32)
    for c in range(3):
        lut[:, c] = np.interp(xs, [t[0] for t in PALETTE_STOPS],
                              [t[1][c] for t in PALETTE_STOPS]) / 255.0
    return lut


def crop_to_subject(im: Image.Image, pad: float = 0.02) -> Image.Image:
    """The source has the subject in the bottom-left with a large empty field."""
    a = np.asarray(im)[..., 3]
    ys, xs = np.where(a > 16)
    x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
    px = int((x1 - x0) * pad)
    py = int((y1 - y0) * pad)
    return im.crop((
        max(0, x0 - px), max(0, y0 - py),
        min(im.width, x1 + px + 1), min(im.height, y1 + py + 1),
    ))


def blur(a: np.ndarray, r: float) -> np.ndarray:
    lo, hi = float(a.min()), float(a.max())
    span = max(hi - lo, 1e-6)
    im = Image.fromarray(((a - lo) / span * 255).astype(np.uint8))
    out = np.asarray(im.filter(ImageFilter.GaussianBlur(r)), np.float32) / 255.0
    return out * span + lo


def norm(a: np.ndarray, mask: np.ndarray) -> np.ndarray:
    if not mask.any():
        return np.zeros_like(a)
    lo, hi = np.percentile(a[mask], 2), np.percentile(a[mask], 98)
    return np.clip((a - lo) / max(hi - lo, 1e-6), 0, 1)


def build(cols: int, dome_w=DOME_W, broad_w=BROAD_W, detail_w=DETAIL_W,
          gamma=1.0, src: Path = SRC, auto_exposure: bool = False):
    im = crop_to_subject(Image.open(src).convert("RGBA"))
    rows = max(2, round(cols * (im.height / im.width) / CHAR_ASPECT))

    small = np.asarray(im.resize((cols, rows), Image.LANCZOS), np.float32) / 255.0
    rgb, m_raw = small[..., :3], small[..., 3]

    matte = np.clip((m_raw - MATTE_LO) / (MATTE_HI - MATTE_LO), 0, 1)
    inside = matte > 0.5

    lum = rgb @ np.array([0.2126, 0.7152, 0.0722], np.float32)

    # ── density ───────────────────────────────────────────────────────
    # EXPOSURE_LO/HI are hand-set for the portrait, whose luminance already
    # spans most of the range. Any other subject probably does not: the oni
    # artwork sits in a narrow mid-grey band and mapped through the fixed
    # constants it used only the bottom third of the ramp, so most of the mask
    # came out as '-' and '=' and the piece read as flat and dim.
    lo, hi = EXPOSURE_LO, EXPOSURE_HI
    if auto_exposure and (m_raw > 0.5).any():
        lo, hi = np.percentile(lum[m_raw > 0.5], (2, 98))
    density = np.clip((lum - lo) / max(hi - lo, 1e-6), 0, 1)
    density = np.power(density, gamma)
    density = np.where(matte > 0.02, np.maximum(density, FLOOR), 0.0)

    # ── depth ─────────────────────────────────────────────────────────
    dome = distance_transform_edt(inside).astype(np.float32)
    dome = norm(dome, inside) ** DOME_POW

    lum_n = norm(lum, inside)
    broad = norm(blur(lum_n * matte, BROAD_BLUR), inside)
    detail = np.clip((lum_n - blur(lum_n, DETAIL_BLUR)) * 2.5 + 0.5, 0, 1)

    depth = dome_w * dome + broad_w * broad + detail_w * detail
    depth = blur(depth, DEPTH_SMOOTH)
    depth = np.where(inside, norm(depth, inside), 0.0)

    return cols, rows, density, depth, matte, im


def write_cloud(cols, rows, density, depth, matte) -> None:
    out = np.zeros((rows, cols, 4), np.uint8)
    out[..., 0] = np.clip(density * 255, 0, 255)
    out[..., 1] = np.clip(depth * 255, 0, 255)
    out[..., 2] = np.clip(matte * 255, 0, 255)
    out[..., 3] = 255
    Image.fromarray(out, "RGBA").save(OUT)


# ── preview: prove the depth reads as 3D before wiring up the browser ──
def glyph_masks(tw: int, th: int) -> np.ndarray:
    size = tw
    for probe in range(tw, tw * 4):
        if ImageFont.truetype(FONT_PATH, probe).getlength("M") > tw:
            break
        size = probe
    font = ImageFont.truetype(FONT_PATH, size)
    m = np.zeros((len(RAMP), th, tw), np.float32)
    for i, ch in enumerate(RAMP):
        if ch == " ":
            continue
        g = Image.new("L", (tw, th), 0)
        ImageDraw.Draw(g).text((tw / 2, th / 2), ch, fill=255, font=font, anchor="mm")
        m[i] = np.asarray(g, np.float32) / 255.0
    return m


def preview(cols, rows, density, depth, matte, yaw_deg, pitch_deg, tw=9, th=16,
            z_amp=Z_AMP, persp_k=PERSP_K):
    """Software version of the browser renderer: rotate, project, painter's sort.

    Glyph size must match column spacing or the cells overlap and the portrait
    reads as a blob, so the canvas is sized from the grid rather than fixed.
    """
    masks = glyph_masks(tw, th)
    lut = build_palette()
    n = len(RAMP)
    aspect_y = (rows / cols) * CHAR_ASPECT
    scale = cols * tw
    W = int(scale * 1.30)
    Hh = int(scale * aspect_y * 1.30)
    canvas = np.zeros((Hh, W, 3), np.float32)

    yaw, pitch = np.radians(yaw_deg), np.radians(pitch_deg)
    cy, sy = np.cos(yaw), np.sin(yaw)
    cp, sp = np.cos(pitch), np.sin(pitch)

    aspect = rows / cols
    cells = []
    for r in range(rows):
        for c in range(cols):
            if matte[r, c] <= 0.02:
                continue
            x = (c / (cols - 1) - 0.5)
            y = (r / (rows - 1) - 0.5) * aspect * CHAR_ASPECT
            z = (depth[r, c] - 0.5) * z_amp

            x1 = x * cy + z * sy
            z1 = -x * sy + z * cy
            y2 = y * cp - z1 * sp
            z2 = y * sp + z1 * cp

            persp = 1.0 / (1.0 + z2 * persp_k)
            cells.append((z2, x1 * persp, y2 * persp, density[r, c], matte[r, c], persp))

    cells.sort(key=lambda t: -t[0])  # far first

    for z2, px, py, d, a, persp in cells:
        sx = int(W / 2 + px * scale)
        sy_ = int(Hh / 2 + py * scale)
        ci = min(n - 1, int(d * n))
        if RAMP[ci] == " ":
            continue
        g = masks[ci] * a * min(1.5, persp)
        y0, x0 = sy_ - th // 2, sx - tw // 2
        if y0 < 0 or x0 < 0 or y0 + th > Hh or x0 + tw > W:
            continue
        tile = np.clip(g, 0, 1)[..., None] * lut[min(255, int(d * 255))]
        region = canvas[y0:y0 + th, x0:x0 + tw]
        np.maximum(region, tile, out=region)

    return Image.fromarray((np.clip(canvas, 0, 1) * 255).astype(np.uint8))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cols", type=int, default=COLS)
    ap.add_argument("--preview", action="store_true")
    # The subject is a flag, not a constant, so swapping it never means editing
    # (or overwriting) the one that is currently shipping.
    ap.add_argument("--src", type=Path, default=SRC,
                    help="RGBA source; its alpha is the matte")
    ap.add_argument("--auto-exposure", action="store_true",
                    help="map density across the source's own 2-98 percentile")
    # <1 lifts the mid-tones. Line art spends most of its range in the middle
    # and comes out reading dimmer than a photograph at the same exposure.
    ap.add_argument("--gamma", type=float, default=1.0)
    args = ap.parse_args()

    if not args.src.exists():
        print(f"missing {args.src}", file=sys.stderr)
        return 1

    cols, rows, density, depth, matte, im = build(
        args.cols, src=args.src, auto_exposure=args.auto_exposure, gamma=args.gamma)
    write_cloud(cols, rows, density, depth, matte)
    print(f"wrote {OUT.relative_to(ROOT)}  grid {cols}x{rows}  "
          f"(source crop {im.width}x{im.height})")
    print(f"  active cells: {int((matte > 0.02).sum())}")
    print(f"  depth range inside matte: "
          f"{depth[matte > 0.5].min():.2f}..{depth[matte > 0.5].max():.2f}")

    if args.preview:
        shots = [(-18, 6), (0, 0), (18, -6)]
        tiles = []
        for yv, pv in shots:
            t = preview(cols, rows, density, depth, matte, yv, pv)
            tiles.append(t.resize((t.width // 2, t.height // 2), Image.LANCZOS))
        tw_, th_ = tiles[0].size
        pad = 10
        sheet = Image.new("RGB", (len(tiles) * (tw_ + pad) + pad, th_ + pad * 2 + 24), (10, 10, 12))
        d = ImageDraw.Draw(sheet)
        f = ImageFont.truetype(FONT_PATH, 15)
        for i, (t, (yv, pv)) in enumerate(zip(tiles, shots)):
            x = pad + i * (tw_ + pad)
            sheet.paste(t, (x, pad + 24))
            d.text((x, pad), f"yaw {yv:+d}  pitch {pv:+d}", fill=(230, 230, 228), font=f)
        sheet.save(ROOT / "tools" / "cloud_preview.png")
        print("wrote tools/cloud_preview.png")

    return 0


if __name__ == "__main__":
    sys.exit(main())
