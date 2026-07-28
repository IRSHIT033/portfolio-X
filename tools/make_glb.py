#!/usr/bin/env python3
"""
A glTF-binary mesh -> public/cloud.bin, as a true 3D point cloud.

    tools/.venv/bin/python tools/make_glb.py ~/Downloads/red_oni_mask.glb --preview

This is the third baker in the tools/ directory and the only one whose depth is
*measured*. make_cloud.py estimates depth from a photograph, and make_oni.py
authors it by hand as a height field; both produce a front-facing relief, which
is why the piece was capped near +/-9 degrees of yaw. A mesh has the real thing,
so the subject here is a cloud of points on the actual surface and it turns all
the way round.

That changes the output contract. The relief bakers write a cols x rows PNG, one
pixel per ASCII cell, and the renderer reads it back through a canvas. A point
cloud has no grid to hang pixels on, and canvas readback premultiplies alpha —
which is why those bakers have to burn the alpha channel on a constant 255. A
flat binary buffer costs one fetch, drops the premultiply hack, and lets
positions keep float precision:

    magic    char[4]        'ACL1'
    count    uint32
    pos      int16[3N]      model space x65534, so +/-32767 spans +/-0.5:
                            x right, y down, z away from viewer
    normal   int8[3N]       unit, x127; a camera-facing surface has nz < 0
    tone     uint8[N]       intrinsic brightness (occlusion x paint)
    cover    uint8[N]       x255, opacity of the point

Note `tone` where the relief bakers write `density`. Their density bakes in a
fixed key light, which is correct for something that barely moves — but on a
solid that turns, a cell has to change character as it lights and unlights, so
the light has to be applied at runtime. What is baked is only what the surface
carries on its own: occlusion, and the mask's own paint. lib/cloud.ts multiplies
it by the live shading term and derives both glyph and brightness from the
product.

The paint comes in as *luminance*, never as colour. A mesh from Sketchfab
arrives with its own palette — this one is red and white — and dropping that on
the page would put a second colour scheme next to the site's ember ramp and lose
both. Read as brightness it survives the translation: the white of a fang or an
eye marking lands on the bright end of the ramp, the deep red lacquer on the
dark end, and the piece stays one colour scheme with more detail in it.

Constants shared with lib/cloud.ts come from make_cloud, so there is still only
one place to change them.
"""

from __future__ import annotations

import argparse
import json
import struct
import sys
from pathlib import Path

import numpy as np

from make_cloud import (
    CHAR_ASPECT,
    PALETTE_STOPS,
    RAMP,
    ROOT,
)

OUT = ROOT / "public" / "cloud.bin"

# Must match lib/cloud.ts.
LIGHT = np.array([-0.5, -0.62, -0.6], np.float32)
LIGHT /= np.linalg.norm(LIGHT)

# Shading mix — and note how far the ambient sits below the relief bakers' 0.5.
#
# There, the baked density chose the glyph and this pass only modulated its
# brightness, so a high floor was free. Here the shading chooses the glyph, and
# a floor of AMBIENT + RIM is a floor on the *ramp*: at 0.5 and 0.34 nothing on
# a front-facing surface could ever land below 0.84, which is the top two
# characters. The whole mask came back as '%' and '@'.
#
# Low ambient and a dominant key is also simply what a solid wants. The relief
# had to stay gentle because it was relighting a photograph that already had
# lighting in it; there is no such conflict with real geometry.
AMBIENT, DIFFUSE, RIM = 0.20, 0.82, 0.34

# Character cells across the model box. Higher than the relief bakers' 80
# because their box was cropped to the subject, while this one is a bounding
# *sphere* — the model has to fit at every rotation, so the subject only spans
# part of it and needs the extra cells back to hold the same apparent detail.
GRID_COLS = 124

