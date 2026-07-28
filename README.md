# Irshit Mukherjee — portfolio

An oni mask rendered as a cloud of ASCII glyphs in 3D space, lit by a fixed key
light and turning all the way round. It resolves out of noise on load, lights up
under the cursor, and is circled by two rings of running code. Over an animated
ASCII field and a wanted-poster ticker.

Next.js 16 · React 19 · TypeScript 7 · Tailwind 4 · Canvas 2D

The subject is a real mesh, so its depth is measured rather than guessed, and
the piece is a software ASCII rasteriser rather than a sprite field: every
frame projects 42k surface points, culls the ones facing away, and keeps the
nearest one per character cell.

---

## Run

```bash
npm install
npm run dev          # http://localhost:3000
```

## How it works

**The cloud.** `public/cloud.bin` is a 451 KB flat buffer of 42,000 points
sampled off the mesh surface — `int16` position, `int8` normal, `uint8` tone,
`uint8` coverage, behind an `ACL1` magic and a count. Not a PNG: image decoding
buys nothing here, and canvas readback premultiplies alpha, which is why the
texture format this replaced had to burn its alpha channel on a constant 255.

**Depth is measured.** The subject is a real mesh, so every point carries its
true position and its true surface normal. That is the whole reason the piece
can turn: the earlier bakers produced a *relief* — a height field viewed from
the front — and it warped past about ±9° of yaw, so the rotation limit was a
symptom rather than a choice. `MAX_YAW` now only bounds how far the *pointer*
may lean the model; drag is unbounded and a slow idle spin carries it through
the full circle regardless.

**Per frame**, in `components/ascii-3d.tsx`:

1. Rotate each point's **normal first** and cull it if it faces away. About half
   the cloud dies here, before the position transform it would otherwise pay
   for.
2. Project the survivors, snap each to a character cell, and keep the **nearest
   point per cell** in a z-buffer.
3. Emit one glyph per occupied cell, depth-sort those into 96 buckets with a
   counting sort, and draw far-to-near so the rings interleave with the mask.

> **Snapping to the cell grid is what makes a point cloud read as ASCII.**
> Drawn at their projected positions the glyphs land on arbitrary sub-pixel
> offsets and the piece looks like static. Snapped, they land on a lattice —
> which is what a terminal is. It doubles as the hidden-surface pass, since one
> winner per cell is exactly what stops a closed shell showing its far side
> through its near one.
>
> It also **bounds the cost by the screen instead of the model.** At most one
> glyph is drawn per cell (~4.6k), so the point count only affects the
> projection pass. Doubling the cloud costs nothing downstream.

**Shading.** Each normal rides the same camera as its point, so a fixed key
light stays put in the room while the mask turns under it: brow, cheek and horn
brighten and fall off as they rotate, instead of the image just sliding
sideways. A grazing-angle term lights the silhouette, which is what actually
sells the volume.

> **The light now chooses the glyph, not just its brightness** — and that
> forced the mix. The relief baked a density that picked the character, leaving
> shading to modulate it, so a high ambient was free. Here `AMBIENT + RIM` is a
> floor on the *ramp*: at the old 0.5 and 0.34 nothing front-facing could land
> below 0.84, the top two characters of ten, and the whole mask came back as
> `%` and `@`. It runs at ambient 0.2 against a diffuse of 0.82 instead.
>
> Letting the light pick the character is the point of a subject that turns — a
> cell has to climb and fall down the ramp as its surface rotates through the
> key. A baked density would just slide the same characters around the screen.

**What *is* baked is only what the surface carries on its own:** ambient
occlusion, times the mask's own paint. Both arrive badly compressed and are
stretched against their own percentiles rather than used raw — occlusion piles
up at 1 because the mask is mostly convex, and on this model the 10th-to-75th
percentile of texture luminance spans 0.13 to 0.17, since almost all of it is
one dark lacquer with the white markings a few percent in the tail.

> **Tone multiplies the live shading, so it has to sit near 1 and modulate.**
> Normalising it to fill 0..1 halves the piece: a median tone of 0.4 against a
> typical lighting term of 0.6 put the median cell at 0.22 — three characters up
> a ten-character ramp — and the mask came back as a smudge. It lands in
> `TONE_LO..1` instead.

