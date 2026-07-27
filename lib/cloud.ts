/**
 * 3D ASCII cloud — shared constants and helpers.
 *
 * The portrait is baked once by tools/make_cloud.py into public/cloud.png,
 * one pixel per ASCII cell (R = density, G = depth, B = coverage). At runtime
 * every cell is a billboarded glyph in 3D, rotated and projected per frame.
 *
 * Constants here must match tools/make_cloud.py.
 */

export const RAMP = " .:-=+*#%@";

/** Glyph height ÷ glyph width. Monospace advance is ~0.6em. */
export const CHAR_ASPECT = 1.8;

/**
 * Z displacement applied to the baked depth, in model units.
 *
 * Raised from 0.26: at that amplitude the relief was shallow enough that
 * rotating the model mostly slid it sideways instead of turning a solid. It
 * does not go higher than this — the projected cell spacing grows with depth,
 * and past roughly this much the sheet pulls apart into loose dots.
 */
export const Z_AMP = 0.34;

/** Perspective strength. 0 would be orthographic. */
export const PERSP_K = 0.44;

/**
 * Key light for the shading pass, in camera space: +x right, +y down, +z away
 * from the viewer. Up, to the left and slightly in front — a standard portrait
 * key, placed to agree with the light already in the photograph rather than
 * fighting it.
 */
const LIGHT_RAW: readonly [number, number, number] = [-0.5, -0.62, -0.6];
const LIGHT_LEN = Math.hypot(...LIGHT_RAW);
export const LIGHT_X = LIGHT_RAW[0] / LIGHT_LEN;
export const LIGHT_Y = LIGHT_RAW[1] / LIGHT_LEN;
export const LIGHT_Z = LIGHT_RAW[2] / LIGHT_LEN;

/**
 * Shading mix. The baked density already carries the photograph's own lighting
 * — it decides *which* glyph each cell gets — so this pass only modulates
 * brightness. Ambient stays high and diffuse moderate for that reason: a full
 * relight on top of the original would read as muddy rather than sculpted.
 */
export const AMBIENT = 0.5;
export const DIFFUSE = 0.58;
/** Grazing-angle term. Lights the silhouette, which is what sells the volume. */
export const RIM = 0.34;

/** How hard the baked depth gradient tips the surface normal. */
export const NORMAL_GAIN = 1.9;

/** Nearness → brightness. persp spans roughly 0.87–1.17 across a full swing. */
export const NEAR_LO = 0.87;
export const NEAR_SPAN = 0.3;
/** Weight of nearness relative to the shading term. */
export const NEAR_MIX = 0.34;

/**
 * Rotation limits, radians. Depth is estimated, not measured — it holds up at
 * this range and would fall apart near a profile view.
 *
 * Yaw is deliberately the smaller of the two now. Under yaw the near and far
 * cells slide in *opposite* directions — the piece does not translate, its
 * centroid moves about 4px across the whole sweep — and on a symmetric subject
 * that counter-slide reads as the face warping rather than turning. A
 * photographed head hides it, because a nose and an off-centre part sell the
 * rotation; a mask has nothing asymmetric to sell it with. Pitch has no such
 * problem: the same parallax reads as a nod.
 */
export const MAX_YAW = 0.16;
export const MAX_PITCH = 0.15;

/** How fast rotation chases the pointer. Higher = snappier. */
export const EASE = 0.045;

/** Idle sway when the pointer is elsewhere. */
export const IDLE_YAW = 0.05;
export const IDLE_PITCH = 0.045;
export const IDLE_SPEED = 0.00014;

/**
 * Cursor influence. Deliberately no positional displacement — pushing cells
 * apart tears a hole in the portrait. This is a tint only: a soft iridescent
 * highlight laid over the glyphs that are already there.
 */
export const HOVER_RADIUS = 0.22;
/** Peak opacity of the highlight pass. Kept low; it should read as sheen. */
export const HIGHLIGHT_ALPHA = 0.55;
/**
 * Colour of the highlight — a light warm skin tone, so the cursor reads as a
 * lamp brought close to a face rather than as an effect laid over it. It
 * replaces a rotating rainbow, which was legible but belonged to a different
 * piece of design than the rest of the page.
 */
