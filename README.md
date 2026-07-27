# Irshit Mukherjee — portfolio

A portrait rendered as a field of ASCII glyphs in 3D space, lit by a fixed key
light, orbiting with the pointer. It resolves out of noise on load, churns under
the cursor, and is circled by two rings of running code. Over an animated ASCII
field and a wanted-poster ticker.

Next.js 16 · React 19 · TypeScript 7 · Tailwind 4 · Canvas 2D

---

## Run

```bash
npm install
npm run dev          # http://localhost:3000
```

## How it works

**The cloud.** `public/cloud.png` is an 11 KB texture, one pixel per ASCII
cell — `R` = density (which glyph), `G` = depth (Z), `B` = coverage. Alpha is
always 255 on purpose: a transparent PNG gets premultiplied on canvas readback,
which would corrupt R and G in the soft edges.

**Depth is estimated, not measured.** There is no monocular depth model in this
pipeline. It is composed from two cues that happen to agree on a portrait:

- a **silhouette dome** — the euclidean distance transform inside the matte,
  which gives head and shoulders their rounded volume
- **shape-from-shading** — luminance, split into a broad term (overall form)
  and a high-passed term (nose bridge, lips, brow ridge)

The mix was swept in `tools/sweep_cloud.py`. A dome-dominant mix sculpts the
face into an abstract mass; a relief-dominant mix keeps the eye/nose/lip
structure readable but flattens the volume. The shipped weights sit between.
**This holds up because the piece only rotates ±9° in yaw. It would fall apart
at a profile view.**

Yaw is the smaller limit of the two on purpose. Under yaw the near and far cells
slide in *opposite* directions — the piece does not translate, its centroid
moves about 4px across the whole sweep — and on a symmetric subject that
counter-slide reads as the face warping rather than turning. A photographed head
hides it: a nose and an off-centre part sell the rotation. A mask has nothing
asymmetric to sell it with. Pitch has no such problem; the same parallax reads
as a nod.

**Per frame**, in `components/ascii-3d.tsx`: every cell is rotated, perspective
projected, depth-sorted into 96 buckets (a counting sort — cheaper than a true
sort and sufficient at this rotation range), and drawn far-to-near.

**Shading.** Brightness is not just depth. `decodeCloud` differentiates the
baked depth field to get a surface normal per cell — the only place it can,
since that is the last point at which the cells are still a grid rather than a
flat draw list. Each normal rides the same camera as its cell, so a fixed key
light stays put in the room while the head turns under it: the brow and cheek
brighten and fall off as they rotate, instead of the image just sliding
sideways. A grazing-angle term lights the silhouette, which is what actually
sells the volume.

Two guards in that gradient, both learned by getting it wrong: the depth
channel is blurred across covered neighbours first (one 8-bit step over one cell
is about a quarter the slope of real facial relief, so the raw gradient is
mostly quantisation noise), and neighbours outside the matte fall back to the
centre cell — the channel reads 0 out there, which decodes as *nearest*, and an
unguarded difference flips every edge normal to face backwards.

**The atlas trick.** Density drives both the glyph *and* its colour, so the two
are baked together into one atlas of (glyph × brightness level) tiles. The hot
loop is then pure `drawImage` with zero canvas state changes.

> **Never scale the blit.** Drawing each glyph at its projected size is the
> more correct perspective and does add a depth cue, but a dest rect that
> differs from the source rect drops canvas off its blit fast path and
> resamples. Measured with ~6.7k sprites: **24 fps scaled against 118 fps at
> 1:1.** Depth is carried by the shading pass instead, which is free.

> **Device pixels are the thing to watch, but the ratio must stay whole.**
> Both canvases fill the viewport, so on a retina display at `dpr: 2` they were
> ~14M device pixels cleared, drawn and composited every frame — measured at
> 50 ms/frame (20 fps) while a blank tab in the same browser ran at 145 fps.
>
> The fix at the time was a `dpr 1.5` cap on the portrait, and that was half
> wrong: it bought the frame budget back, and it made every glyph soft, because
> a canvas rendered at 1.5 on a 2x display is rescaled by the compositor before
> you ever see it. The portrait now picks the largest *whole* ratio whose area
> fits `MAX_DEVICE_PX`, so common displays get a true 1:1 and only very large
> panels step down. The backdrop stays pinned at `dpr 1`.

