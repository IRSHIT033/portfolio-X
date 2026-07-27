#!/usr/bin/env python3
"""
Bake an oni mask into public/cloud.png.

Same output contract as make_cloud.py — one pixel per ASCII cell, R = density
(which glyph), G = depth (Z), B = coverage — so the renderer needs no changes to
draw this instead of the portrait.

It differs from make_cloud.py in where the depth comes from. That script has a
photograph and no depth, so it *estimates* one from a silhouette dome plus
shape-from-shading, which is why the piece is capped at +/-18 degrees of
rotation. Here the mask is modelled as an explicit height field, so the depth is
exact and the density is derived from it rather than the other way round.

    tools/.venv/bin/python tools/make_oni.py --preview

Constants shared with lib/cloud.ts are imported from make_cloud, so there is
still only one place to change them.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np
from PIL import Image

from make_cloud import (
    CHAR_ASPECT,
    COLS,
    OUT,
    PALETTE_STOPS,
    RAMP,
    ROOT,
)

# Supersampling per cell, per axis. The mask has hard edges — horn tips, fang
# points, the eye cutouts — and at 1 sample per cell they crawl badly as the
# model rotates.
SS = 8

# Key light, matching LIGHT_RAW in lib/cloud.ts: up, left, slightly in front.
LIGHT = np.array([-0.5, -0.62, -0.6], np.float32)
LIGHT /= np.linalg.norm(LIGHT)

AMBIENT, DIFFUSE, SPEC = 0.30, 0.62, 0.34

# Model extents in normalised space, x right and y down, both roughly [-1, 1].
FACE_AX, FACE_AY, FACE_CY = 0.60, 0.80, 0.06
FACE_H = 1.00        # height of the face dome
CHIN_TAPER = 0.42    # how far the jaw narrows toward the bottom


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / max(e1 - e0, 1e-6), 0, 1)
    return t * t * (3 - 2 * t)


def gauss(d2, r):
    return np.exp(-d2 / (2 * r * r))


def horn_field(x, y, side: float):
    """
    One horn, as a tapering tube swept along a curve.

    Sampled rather than solved: the curve is short and this runs once, so
    stepping it and keeping the nearest hit is simpler than inverting anything,
    and it makes the profile easy to reshape by hand.

    It rises far more than it splays. A first pass swept out to +/-0.68 and the
    pair read as wings pinned to the temples rather than as horns.
    """
    z = np.zeros_like(x)
    inside = np.zeros(x.shape, bool)
    for i in range(128):
        t = i / 127.0
        # rooted on the skull above the temple, curving up and slightly out
        cx = side * (0.30 + 0.20 * t + 0.10 * t * t)
        cy = -0.60 - 0.52 * t + 0.06 * t * t
        r = 0.085 * (1.0 - t) ** 0.62 + 0.010
        d2 = (x - cx) ** 2 + (y - cy) ** 2
        hit = d2 < r * r
        # a half-round tube: height falls off toward the silhouette of the horn
        h = np.sqrt(np.clip(1.0 - d2 / (r * r), 0, 1)) * (0.50 + 0.34 * (1 - t))
        z = np.maximum(z, np.where(hit, h, 0.0))
        inside |= hit
    return z, inside


def build(cols: int):
    rows = max(2, round(cols * 1.30 / CHAR_ASPECT))
    W, H = cols * SS, rows * SS

    # normalised coords; y spans more than x because the cell grid is 1 x 1.30
    xs = (np.arange(W) + 0.5) / W * 2 - 1
    ys = ((np.arange(H) + 0.5) / H * 2 - 1) * 1.05
    x, y = np.meshgrid(xs.astype(np.float32), ys.astype(np.float32))

    # ── silhouette ────────────────────────────────────────────────────
    # the jaw narrows below the cheekbones, so the x radius is a function of y
    ax = FACE_AX * (1.0 - CHIN_TAPER * smoothstep(0.05, 0.95, y))
    u = (x / ax) ** 2 + ((y - FACE_CY) / FACE_AY) ** 2
    face_in = u <= 1.0

    hl, hl_in = horn_field(x, y, -1.0)
    hr, hr_in = horn_field(x, y, +1.0)
    horn_in = hl_in | hr_in

    # ── height field ──────────────────────────────────────────────────
    z = np.where(face_in, FACE_H * np.sqrt(np.clip(1.0 - u, 0, 1)) ** 0.62, 0.0)

    # brow ridge: a heavy bar across the upper face, angled down toward the
    # centre — the scowl is the single feature that makes it read as an oni
    brow_y = -0.34 + 0.26 * np.abs(x)
    z += 0.34 * gauss((y - brow_y) ** 2, 0.085) * smoothstep(0.54, 0.26, np.abs(x))
    # and the furrow between the brows, which is what makes the scowl angry
    # rather than merely heavy
    z -= 0.16 * gauss((x / 0.55) ** 2 + ((y + 0.30) / 1.5) ** 2, 0.075)

    # cheekbones
    for s in (-1.0, 1.0):
        z += 0.18 * gauss((x - s * 0.32) ** 2 + (y - 0.12) ** 2, 0.18)

    # nose: a ridge down the centre, flaring at the base
    z += 0.24 * gauss(x**2, 0.05) * smoothstep(-0.34, -0.10, y) * smoothstep(0.32, 0.16, y)
    z += 0.15 * gauss(x**2 + (y - 0.26) ** 2, 0.10)

    # jaw, so the lower face has mass under the mouth instead of falling away
    z += 0.14 * gauss((x / 1.3) ** 2 + (y - 0.66) ** 2, 0.20)

    # eye sockets: sunk deep, then cut through below
    eye_c = 0.29
    for s in (-1.0, 1.0):
        z -= 0.32 * gauss(((x - s * eye_c) / 1.5) ** 2 + (y + 0.04) ** 2, 0.12)

    # mouth cavity
    z -= 0.30 * gauss((x / 2.1) ** 2 + (y - 0.50) ** 2, 0.11)

    z = np.maximum(z, 0.0)
    z += np.maximum(hl, hr)

    # ── cutouts ───────────────────────────────────────────────────────
    # Holes, not dark patches. A mask reads as a mask because you can see
    # through it; painted-on eyes read as a face.
    eyes = np.zeros(x.shape, bool)
    for s in (-1.0, 1.0):
        # slanted down toward the nose; level eyes read as surprised, not angry
        a = s * 0.42
        ex = (x - s * eye_c) * np.cos(a) - (y + 0.03) * np.sin(a)
        ey = (x - s * eye_c) * np.sin(a) + (y + 0.03) * np.cos(a)
        eyes |= ((ex / 0.185) ** 2 + (ey / 0.070) ** 2) <= 1.0

    # Narrower than the first attempt. At 0.40 the opening spanned nearly the
    # full width of the jaw at that height and left two slivers holding the
    # chin on, so the chin read as a detached lump floating below the face.
    mouth = ((x / 0.26) ** 2 + ((y - 0.50) / 0.115) ** 2) <= 1.0
    # fangs bite into the opening from both lips
    for s in (-1.0, 1.0):
        for fx, fw, fh, top in ((0.145, 0.040, 0.105, True), (0.062, 0.034, 0.080, False)):
            cx = s * fx
            t = np.clip(np.abs(x - cx) / fw, 0, 1)
            if top:
                mouth &= ~((y - 0.385) < (1 - t) * fh)
            else:
                mouth &= ~((0.615 - y) < (1 - t) * fh)

    matte = (face_in | horn_in) & ~eyes & ~mouth
    z = np.where(matte, z, 0.0)

    # ── shading -> density ────────────────────────────────────────────
    # Cell spacing in world units, so the gradient is a real slope rather than
    # a per-pixel difference that changes meaning with resolution.
    gy, gx = np.gradient(z, 2.0 / H, 2.0 / W)
    inv = 1.0 / np.sqrt(gx * gx + gy * gy + 1.0)
    nx, ny, nz = gx * inv, gy * inv, -inv  # camera-facing normal

    lam = np.clip(nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2], 0, 1)
    graze = 1.0 - np.abs(nz)
    shade = AMBIENT + DIFFUSE * lam + SPEC * graze**3

    # material: horns darker and harder, the face lighter
    shade *= np.where(horn_in & ~face_in, 0.72, 1.0)

    density = np.clip(shade, 0, 1) ** 0.85
    density = np.where(matte, np.maximum(density, 0.16), 0.0)

    # ── crop to the subject ───────────────────────────────────────────
    # The model is authored in a fixed normalised box with room to spare, so
    # without this the mask sits inside a wide empty margin and ends up drawn
    # at about 70% of the width the portrait had. Same reason make_cloud.py
    # crops the photograph before gridding it.
    ry, rx = np.nonzero(matte)
    if len(rx):
        pad = 0.02
        x0, x1 = rx.min(), rx.max() + 1
        y0, y1 = ry.min(), ry.max() + 1
        px, py = int((x1 - x0) * pad), int((y1 - y0) * pad)
        x0, x1 = max(0, x0 - px), min(W, x1 + px)
        y0, y1 = max(0, y0 - py), min(H, y1 + py)
        matte = matte[y0:y1, x0:x1]
        z = z[y0:y1, x0:x1]
        density = density[y0:y1, x0:x1]

    # regrid to whole cells at the cropped aspect
    ch, cw = matte.shape
    rows = max(2, round(cols * (ch / cw) / CHAR_ASPECT))

    def box(a):
        im = Image.fromarray((np.clip(a, 0, 1) * 65535).astype(np.uint16), "I;16")
        im = im.resize((cols, rows), Image.BOX)
        return np.asarray(im, np.float32) / 65535.0

    m = box(matte.astype(np.float32))
    d = np.divide(box(density * matte), np.maximum(m, 1e-6))
    zz = np.divide(box(z * matte / max(z.max(), 1e-6)), np.maximum(m, 1e-6))

    inside = m > 0.02
    if inside.any():
        lo, hi = np.percentile(zz[inside], 2), np.percentile(zz[inside], 98)
        zz = np.clip((zz - lo) / max(hi - lo, 1e-6), 0, 1)
    zz = np.where(inside, zz, 0.0)

    return cols, rows, d.astype(np.float32), zz.astype(np.float32), m.astype(np.float32)


def write_cloud(cols, rows, density, depth, matte) -> None:
    out = np.zeros((rows, cols, 4), np.uint8)
    out[..., 0] = np.clip(density * 255, 0, 255)
    out[..., 1] = np.clip(depth * 255, 0, 255)
    out[..., 2] = np.clip(matte * 255, 0, 255)
    out[..., 3] = 255  # never transparent; canvas readback premultiplies
    Image.fromarray(out, "RGBA").save(OUT)


def preview(cols, rows, density, matte, cell=14) -> Image.Image:
    """Flat ASCII render, for judging the shape without opening a browser."""
    from PIL import ImageDraw, ImageFont

    from make_cloud import FONT_PATH

    im = Image.new("RGB", (cols * cell, int(rows * cell * CHAR_ASPECT)), (8, 8, 10))
    dr = ImageDraw.Draw(im)
    font = ImageFont.truetype(FONT_PATH, int(cell * 1.5))
    stops = np.array([s[0] for s in PALETTE_STOPS], np.float32)
    cols_ = np.array([s[1] for s in PALETTE_STOPS], np.float32)
    for r in range(rows):
        for c in range(cols):
            if matte[r, c] <= 0.02:
                continue
            gi = min(len(RAMP) - 1, int(density[r, c] * len(RAMP)))
            ch = RAMP[gi]
            if ch == " ":
                continue
            t = (gi + 0.5) / len(RAMP)
            rgb = tuple(int(np.interp(t, stops, cols_[:, k])) for k in range(3))
            dr.text((c * cell, r * cell * CHAR_ASPECT), ch, font=font, fill=rgb)
    return im


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cols", type=int, default=COLS)
    ap.add_argument("--preview", action="store_true")
    args = ap.parse_args()

    cols, rows, density, depth, matte = build(args.cols)
    write_cloud(cols, rows, density, depth, matte)
    print(f"wrote {OUT.relative_to(ROOT)}  grid {cols}x{rows}")
    print(f"  active cells: {int((matte > 0.02).sum())}")

    inside = matte > 0.5
    xs = np.arange(cols) / (cols - 1) - 0.5
    ys = (np.arange(rows) / (rows - 1) - 0.5) * (rows / cols) * CHAR_ASPECT
    cx = xs[np.nonzero(inside.any(axis=0))[0]]
    cy = ys[np.nonzero(inside.any(axis=1))[0]]
    print(f"  extent  x {cx.min():+.3f}..{cx.max():+.3f}   y {cy.min():+.3f}..{cy.max():+.3f}")
    print(f"  centre  x {(cx.min() + cx.max()) / 2:+.3f}   y {(cy.min() + cy.max()) / 2:+.3f}")

    if args.preview:
        p = ROOT / "tools" / "oni_preview.png"
        preview(cols, rows, density, matte).save(p)
        print(f"  preview -> {p.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