# Pose that stands red_oni_mask.glb up and faces it at the camera, degrees.
#
# Found by eye off a contact sheet, not by the search in `find_front` — see the
# note there about why a symmetry score cannot supply the other two axes. Change
# these when the subject changes, and look at --preview before believing them.
POSE_YAW, POSE_PITCH, POSE_ROLL = 270.0, -10.0, -90.0

# Points to sample off the surface. Roughly 4 per visible character cell:
# backface culling drops about half, and the cell z-buffer needs several
# candidates per cell or the silhouette crawls with holes as the model turns.
POINTS = 42000

# Ambient-occlusion probe radius, in model units (the model spans 2.0 here,
# before the fit rescale at the end).
AO_RADIUS = 0.18
AO_GAIN = 2.4
# Floor the occlusion term multiplies down to. Not 0 — a crevice should go dark,
# not go missing.
AO_FLOOR = 0.45

# How hard the baked paint pulls the tone around, 0 = ignore the texture.
# Held well under 1: the geometry is the subject and the paint is grain on it.
PAINT = 0.5

# Darkest the combined intrinsic tone is allowed to pull a cell, as a multiple
# of the live shading term.
TONE_LO = 0.52

# The baseColor is downsampled to this before it is sampled.
#
# It arrives at 4096 square and is machine-generated, so at full resolution
# neighbouring points inside one character cell can differ wildly — and the cell
# z-buffer keeps exactly one of them, which turns that difference into
# salt-and-pepper across the whole mask. Averaging first leaves the markings
# that are actually the size of a cell and drops the grain that is not.
TEX_SIZE = 512

GL_COMPONENT = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
GL_COUNT = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


# ── glTF ──────────────────────────────────────────────────────────────


def load_glb(path: Path):
    """
    Positions, normals and triangles out of a .glb, merged across primitives.

    Hand-rolled rather than via trimesh or pygltflib: the tools venv is numpy,
    scipy and Pillow, and a reader this size does not justify a dependency that
    the two existing bakers would not share. It handles what an exporter
    actually emits for a static mesh — one buffer, tightly packed accessors —
    and raises on anything past that rather than decoding it wrong.
    """
    raw = path.read_bytes()
    magic, version, _ = struct.unpack("<III", raw[:12])
    if magic.to_bytes(4, "little") != b"glTF" or version != 2:
        raise SystemExit(f"{path} is not a glTF 2.0 binary")

    json_len, json_type = struct.unpack("<II", raw[12:20])
    if json_type.to_bytes(4, "little") != b"JSON":
        raise SystemExit("first chunk is not JSON")
    doc = json.loads(raw[20 : 20 + json_len])

    off = 20 + json_len
    bin_len, bin_type = struct.unpack("<II", raw[off : off + 8])
    if bin_type.to_bytes(4, "little") != b"BIN\x00":
        raise SystemExit("second chunk is not BIN")
    blob = raw[off + 8 : off + 8 + bin_len]

    def accessor(i: int) -> np.ndarray:
        a = doc["accessors"][i]
        view = doc["bufferViews"][a["bufferView"]]
        n_comp = GL_COUNT[a["type"]]
        dtype = np.dtype(GL_COMPONENT[a["componentType"]])
        stride = view.get("byteStride")
        if stride is not None and stride != n_comp * dtype.itemsize:
            raise SystemExit("interleaved accessors are not supported")
        start = view.get("byteOffset", 0) + a.get("byteOffset", 0)
        flat = np.frombuffer(blob, dtype, count=a["count"] * n_comp, offset=start)
        return flat.reshape(a["count"], n_comp) if n_comp > 1 else flat

    pos, nrm, uvs, tri, base = [], [], [], [], 0
    for mesh in doc["meshes"]:
        for prim in mesh["primitives"]:
            if prim.get("mode", 4) != 4:
                continue  # not triangles
            attrs = prim["attributes"]
            p = accessor(attrs["POSITION"]).astype(np.float32)
            if "NORMAL" in attrs:
                n = accessor(attrs["NORMAL"]).astype(np.float32)
            else:
                n = np.zeros_like(p)  # filled from face normals below
            if "TEXCOORD_0" in attrs:
                t = accessor(attrs["TEXCOORD_0"]).astype(np.float32)
            else:
                t = np.zeros((len(p), 2), np.float32)
            idx = accessor(prim["indices"]).astype(np.int64).reshape(-1, 3)
            pos.append(p)
            nrm.append(n)
            uvs.append(t)
            tri.append(idx + base)
            base += len(p)

    if not pos:
        raise SystemExit("no triangle primitives in the file")

    V = np.concatenate(pos)
    N = np.concatenate(nrm)
    UV = np.concatenate(uvs)
    F = np.concatenate(tri)

    bad = np.linalg.norm(N, axis=1) < 1e-6
    if bad.any():
        acc = np.zeros_like(V)
        fn = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
        for k in range(3):
            np.add.at(acc, F[:, k], fn)
        N = np.where(bad[:, None], acc, N)
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)

    # baseColor, if the material names one. Decoded to greyscale immediately —
    # see the note in the module docstring about why the mesh's own palette is
    # deliberately thrown away here.
    base_color = None
    mats = doc.get("materials", [])
    tex_i = None
    for m in mats:
        t = m.get("pbrMetallicRoughness", {}).get("baseColorTexture")
        if t is not None:
            tex_i = doc["textures"][t["index"]]["source"]
            break
    if tex_i is not None:
        from io import BytesIO

        from PIL import Image

        img = doc["images"][tex_i]
        view = doc["bufferViews"][img["bufferView"]]
        start = view.get("byteOffset", 0)
        data = blob[start : start + view["byteLength"]]
        im = Image.open(BytesIO(data)).convert("L")
        if max(im.size) > TEX_SIZE:
            im = im.resize((TEX_SIZE, TEX_SIZE), Image.BOX)
        base_color = np.asarray(im, np.float32) / 255.0

    credit = doc.get("asset", {}).get("extras", {})
    return V, N, UV, F, base_color, credit