export const HIGHLIGHT_TINT = "#ffdcc0";

/**
 * Device-pixel budget for the portrait canvas, per frame.
 *
 * Generous enough that any ordinary laptop or 1080p display renders at its
 * native ratio; a 4K or 5K panel steps down to 1 rather than trying to fill
 * 15M+ pixels every frame. Fill has been the dominant cost of this piece
 * throughout, well ahead of the per-cell maths.
 */
export const MAX_DEVICE_PX = 9_500_000;

/** Painter's-algorithm buckets. Cheaper than a true sort, and enough at ±18°. */
export const DEPTH_BINS = 96;

/**
 * Deterministic 0..1 from two integers.
 *
 * Not Math.random(): both the decode and the cursor churn are recomputed every
 * frame, so a fresh random per frame would re-roll far faster than the tick
 * throttle and turn into flicker. Hashing (cell, tick) holds each glyph still
 * inside its window — the same reason `scramble.tsx` does it.
 */
export function hash2(a: number, b: number): number {
  let h = (a * 374761393 + b * 668265263) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h >>> 8) / 16777216;
}

/** Ramp indices that actually mark. Index 0 is the space. */
export const RAMP_LO = 1;
export const RAMP_HI = RAMP.length - 1;

/** ── decode-in ──────────────────────────────────────────────────────── */

/** Total time for the portrait to resolve out of noise. */
export const DECODE_MS = 1250;
/** How much of that a single cell spends churning before it locks. */
export const DECODE_BAND = 0.42;
/** Blend of per-cell randomness into the top-down sweep, 0..1. */
export const DECODE_JITTER = 0.42;
/** Re-roll interval for unresolved glyphs. Per-frame is unreadable. */
export const DECODE_TICK_MS = 42;

/** ── cursor churn ───────────────────────────────────────────────────── */

/**
 * Peak fraction of cells churning at the centre of the cursor. Not 1: the face
 * has to stay legible under your own pointer, and a full dissolve just erases
 * the subject where you are looking hardest.
 */
export const CHURN_PEAK = 0.55;
export const CHURN_TICK_MS = 55;

/** ── words in orbit ─────────────────────────────────────────────────── */

export type WordRing = {
  radius: number;
  /** Height of the ring's plane, model units. */
  y: number;
  /** Tips the plane toward the viewer — 0 is edge-on, which is a flat line. */
  tiltX: number;
  /** Radians/ms, signed. Opposing directions keep the two rings from pairing. */
  speed: number;
  /** Decorrelates this ring's glyph stream from the others'. */
  seed: number;
};

/**
 * Two rings of running code orbiting the head.
 *
 * The characters go through the same transform and the same depth sort as the
 * portrait cells, so a ring genuinely passes behind the head and back out in
 * front — that was the one good idea in the spiral this replaced.
 *
 * They carry a churning codec stream rather than legible copy. Real words read
 * as a caption and want to be read, which fights the portrait; and half of any
 * ring is on the far side, where the sequence runs backwards and legible text
 * just looks like a mistake. Noise has no correct direction.
 *
 * Sized to the largest that still reads as a *ring*. Past roughly this the
 * ellipse outgrows the viewport and you stop seeing an orbit at all — only the
 * two arcs that happen to cross the frame, which read as stray horizontal
 * bands. 4x was tried and does exactly that.
 *
 * The binding axis is height, not width, and it is set by the upper ring: the
 * ring's vertical reach is |y| * cos(tiltX) + radius * sin(tiltX), so pulling
 * that ring toward the centre and flattening it slightly is what paid for the
 * extra radius on both.
 */
export const WORD_RINGS: readonly WordRing[] = [
  { radius: 1.12, y: -0.22, tiltX: 0.22, speed: 0.00013, seed: 0 },
  { radius: 1.18, y: 0.22, tiltX: 0.3, speed: -0.0001, seed: 91711 },
] as const;

/**
 * Alphabet of the stream. Same set as `scramble.tsx`, plus two spaces — without
 * gaps the ring is an unbroken bar of characters rather than something with the
 * cadence of data.
 */
export const WORD_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%&@*+=-/\\<>  ";