> **The paint is read as luminance and never as colour.** The mesh arrives with
> its own palette, red and white; dropping that on the page would put a second
> colour scheme beside the site's ember ramp and lose both. As brightness it
> survives the translation — a white fang lands at the bright end of the ramp,
> the lacquer at the dark end — and the piece stays one colour scheme with more
> detail in it. The 4096² texture is also **downsampled to 512 first**: at full
> resolution neighbouring points inside one cell differ wildly, and since the
> z-buffer keeps exactly one of them, that difference became salt-and-pepper
> across the whole mask.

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

**The cursor is a lamp, not a glitch.** It used to re-roll a fraction of the
cells inside its radius to random characters on a tick, and that read as
*damage* — the pointer appeared to be corrupting the subject, and because the
re-roll was per cell and per tick it flickered against the smooth tint pass laid
over the top of it.

A brightness lift is the better instrument now that the glyph comes off the live
shading. `HOVER_LIFT` scales the shading term *before* the character is chosen,
so a lit cell walks up the ramp — `:` to `=` to `*` to `@` — monotonically and
in step with its neighbours. The characters still change under the pointer; the
subject just reads as being lit rather than broken.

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

**They carry the line, in katakana.** `エブリシング・カムズ・アット・ア・プライス・トゥ・ペイ`
— the site's own quote, transliterated rather than translated, because that is
what the script is for: Japanese reaches for katakana on foreign words, so an
English sentence set in it is the idiomatic form and not a costume. It also
keeps the band even, every glyph one em wide at roughly one stroke count, where
kanji would swing between two strokes and twenty. Interpuncts rather than spaces
between words, which is the real convention and gives the ring a beat visible
from across the room. Three things this cost:

- **The rings used to carry noise on purpose,** and the reasoning was sound:
  half of any ring is on the far side, where the sequence runs backwards and
  real text just looks like a bug. What makes a sentence survivable there is
  dimming that half to the atlas floor, so it lands as texture — a band with a
  front and a back, where only the front asks to be read. `WORD_FLOOR` had to
  drop to 0.04 to get there: at 0.08, `(0.08 * LEVELS) | 0` is 1, so the far
  half sat on level *one* and never reached the floor built for it.
- **Ring type cannot inherit the portrait's cell.** That cell is
  `scale / GRID_COLS` — four device pixels on a 1x display at 100 columns. Latin
  survives that because it is a few strokes; katakana at four pixels is a grey
  smudge, and the first attempt rendered the rings as a dotted line. `WORD_TILE`
  decouples the two, square, since a katakana glyph is a 1em box rather than the
  tall narrow slot a monospace latin sits in.

  It sits at 4.4, and only about a quarter of the move from the old 3.0 is the
  type actually getting bigger. The rest is standing still against two changes
  pulling opposite ways: the grid went 80 → 124 columns, shrinking `tw`, while
  `scale` grew by a third when the fit moved from the relief's cropped box to a
  bounding sphere. Sized against the grid alone it came out at 6.0, which put
  katakana straight across the composition.
- **Slot counts round to whole repeats of the line.** Slots are placed by angle,
  so forcing the count to a multiple costs a few percent of tracking and buys
  the seam — land on a partial repeat and the loop closes mid-word, which is the
  one thing on a rotating band that reads as broken rather than as running.

A few slots per tick still roll to noise (`WORD_FLICKER`), each on its own phase
(`WORD_TICK_SPREAD`) — rolling the whole ring on one tick reads as a single hard
flicker rather than a stream, and with no churn at all the near half stops
reading as a signal and starts reading as a printed label.