def sample_texture(tex: np.ndarray, uv: np.ndarray) -> np.ndarray:
    """Bilinear lookup, wrapping — the sampler in the file is REPEAT on both axes."""
    h, w = tex.shape
    # glTF UV origin is top-left, and so is a decoded image, so v needs no flip.
    x = np.mod(uv[:, 0], 1.0) * (w - 1)
    y = np.mod(uv[:, 1], 1.0) * (h - 1)
    x0, y0 = np.floor(x).astype(np.int32), np.floor(y).astype(np.int32)
    x1, y1 = np.minimum(x0 + 1, w - 1), np.minimum(y0 + 1, h - 1)
    fx, fy = (x - x0)[:, None].ravel(), (y - y0)[:, None].ravel()
    top = tex[y0, x0] * (1 - fx) + tex[y0, x1] * fx
    bot = tex[y1, x0] * (1 - fx) + tex[y1, x1] * fx
    return top * (1 - fy) + bot * fy


# ── orientation ───────────────────────────────────────────────────────


def rotation(yaw: float, pitch: float, roll: float) -> np.ndarray:
    cy, sy = np.cos(yaw), np.sin(yaw)
    cp, sp = np.cos(pitch), np.sin(pitch)
    cr, sr = np.cos(roll), np.sin(roll)
    Ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]])
    Rx = np.array([[1, 0, 0], [0, cp, -sp], [0, sp, cp]])
    Rz = np.array([[cr, -sr, 0], [sr, cr, 0], [0, 0, 1]])
    return (Rz @ Rx @ Ry).astype(np.float32)


