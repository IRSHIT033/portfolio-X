#!/usr/bin/env python3
"""
Grid sweep for the 3D cloud: variants down, yaw across.

The piece has to satisfy two things at once — read as a recognisable portrait
at rest, and read as genuine depth when it rotates. Those pull against each
other: more Z sells the rotation but sculpts the face into an abstract mass.
"""

from PIL import Image, ImageDraw, ImageFont

from make_cloud import build, preview

FONT = ImageFont.truetype("/System/Library/Fonts/Menlo.ttc", 15)
YAWS = [(0, 0), (14, -5), (-14, 5)]

# label, dome_w, broad_w, detail_w, gamma, z_amp, persp_k
VARIANTS = [
    ("A shipped        dome.55 z.42", 0.55, 0.32, 0.13, 1.00, 0.42, 0.55),
    ("B face-led       dome.35 z.22", 0.35, 0.45, 0.20, 1.00, 0.22, 0.35),
    ("C face-led +ctr  gamma1.5",     0.35, 0.45, 0.20, 1.50, 0.22, 0.35),
    ("D relief-heavy   dome.25 z.28", 0.25, 0.45, 0.30, 1.35, 0.28, 0.40),
]


def main():
    tiles = []
    for label, dw, bw, tw_, gam, z, pk in VARIANTS:
        cols, rows, density, depth, matte, _ = build(128, dw, bw, tw_, gam)
        row = []
        for yaw, pitch in YAWS:
            im = preview(cols, rows, density, depth, matte, yaw, pitch,
                         z_amp=z, persp_k=pk)
            row.append(im.resize((im.width // 3, im.height // 3), Image.LANCZOS))
        tiles.append((label, row))
        print("rendered", label, flush=True)

    tw, th = tiles[0][1][0].size
    pad, lab = 8, 22
    sheet = Image.new(
        "RGB",
        (len(YAWS) * (tw + pad) + pad, len(VARIANTS) * (th + pad + lab) + pad),
        (10, 10, 12),
    )
    d = ImageDraw.Draw(sheet)
    for r, (label, row) in enumerate(tiles):
        y = pad + r * (th + pad + lab)
        d.text((pad, y), label, fill=(230, 230, 228), font=FONT)
        for c, im in enumerate(row):
            sheet.paste(im, (pad + c * (tw + pad), y + lab))
    sheet.save("cloud_sweep.png")
    print("wrote tools/cloud_sweep.png", sheet.size)


if __name__ == "__main__":
    main()