/** Base re-roll interval per character, ms. */
export const WORD_TICK_MS = 110;
/**
 * Spread of re-roll phase across slots, in ticks. Zero would re-roll the whole
 * ring on the same frame, which reads as one hard flicker instead of a stream.
 */
export const WORD_TICK_SPREAD = 9;

/**
 * Centre of the rings, in model units.
 *
 * 0.12 while the subject was the photograph, whose head sat right of centre in
 * the frame. The oni mask is modelled symmetrically and crops to its own
 * bounding box, so it is centred and this is not. Re-measure it whenever the
 * subject changes — the rings orbit this point, not the drawn mass, and
 * getting it wrong is not obvious until you notice the orbit is lopsided.
 */
export const WORD_CENTER_X = 0.0;

/**
 * Headroom the fit reserves per ring, over its nominal radius.
 *
 * Covers two things, not one: perspective magnifies the near arc, and yaw then
 * swings the whole ring sideways on top of that. Sized for perspective alone
 * (1.15) the rings sat inside the frame at rest and sheared off the right edge
 * the moment the pointer turned the head.
 */
const RING_BULGE = 1.3;

/**
 * Largest ring scale that keeps every ring wholly inside the frame.
 *
 * Solved per ring on both axes rather than assumed, because which axis binds
 * changes with the viewport: height on a landscape stage, width on a phone.
 * Returning the minimum means the radii above can be set for the look and this
 * pulls them in only where a viewport cannot afford them.
 */
export function ringScaleFor(halfWidthModel: number, halfHeightModel: number): number {
  const roomX = halfWidthModel / RING_BULGE - Math.abs(WORD_CENTER_X);
  const roomY = halfHeightModel / RING_BULGE;
  let s = 1;
  for (const r of WORD_RINGS) {
    s = Math.min(s, roomX / r.radius);
    // |y| does not scale with the ring, so it comes off the budget first
    s = Math.min(s, (roomY - Math.abs(r.y) * Math.cos(r.tiltX)) / (r.radius * Math.sin(r.tiltX)));
  }
  return Math.max(0.1, Math.min(1, s));
}

/** Letter-spacing as a multiple of the glyph advance. */
export const WORD_TRACKING = 1.35;

/**
 * Depth → brightness for the ring type.
 *
 * The far half is dimmed hard so the ring reads as having a front and a back
 * rather than as a flat outline drawn over the portrait.
 */
export const WORD_NEAR_LO = 0.86;
export const WORD_NEAR_SPAN = 0.3;
export const WORD_FLOOR = 0.08;

/**
 * How much of the canvas the model box occupies.
 *
 * Leaves headroom rather than filling the frame: perspective magnifies the near
 * face by up to 1.08 and yaw slides it sideways on top of that, so a tight fit
 * clips on the swing. The orbiting type needs a little more again — its upper
 * ring reaches about 0.62 once bulged, against the portrait's own 0.56.
 */
export const MODEL_FIT = 0.84;

/**
 * Brightness steps baked into the atlas, so per-cell drawing needs no
 * fillStyle or globalAlpha changes — only drawImage.
 *
 * Widened at both ends alongside the shading pass: shading is worth little if
 * the darkest and brightest levels are close together, and 14 steps keep the
 * larger range from banding across a cheek.
 */
export const LEVELS = 14;
export const LEVEL_LO = 0.34;
export const LEVEL_HI = 1.55;

export const BG = "#08080a";
export const ACCENT = "#f9481f";
export const INK = "#f2f2f0";

export const MONO_STACK =
  'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace';

/** Monochromatic ramp built from the site palette. */
export const PALETTE_STOPS: readonly (readonly [number, readonly [number, number, number]])[] = [
  [0.0, [0x2b, 0x09, 0x03]],
  [0.45, [0xf9, 0x48, 0x1f]],
  [1.0, [0xff, 0xd2, 0xb8]],
] as const;