def find_front(V: np.ndarray, grid: int = 64):
    """
    The pose whose silhouette is most left-right symmetric.

    Use this to *narrow* an unknown model, not to orient one. It finds a real
    constraint and only one: a mask is bilaterally symmetric, and its silhouette
    is mirror-symmetric on screen exactly when its symmetry plane contains the
    view direction and screen-up. That pins the plane's normal to the screen's
    horizontal axis and stops there — the model is still free to rotate about
    that axis, so *pitch is entirely unobservable from this score*, and the
    optimum it returns for pitch is whatever the area tiebreak happened to like.

    Which is not a small caveat. Run on the oni it returned yaw 231, pitch 0,
    roll 0 at a symmetry of 0.843, and that pose has the mask lying on its side.
    The upright face is yaw 270, pitch -10, roll -90 — a full 90 degrees of roll
    away from what scored best, and no worse by this measure.

    The cheaper cues do not rescue it. PCA cannot: the longest axis of a mask is
    its height, but width and depth run close enough that their order is not
    stable, and on this model it ranked them wrongly. The area-weighted mean
    normal cannot either — it points somewhere only on an open shell, and a mesh
    from photogrammetry or image-to-3D is usually closed, which leaves it near
    zero.

    So: --auto to get in the neighbourhood, then look at it and pass the angles.

    Scored as symmetry x area^0.35. Symmetry alone has a degenerate optimum —
    an edge-on view of a thin subject is trivially symmetric about a line — and
    the area term picks the pose that is symmetric *and* presents the most of
    itself.
    """
    S = V[::6]  # the search runs a few thousand poses; it does not need them all

    def score(M):
        p = S @ M.T
        gx = np.clip(((p[:, 0] + 1) / 2 * (grid - 1)).astype(np.int32), 0, grid - 1)
        gy = np.clip(((p[:, 1] + 1) / 2 * (grid - 1)).astype(np.int32), 0, grid - 1)
        occ = np.zeros((grid, grid), bool)
        occ[gy, gx] = True
        mirror = occ[:, ::-1]
        sym = (occ & mirror).sum() / max((occ | mirror).sum(), 1)
        return sym * (occ.sum() / grid**2) ** 0.35, sym

    best = None
    for yaw in np.deg2rad(np.arange(0, 360, 10)):
        for pitch in np.deg2rad(np.arange(-90, 91, 10)):
            for roll in np.deg2rad(np.arange(-40, 41, 10)):
                v, sym = score(rotation(yaw, pitch, roll))
                if best is None or v > best[0]:
                    best = (v, sym, yaw, pitch, roll)

    for step in (np.deg2rad(4), np.deg2rad(1)):
        anchor = best
        for dy in np.arange(-2, 3) * step:
            for dp in np.arange(-2, 3) * step:
                for dr in np.arange(-2, 3) * step:
                    y, p, r = anchor[2] + dy, anchor[3] + dp, anchor[4] + dr
                    v, sym = score(rotation(y, p, r))
                    if v > best[0]:
                        best = (v, sym, y, p, r)

    return best[2], best[3], best[4], best[1]


# ── sampling ──────────────────────────────────────────────────────────


def sample_surface(V, N, UV, F, count, rng):
    """
    Uniform points on the surface: pick triangles by area, then a barycentric
    point inside each. Vertices alone would clump wherever the mesh is dense,
    which on a decimated scan is the high-curvature detail and not the parts
    that need covering.
    """
    a, b, c = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    area = np.linalg.norm(np.cross(b - a, c - a), axis=1) * 0.5
    pick = rng.choice(len(F), size=count, p=area / area.sum())

    u = rng.random(count, dtype=np.float32)
    v = rng.random(count, dtype=np.float32)
    over = u + v > 1
    u[over], v[over] = 1 - u[over], 1 - v[over]
    w = (1 - u - v)[:, None]
    u, v = u[:, None], v[:, None]

    tri = F[pick]
    pts = w * V[tri[:, 0]] + u * V[tri[:, 1]] + v * V[tri[:, 2]]
    nrm = w * N[tri[:, 0]] + u * N[tri[:, 1]] + v * N[tri[:, 2]]
    uv = w * UV[tri[:, 0]] + u * UV[tri[:, 1]] + v * UV[tri[:, 2]]
    nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-9)
    return pts.astype(np.float32), nrm.astype(np.float32), uv.astype(np.float32)