> **Round glyph destinations to whole device pixels.** `drawImage` resamples a
> fractional destination even when source and dest are the same size. It blurs
> every glyph, and worse, adjacent cells land on different sub-pixel phases so
> they crawl against each other as the model turns.

**The cursor highlight** is a tint-only second pass over cells within a radius,
in a single light skin tone (`HIGHLIGHT_TINT`) — it should read as a lamp
brought near a face. Three things it deliberately does *not* do:

- **No positional displacement.** Pushing cells apart tears a visible hole in
  the portrait.
- **No additive blending.** The cells under the cursor are the brightest in the
  piece; `lighter` saturates them to white and the tint vanishes. It draws
  `source-over` at a per-cell alpha instead, which reads on both the cream
  highlights and the dark ember cells.
- **No hue rotation.** An earlier version swept a rainbow by angle. Legible, but
  it belonged to a different piece of design than the rest of the page.

**Decode-in.** The portrait does not fade up — it resolves. Every cell starts
as a random ramp glyph and locks into its real one on a top-to-bottom sweep
softened by per-cell noise: a pure wipe reads as a loading bar, pure noise has
no direction and reads as static clearing, and the mix resolves downward but
raggedly. It waits out the loader, then takes `DECODE_MS` to settle. Measured:
full churn to ~1.9 s after load, ramping down and settled by ~2.25 s.

**Cursor churn.** Cells under the pointer fall back into noise and re-resolve
behind it, the same vocabulary as the decode and as the text. `CHURN_PEAK` is
0.55, not 1 — a full dissolve erases the subject exactly where you are looking
hardest. Measured at 4.4x the pixel change of the same region unhovered.

**Codec rings.** Two rings of running characters orbit the head. Their glyphs go
through the same transform and the same depth sort as the portrait cells, so a
ring genuinely passes behind the head and back out in front — drawn as a
separate pass on top they would read as flat decals.

**Sizing them is a fit problem, not a taste one.** The radii are set for the
look and `ringScaleFor` pulls them in only where a viewport cannot afford them,
solving both axes per ring — which axis binds changes with the stage (height on
a landscape monitor, width on a phone). Two things that cost time:

- **Past about the frame width they stop being rings.** At 4x the radius the
  ellipse outgrows the viewport and all you see are the two arcs that happen to
  cross it, which read as stray horizontal bands.
- **The headroom has to cover yaw, not just perspective.** Sized for the
  perspective bulge alone the rings sat neatly inside the frame at rest and
  sheared off the right edge the moment the pointer turned the head.

They carry noise, not copy. Legible words read as a caption and want to be read,
which fights the portrait; and half of any ring is on the far side, where the
sequence runs backwards and real text just looks like a bug. Noise has no
correct direction. Each slot re-rolls on its own phase (`WORD_TICK_SPREAD`) —
rolling the whole ring on one tick reads as a single hard flicker rather than a
stream.

> **The orbiting shell that used to be here was removed** — a spiral winding
> pole to pole over a sphere. It went to give the portrait the whole frame. The
> code is gone; what it taught is not:
>
> - A constant-radius helix is a **cylinder** — identical turns read as stacked
>   belts with no enclosed volume, however you tilt them.
> - **Three turns is not enough.** Swept 3–10 against a head-sized reference:
>   five is where the envelope becomes unmistakably a ball, past eight the
>   windings curtain the face.
> - **Sample by arc length, not latitude** — uniform latitude bunches points at
>   the poles by `2 * turns`.
> - **Judge it composited, never against an outline.** The portrait is opaque,
>   so every far-side winding is painted over; only the part of each turn
>   outside the silhouette reads. It looked right at radius 0.44 in isolation
>   and like four stray arcs on the page.

**The text decode.** `scramble.tsx` cycles each character through random glyphs
before locking it, staggered left to right. Two details: every character
scrambles from the first frame (rather than appearing progressively) so the
string keeps its final width and nothing reflows; and the glyph is a hash of
`(index, tick)` rather than `Math.random()`, because the effect recomputes on
every animation frame and a fresh random per frame would defeat the throttle.
It waits out the loader wipe before starting, and replays on hover.

## The other pieces