export function paletteAt(t: number): [number, number, number] {
  const c = Math.min(1, Math.max(0, t));
  let a = PALETTE_STOPS[0];
  let b = PALETTE_STOPS[PALETTE_STOPS.length - 1];
  for (let s = 0; s < PALETTE_STOPS.length - 1; s++) {
    if (c >= PALETTE_STOPS[s][0] && c <= PALETTE_STOPS[s + 1][0]) {
      a = PALETTE_STOPS[s];
      b = PALETTE_STOPS[s + 1];
      break;
    }
  }
  const k = (c - a[0]) / (b[0] - a[0] || 1);
  return [
    a[1][0] + (b[1][0] - a[1][0]) * k,
    a[1][1] + (b[1][1] - a[1][1]) * k,
    a[1][2] + (b[1][2] - a[1][2]) * k,
  ];
}

export type Cloud = {
  cols: number;
  rows: number;
  /** Model-space position per active cell. */
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  /** Ramp index per active cell. */
  glyph: Uint8Array;
  /** Coverage 0..1 per active cell. */
  cover: Float32Array;
  /** Unit surface normal per active cell, model space. */
  nx: Float32Array;
  ny: Float32Array;
  nz: Float32Array;
  count: number;
};

/**
 * Decode the baked texture into flat per-cell arrays.
 * Empty cells and cells whose glyph is a space are dropped here rather than
 * skipped every frame.
 *
 * Surface normals are derived here too. The baked texture has no normal
 * channel, but it does have depth, and this is the only place the cells are
 * still laid out as a grid — once they are flattened into the draw list a cell
 * no longer knows who its neighbours are, so the gradient has to be taken now.
 */
export function decodeCloud(img: ImageData): Cloud {
  const { width: cols, height: rows, data } = img;
  const n = RAMP.length;
  const aspectY = (rows / cols) * CHAR_ASPECT;

  // Depth, blurred across covered neighbours only.
  //
  // Two reasons not to differentiate the raw channel: it is 8-bit, and one LSB
  // over one cell is about a quarter of the slope of real facial relief, so the
  // normals would be mostly quantisation noise; and outside the silhouette the
  // channel reads 0, which decodes as *nearest*, so an unguarded difference
  // would flip every edge normal to face the wrong way.
  const inside = (c: number, r: number) =>
    c >= 0 && c < cols && r >= 0 && r < rows && data[(r * cols + c) * 4 + 2] > 5;

  const depth = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!inside(c, r)) continue;
      let sum = 0;
      let w = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (!inside(c + dc, r + dr)) continue;
          sum += data[((r + dr) * cols + c + dc) * 4 + 1] / 255;
          w++;
        }
      }
      depth[r * cols + c] = w ? sum / w : data[(r * cols + c) * 4 + 1] / 255;
    }
  }

  // model units per cell step
  const stepX = 1 / (cols - 1);
  const stepY = aspectY / (rows - 1);

  const x: number[] = [];
  const y: number[] = [];
  const z: number[] = [];
  const glyph: number[] = [];
  const cover: number[] = [];
  const nx: number[] = [];
  const ny: number[] = [];
  const nz: number[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const o = (r * cols + c) * 4;
      const coverage = data[o + 2] / 255;
      if (coverage <= 0.02) continue;

      const density = data[o] / 255;
      const gi = Math.min(n - 1, (density * n) | 0);
      if (RAMP[gi] === " ") continue;

      x.push(c / (cols - 1) - 0.5);
      y.push((r / (rows - 1) - 0.5) * aspectY);
      z.push((data[o + 1] / 255 - 0.5) * Z_AMP);
      glyph.push(gi);
      cover.push(coverage);

      // central difference, falling back to this cell where a neighbour is
      // outside the silhouette so the edge gets a flat normal, not a cliff
      const here = depth[r * cols + c];
      const at = (cc: number, rr2: number) => (inside(cc, rr2) ? depth[rr2 * cols + cc] : here);
      const gx = ((at(c + 1, r) - at(c - 1, r)) * Z_AMP) / (2 * stepX);
      const gy = ((at(c, r + 1) - at(c, r - 1)) * Z_AMP) / (2 * stepY);

      // z grows away from the viewer, so the camera-facing normal is (gx, gy, -1)
      const ux = gx * NORMAL_GAIN;
      const uy = gy * NORMAL_GAIN;
      const len = Math.hypot(ux, uy, 1) || 1;
      nx.push(ux / len);
      ny.push(uy / len);
      nz.push(-1 / len);
    }
  }

  return {
    cols,
    rows,
    x: Float32Array.from(x),
    y: Float32Array.from(y),
    z: Float32Array.from(z),
    glyph: Uint8Array.from(glyph),
    cover: Float32Array.from(cover),
    nx: Float32Array.from(nx),
    ny: Float32Array.from(ny),
    nz: Float32Array.from(nz),
    count: glyph.length,
  };
}