def stretch(a: np.ndarray, lo_pct: float, hi_pct: float) -> np.ndarray:
    """Rescale to 0..1 between two percentiles of the data's own distribution."""
    lo, hi = np.percentile(a, lo_pct), np.percentile(a, hi_pct)
    return np.clip((a - lo) / max(hi - lo, 1e-6), 0, 1)


def occlusion(pts, nrm, radius, gain):
    """
    Cheap ambient occlusion over the sampled points.

    For each point, look at the neighbours inside `radius` and ask how far in
    front of its tangent plane they sit. On a convex bulge they fall behind it
    and the point is open; inside a nostril, an eye socket or the crease beside
    a fang they pile up in front of it and the point is buried.

    This is what makes the piece read as sculpted while it turns. The runtime
    light gives form to whatever faces it, but every surface rotates through
    facing the light at some point — so without a term the geometry carries on
    its own, the deep features flatten out exactly when they should read most.
    """
    from scipy.spatial import cKDTree

    tree = cKDTree(pts)
    ao = np.zeros(len(pts), np.float32)
    # Chunked: query_ball_point over 26k points at once builds one enormous
    # ragged list, and the pairwise form below is what actually wants bounding.
    for lo in range(0, len(pts), 2048):
        hi = min(lo + 2048, len(pts))
        for i, neigh in enumerate(tree.query_ball_point(pts[lo:hi], radius), start=lo):
            if len(neigh) < 2:
                continue
            d = pts[neigh] - pts[i]
            dist = np.linalg.norm(d, axis=1)
            keep = dist > 1e-6
            if not keep.any():
                continue
            # cosine to the normal, weighted so near neighbours count for more
            cos = (d[keep] @ nrm[i]) / dist[keep]
            w = 1.0 - dist[keep] / radius
            ao[i] = float((np.maximum(cos, 0) * w).sum() / max(w.sum(), 1e-6))
    return np.clip(1.0 - ao * gain, 0.0, 1.0)


# ── output ────────────────────────────────────────────────────────────


def write_bin(path: Path, pos, nrm, tone, cover) -> None:
    n = len(pos)
    with path.open("wb") as f:
        f.write(b"ACL1")
        f.write(struct.pack("<I", n))
        # int16 rather than float32, which halves the file for precision the
        # piece cannot use: a step of 1/65534 of the model is three orders of
        # magnitude finer than a character cell.
        f.write(np.clip(np.rint(pos * 65534), -32767, 32767).astype("<i2").tobytes())
        f.write(np.clip(np.rint(nrm * 127), -127, 127).astype(np.int8).tobytes())
        f.write(np.clip(np.rint(tone * 255), 0, 255).astype(np.uint8).tobytes())
        f.write(np.clip(np.rint(cover * 255), 0, 255).astype(np.uint8).tobytes())


def raster(pos, nrm, tone, cover, yaw, pitch, cols, cell=9):
    """
    The renderer's character-grid pass, in numpy — same cull, same z-buffer, same
    shading, so a preview can be judged without opening a browser. Kept close
    enough to components/ascii-3d.tsx that a divergence shows up as the preview
    disagreeing with the page.
    """
    cy, sy = np.cos(yaw), np.sin(yaw)
    cp, sp = np.cos(pitch), np.sin(pitch)

    def turn(a):
        x1 = a[:, 0] * cy + a[:, 2] * sy
        z1 = -a[:, 0] * sy + a[:, 2] * cy
        y2 = a[:, 1] * cp - z1 * sp
        z2 = a[:, 1] * sp + z1 * cp
        return x1, y2, z2

    x, y, z = turn(pos)
    nx, ny, nz = turn(nrm)

    front = nz < 0.05
    x, y, z, nx, ny, nz = x[front], y[front], z[front], nx[front], ny[front], nz[front]
    t, cv = tone[front], cover[front]

    rows = max(2, int(round(cols / CHAR_ASPECT)))
    cx = np.clip(((x + 0.5) * cols).astype(np.int32), 0, cols - 1)
    ry = np.clip(((y + 0.5) * rows).astype(np.int32), 0, rows - 1)
    cell_id = ry * cols + cx

    order = np.lexsort((z, cell_id))  # nearest (smallest z) first within a cell
    first = np.ones(len(order), bool)
    first[1:] = cell_id[order][1:] != cell_id[order][:-1]
    keep = order[first]

    lam = np.clip(nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2], 0, 1)
    shade = (AMBIENT + DIFFUSE * lam + RIM * (1 - np.abs(nz)) ** 3) * t * (0.55 + 0.45 * cv)

    grid = np.zeros(cols * rows, np.float32)
    grid[cell_id[keep]] = shade[keep]
    return grid.reshape(rows, cols)