**`ascii-backdrop.tsx`** — a slow domain-warped sine field rendered as sparse,
dim ASCII, with a soft radial hole punched where the portrait sits. Four
octaves with falling amplitude, not three equal ones: equal weights pool into a
few large blobs that bank against one side of the screen and read as a bug
rather than a texture. It runs at 24fps; nothing in it moves fast enough to
need more.

**`marquee.tsx`** — the ticker holds the item list twice and slides exactly
-50%, so the loop is seamless without measuring anything at runtime.

## Layout

```
app/                  page, layout, Tailwind theme
components/           ascii-3d (the piece), ascii-backdrop, marquee,
                      boot-overlay, control
lib/cloud.ts          ramp, palette, projection + atlas helpers
source/portrait.png   the original still
public/cloud.png      baked cell texture — the only runtime asset
tools/                offline pipeline
```

`lib/cloud.ts` and `tools/make_cloud.py` share constants. **Change a value in
one, change it in the other.**

## Rebuilding

```bash
python3 -m venv tools/.venv
tools/.venv/bin/pip install numpy pillow scipy pyobjc-framework-Vision pyobjc-framework-Quartz

tools/.venv/bin/python tools/make_cloud.py --preview   # -> public/cloud.png
tools/.venv/bin/python tools/make_cloud.py --cols 80   # coarser grid, bigger glyphs
tools/.venv/bin/python tools/sweep_cloud.py            # depth parameter sweep

# what this branch ships
tools/.venv/bin/python tools/make_cloud.py \
    --src source/oni.png --cols 80 --auto-exposure --gamma 0.8
```

**The subject is a flag, not a constant.** `--src` takes any RGBA image and
uses its alpha as the matte, so swapping subjects never means editing the
script or overwriting the one currently shipping.

**Non-photographic sources need `--auto-exposure`.** `EXPOSURE_LO/HI` are
hand-set for the portrait, whose luminance already spans most of the range.
The oni artwork sits in a narrow band of mid-greys; through the fixed
constants it used only the bottom third of the ramp and the whole mask came
out as `-` and `=`. `--auto-exposure` maps density across the source's own
2–98 percentile instead. `--gamma 0.8` then lifts the mid-tones, which line
art needs and a photograph does not — it took the proportion of bright glyphs
from 35% to 45%.

`--preview` renders the cloud from three angles in software, so the depth can
be judged before touching the browser.

**`tools/make_oni.py`** models an oni as an explicit height field instead of
baking a picture of one. It is not what this branch ships — the supplied
artwork beat it — but it is kept because its depth is *exact* rather than
estimated, and the +/-18 degree rotation cap exists only because the
photographic path has to guess. If those limits are ever opened up, that is the
subject that can take it.

**`--cols` is the glyph-size knob.** Glyph size on screen is `scale / cols`, so
the only way to make the ASCII bigger without making the portrait bigger is to
bake fewer columns. The shipped grid is 80×50 (2,306 cells); 128 was the
previous value and holds noticeably more facial detail. Re-run this after
changing it — nothing at runtime reads the source image.

## Controls

Move the pointer to orbit · drag to spin with momentum · hovering the portrait
lays a warm highlight under the cursor and churns the glyphs beneath it ·
hovering any identity text replays its decode.

## Editing the copy

Name, role, quote and ticker items are constants at the top of `app/page.tsx`.

---

## The earlier video piece

An earlier study rendered a 5-second video loop as cut-out colour ASCII on a
transparent canvas, with the person matte from Apple's Vision framework. It is
no longer on the page but the code and exports are intact:

- `components/ascii-video.tsx`, `lib/ascii.ts`
- `tools/make_plate.py` — builds `public/plate.mp4` (frame + matte stacked, so
  one ordinary H.264 file works everywhere instead of needing an alpha codec)
- `tools/render_ascii.py` — bakes `exports/`

| Export | Format | Size |
| --- | --- | --- |
| `ascii.webm` | VP9 + alpha | 10 MB |
| `ascii.mp4` | H.264, flattened | 3.6 MB |
| `ascii.gif` | transparent, 48-col bake | 2.3 MB |

`ffprobe` reports `ascii.webm` as `yuv420p` and ffmpeg decodes its alpha as
fully opaque. That is an ffmpeg limitation — it does not read VP9's alpha
side-track. Browsers do; verified in Chrome. Don't "fix" the encode based on
ffprobe output.