The glyphs come from system Japanese faces, never a webfont: the atlas is baked
on the first layout, so a font still in flight would mean either blocking the
first frame or baking the wrong glyphs and not finding out. `hasKatakana`
guards the case where a machine has no Japanese face at all by comparing
rendered ink against U+FFFF — a permanent noncharacter, so whatever a browser
draws for it *is* that browser's missing glyph — and falls the ring back to
latin.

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
public/cloud.bin      baked point cloud — the only runtime asset
tools/make_glb.py     mesh -> cloud.bin, what ships
tools/make_cloud.py   photo -> relief texture (superseded, see below)
tools/make_oni.py     procedural height field -> relief texture (superseded)
source/portrait.png   the original still, for the relief path
```

`lib/cloud.ts` and `tools/make_glb.py` share constants. **Change a value in
one, change it in the other.**

**The two relief bakers no longer feed the page.** They write `public/cloud.png`
in the old one-pixel-per-cell format, and the runtime decoder for it was removed
along with the grid it needed. They are kept because the reasoning in them is
still good and either could be revived, but reviving one means restoring a
`decodeCloud` alongside `decodeCloudBin` — they are not a drop-in.

## Rebuilding

```bash
python3 -m venv tools/.venv
tools/.venv/bin/pip install numpy pillow scipy

# what this branch ships
tools/.venv/bin/python tools/make_glb.py ~/Downloads/red_oni_mask.glb --preview
```

**Any `.glb` works.** The reader is hand-rolled on `struct` + `numpy` — no
trimesh, no pygltflib — because the venv is already numpy, scipy and Pillow and
a reader this size does not justify a dependency the other bakers would not
share. It handles what an exporter actually emits for a static mesh (one buffer,
tightly packed accessors) and raises on anything past that rather than decoding
it wrong. Primitives are merged, so a mesh split across the 65,535-vertex limit
comes in as one subject.

> **Orientation is the part that needs your eyes.** `--auto` runs a search for
> the pose whose silhouette is most left-right symmetric, and that finds a real
> constraint — but *only one*. A symmetric silhouette pins the symmetry plane's
> normal to the screen's horizontal axis and leaves the model free to rotate
> about that axis, so **pitch is entirely unobservable from the score**.
>
> On this mask the search returned yaw 231°, pitch 0, roll 0 at a symmetry of
> 0.843 — a pose with the mask lying on its side. The upright face is **yaw
> 270°, pitch −10°, roll −90°**, a full 90° of roll away and no worse by that
> measure. The cheap cues do not rescue it either: PCA ranked the axes wrongly,
> because a mask's width and depth run close enough that their order is not
> stable, and the area-weighted mean normal is near zero on a closed mesh.
>
> So: `--auto` to get in the neighbourhood, then look at `--preview` and pass
> `--yaw/--pitch/--roll`. The shipped pose is the `POSE_*` default.

Knobs worth knowing:

| Flag | Does |
| --- | --- |
| `--points` | cloud size, default 42,000 — about 4 per visible cell |
| `--paint` | texture weight, `0` bakes shading-only |
| `--ao-gain` | how hard occlusion darkens the crevices |
| `--preview` | five yaw angles rendered in software → `tools/glb_preview.png` |

`--preview` runs the renderer's own cell rasteriser in numpy — same cull, same
z-buffer, same shading — so a divergence shows up as the preview disagreeing
with the page.

**`GRID_COLS` is the glyph-size knob**, and it lives in `lib/cloud.ts` rather
than in the bake: the cloud has no grid in it, so changing the character density
no longer means re-baking anything.

## Controls

The mask turns on its own — a full revolution in about 75 seconds. Move the
pointer to lean it · drag to spin it, unbounded and with momentum · hovering it
lays a warm highlight under the cursor and lifts the glyphs beneath it up the
ramp · hovering any identity text replays its decode.

## Editing the copy

Name, role, quote and ticker items are constants at the top of `app/page.tsx`.

## Credits

The subject is **[Red Oni Mask](https://sketchfab.com/3d-models/red-oni-mask-6ec59a3aec1d48d78a4997437d792342)**
by [bazgirkiyarash](https://sketchfab.com/bazgirkiyarash), via Sketchfab,
licensed **[CC BY 4.0](http://creativecommons.org/licenses/by/4.0/)**.

The mesh is not redistributed here — `public/cloud.bin` is a derived point
cloud, and the `.glb` itself stays out of the repo. Re-baking needs your own
copy from the link above.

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