/**
 * Atlas of every (ramp glyph × brightness level) combination, pre-coloured.
 *
 * Density drives both which glyph is drawn and its colour, so the two can be
 * baked together. That means the hot loop is pure drawImage with no canvas
 * state changes — the difference between ~6k cells being cheap and expensive.
 */
export function buildAtlas(tw: number, th: number): HTMLCanvasElement {
  const w = Math.max(2, Math.ceil(tw));
  const h = Math.max(2, Math.ceil(th));
  const n = RAMP.length;

  const atlas = document.createElement("canvas");
  atlas.width = w * n;
  atlas.height = h * LEVELS;

  const ctx = atlas.getContext("2d");
  if (!ctx) return atlas;

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `${Math.max(4, w / 0.6)}px ${MONO_STACK}`;

  for (let li = 0; li < LEVELS; li++) {
    const level = LEVEL_LO + ((LEVEL_HI - LEVEL_LO) * li) / (LEVELS - 1);
    for (let gi = 0; gi < n; gi++) {
      if (RAMP[gi] === " ") continue;
      const [r, g, b] = paletteAt((gi + 0.5) / n);
      ctx.fillStyle = `rgb(${Math.min(255, r * level) | 0}, ${
        Math.min(255, g * level) | 0
      }, ${Math.min(255, b * level) | 0})`;
      ctx.fillText(RAMP[gi], gi * w + w / 2, li * h + h / 2);
    }
  }
  return atlas;
}

/**
 * Atlas for the orbiting type: (character × brightness level), accent hue.
 *
 * A separate atlas from the portrait's because the alphabets do not overlap —
 * the portrait draws from a 10-glyph density ramp, this from the codec set.
 */
export function buildWordAtlas(tw: number, th: number): HTMLCanvasElement {
  const w = Math.max(2, Math.ceil(tw));
  const h = Math.max(2, Math.ceil(th));
  const n = WORD_CHARS.length;

  const atlas = document.createElement("canvas");
  atlas.width = w * n;
  atlas.height = h * LEVELS;

  const ctx = atlas.getContext("2d");
  if (!ctx) return atlas;

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `${Math.max(4, w / 0.6)}px ${MONO_STACK}`;

  for (let li = 0; li < LEVELS; li++) {
    const k = 0.34 + (0.92 * li) / (LEVELS - 1);
    ctx.fillStyle = `rgb(${Math.min(255, 0xf9 * k) | 0}, ${Math.min(255, 0x6a * k) | 0}, ${
      Math.min(255, 0x38 * k) | 0
    })`;
    for (let ci = 0; ci < n; ci++) {
      if (WORD_CHARS[ci] === " ") continue;
      ctx.fillText(WORD_CHARS[ci], ci * w + w / 2, li * h + h / 2);
    }
  }
  return atlas;
}

/**
 * Second atlas, one glyph row in the highlight tint, used only by the pass
 * under the cursor. A single row: the tint no longer varies per cell, so the
 * gradient comes entirely from the per-cell alpha.
 */
export function buildHighlightAtlas(tw: number, th: number): HTMLCanvasElement {
  const w = Math.max(2, Math.ceil(tw));
  const h = Math.max(2, Math.ceil(th));
  const n = RAMP.length;

  const atlas = document.createElement("canvas");
  atlas.width = w * n;
  atlas.height = h;

  const ctx = atlas.getContext("2d");
  if (!ctx) return atlas;

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `${Math.max(4, w / 0.6)}px ${MONO_STACK}`;
  ctx.fillStyle = HIGHLIGHT_TINT;

  for (let gi = 0; gi < n; gi++) {
    if (RAMP[gi] === " ") continue;
    ctx.fillText(RAMP[gi], gi * w + w / 2, h / 2);
  }
  return atlas;
}