def preview(pos, nrm, tone, cover, path: Path, cols=96, cell=9) -> None:
    from PIL import Image, ImageDraw, ImageFont

    from make_cloud import FONT_PATH

    angles = [(-1.1, 0.10), (-0.45, 0.0), (0.0, 0.0), (0.45, 0.0), (1.1, -0.10)]
    rows = max(2, int(round(cols / CHAR_ASPECT)))
    w, h = cols * cell, int(rows * cell * CHAR_ASPECT)
    im = Image.new("RGB", (w * len(angles) + 8 * (len(angles) - 1), h + 22), (8, 8, 10))
    dr = ImageDraw.Draw(im)
    font = ImageFont.truetype(FONT_PATH, int(cell * 1.5))
    label = ImageFont.truetype(FONT_PATH, 12)
    stops = np.array([s[0] for s in PALETTE_STOPS], np.float32)
    rgbs = np.array([s[1] for s in PALETTE_STOPS], np.float32)

    for k, (yaw, pitch) in enumerate(angles):
        g = raster(pos, nrm, tone, cover, yaw, pitch, cols)
        ox = k * (w + 8)
        dr.text((ox + 4, 4), f"yaw {np.rad2deg(yaw):+.0f}", font=label, fill=(150, 150, 150))
        for r in range(rows):
            for c in range(cols):
                v = g[r, c]
                if v <= 0.001:
                    continue
                gi = min(len(RAMP) - 1, int(v * len(RAMP)))
                if RAMP[gi] == " ":
                    continue
                t = (gi + 0.5) / len(RAMP)
                col = tuple(int(np.interp(t, stops, rgbs[:, j])) for j in range(3))
                dr.text((ox + c * cell, 22 + r * cell * CHAR_ASPECT), RAMP[gi], font=font, fill=col)
    im.save(path)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("src", type=Path, help="path to a .glb")
    ap.add_argument("--points", type=int, default=POINTS)
    ap.add_argument("--yaw", type=float, default=POSE_YAW, help="degrees")
    ap.add_argument("--pitch", type=float, default=POSE_PITCH)
    ap.add_argument("--roll", type=float, default=POSE_ROLL)
    ap.add_argument(
        "--auto",
        action="store_true",
        help="search for the symmetric pose instead; only narrows one axis",
    )
    ap.add_argument("--ao-gain", type=float, default=AO_GAIN)
    ap.add_argument("--paint", type=float, default=PAINT, help="0 ignores the texture")
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--preview", action="store_true")
    args = ap.parse_args()

    V, N, UV, F, tex, credit = load_glb(args.src)
    print(f"{args.src.name}: {len(V)} verts, {len(F)} tris")
    print(f"  baseColor: {'none' if tex is None else f'{tex.shape[1]}x{tex.shape[0]}'}")
    if credit:
        print(f"  {credit.get('title')} — {credit.get('author')}")
        print(f"  {credit.get('license')}")

    # Centre and normalise before orienting, so the search box is stable.
    V = V - (V.min(0) + V.max(0)) / 2
    V /= np.abs(V).max()

    if args.auto:
        yaw, pitch, roll, sym = find_front(V)
        print(
            f"  symmetric pose: yaw {np.rad2deg(yaw):.1f} pitch {np.rad2deg(pitch):.1f} "
            f"roll {np.rad2deg(roll):.1f}  (symmetry {sym:.3f})"
        )
        print("  NOTE: this constrains yaw only — check --preview before trusting it")
    else:
        yaw, pitch, roll = np.deg2rad([args.yaw, args.pitch, args.roll])
        print(f"  pose: yaw {args.yaw:.0f} pitch {args.pitch:.0f} roll {args.roll:.0f}")
    M = rotation(yaw, pitch, roll)
    V = V @ M.T
    N = N @ M.T

    rng = np.random.default_rng(args.seed)
    pts, nrm, uv = sample_surface(V, N, UV, F, args.points, rng)

    # Both intrinsic signals arrive badly compressed and have to be stretched
    # against their own distribution rather than used raw.
    #
    # Occlusion piles up at 1: the mask is mostly convex, so only the sockets,
    # the nostrils and the creases beside the fangs register at all, and the
    # untouched 70% would otherwise flatten everything the sockets are supposed
    # to stand out from. The paint is worse — on this model the 10th to 75th
    # percentile of luminance spans 0.13 to 0.17, because almost the whole
    # surface is one dark lacquer and the white markings are a few percent in
    # the tail. Min-maxing either one lets a single outlier set the scale.
    ao = occlusion(pts, nrm, AO_RADIUS, args.ao_gain)
    ao_n = stretch(ao, 3, 80)
    tone = AO_FLOOR + (1 - AO_FLOOR) * ao_n
    print(f"  ao: pct 5/50/95 {np.percentile(ao, [5, 50, 95]).round(2)} -> stretched")

    if tex is not None and args.paint > 0:
        paint = sample_texture(tex, uv)
        paint_n = stretch(paint, 15, 97)
        tone = tone * (1 - args.paint + args.paint * 2 * paint_n)
        print(f"  paint: pct 5/50/95 {np.percentile(paint, [5, 50, 95]).round(2)}"
              f"  weight {args.paint:.2f}")

    # Landed into TONE_LO..1 against percentiles, not scaled by its own maximum.
    #
    # Tone multiplies the live shading term, so it has to sit *near* 1 and
    # modulate — normalising it to fill 0..1 halves the whole piece, which is
    # exactly what happened: a median tone of 0.4 against a typical lighting
    # term of 0.6 put the median cell at 0.22, three characters up a ten
    # character ramp, and the mask came back as a smudge.
    tone = TONE_LO + (1 - TONE_LO) * stretch(tone, 3, 97)
    print(f"  tone: pct 5/50/95 {np.percentile(tone, [5, 50, 95]).round(2)}")

    # glTF is +Y up and +Z toward the viewer; the renderer is +Y down and +Z
    # away from it, and wants a camera-facing normal to read nz < 0.
    flip = np.array([1, -1, -1], np.float32)
    pts = pts * flip
    nrm = nrm * flip

    # Bounding *sphere*, not box: the model turns all the way round, so the fit
    # has to hold at every angle or it clips on the swing.
    pts = pts - (pts.min(0) + pts.max(0)) / 2
    radius = np.linalg.norm(pts, axis=1).max()
    pts *= 0.5 / radius

    cover = np.ones(len(pts), np.float32)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    write_bin(OUT, pts, nrm, tone, cover)
    print(f"wrote {OUT.relative_to(ROOT)}  {len(pts)} points  {OUT.stat().st_size / 1024:.0f} KB")
    print(f"  extent x {pts[:,0].min():+.3f}..{pts[:,0].max():+.3f}"
          f"  y {pts[:,1].min():+.3f}..{pts[:,1].max():+.3f}"
          f"  z {pts[:,2].min():+.3f}..{pts[:,2].max():+.3f}")

    if args.preview:
        p = ROOT / "tools" / "glb_preview.png"
        preview(pts, nrm, tone, cover, p)
        print(f"  preview -> {p.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
