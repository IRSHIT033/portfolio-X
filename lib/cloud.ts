/**
 * 3D ASCII cloud — shared constants and helpers.
 *
 * The subject is baked once by tools/make_glb.py into public/cloud.bin: a cloud
 * of points sampled off a real mesh, each carrying a position, a surface normal,
 * an intrinsic tone and a coverage. At runtime the whole cloud is rotated,
 * culled, lit and rasterised into a grid of character cells, once per frame.
 *
 * The point cloud replaced a relief. Earlier subjects were baked as a cols x rows
 * PNG — one pixel per cell, depth in the green channel — which made them a
 * height field seen from the front, so the piece could only be turned about
 * +/-9 degrees before it read as warping rather than rotating. Real geometry
 * has no such limit and this turns all the way round.
 *
 * Constants here must match tools/make_glb.py.
 */

export const RAMP = " .:-=+*#%@";

/** Glyph height ÷ glyph width. Monospace advance is ~0.6em. */
export const CHAR_ASPECT = 1.8;

/** Perspective strength. 0 would be orthographic. */
export const PERSP_K = 0.44;

/**
 * Key light for the shading pass, in camera space: +x right, +y down, +z away
 * from the viewer. Up, to the left and slightly in front — a standard portrait
 * key. It was originally placed to agree with the light baked into the
 * photograph this piece started from; with a mesh there is nothing to agree
 * with, and it stays here because a high-left key is simply what reads on a
 * face.
 */
const LIGHT_RAW: readonly [number, number, number] = [-0.5, -0.62, -0.6];
const LIGHT_LEN = Math.hypot(...LIGHT_RAW);
export const LIGHT_X = LIGHT_RAW[0] / LIGHT_LEN;
export const LIGHT_Y = LIGHT_RAW[1] / LIGHT_LEN;
export const LIGHT_Z = LIGHT_RAW[2] / LIGHT_LEN;

/**
 * Shading mix.
 *
 * This pass now chooses the glyph as well as the brightness, which is what sets
 * the ambient so much lower than the 0.5 the relief used. There, the baked
 * density picked the character and shading only modulated it, so a high floor
 * cost nothing. Here `AMBIENT + RIM` is a floor on the *ramp*: at the old values
 * no front-facing surface could land below 0.84, the top two characters of ten,
 * and the whole mask came back as '%' and '@'.
 *
 * Letting the light choose the character is the point of a subject that turns.
 * A cell has to change glyph as its surface rotates into the key and out again;
 * a fixed baked density would slide the same characters around the screen.
 */
export const AMBIENT = 0.2;
export const DIFFUSE = 0.82;
/** Grazing-angle term. Lights the silhouette, which is what sells the volume. */
export const RIM = 0.34;

/**
 * Character cells across the model box.
 *
 * Higher than the relief's 80 because the boxes are not the same box. That one
 * was cropped to the subject; this one is a bounding *sphere*, since the model
 * has to stay inside it at every angle — so the subject spans only about 60% of
 * it and needs the extra cells back to hold the same apparent detail.
 */
export const GRID_COLS = 124;

/**
 * How far the normal must face away before a point is dropped, in cos units.
 *
 * Slightly past zero rather than at it. The mask is a closed shell, so its far
 * side projects into the same cells as its near side, and points near the
 * silhouette have normals hovering around perpendicular — culling exactly at 0
 * makes those flicker in and out as the model turns.
 */
export const CULL_BIAS = 0.05;

/** Nearness → brightness. persp spans roughly 0.87–1.17 across a full swing. */
export const NEAR_LO = 0.87;
export const NEAR_SPAN = 0.3;
/** Weight of nearness relative to the shading term. */
export const NEAR_MIX = 0.34;

/**
 * How far the *pointer* may lean the model, radians.
 *
 * These were 0.16 and 0.15 and were a limit on the piece, not a choice: depth
 * was estimated from a photograph and anything past a slight turn tore. Real
 * geometry has no such ceiling, so what is left here is only how much authority
 * to give a cursor that is mostly on its way somewhere else. Dragging is not
 * bounded at all, and the idle spin below turns it through the full circle
 * regardless.
 */
export const MAX_YAW = 0.5;
export const MAX_PITCH = 0.28;

/**
 * Constant yaw drift, radians/ms — a full turn in about 75 seconds.
 *
 * A subject that can only be seen from one side does not need this; one that
 * turns does, because nothing else tells you it is a solid. Slow enough to read
 * as drift rather than as an animation demanding attention, and it means the
 * back of the mask — which is a real, hollow, modelled surface — comes round on
 * its own instead of only for whoever thinks to drag it.
 */
export const IDLE_SPIN = 0.0000838;

/** How fast rotation chases the pointer. Higher = snappier. */
export const EASE = 0.045;

/** Idle sway when the pointer is elsewhere. */
export const IDLE_YAW = 0.05;
export const IDLE_PITCH = 0.045;
export const IDLE_SPEED = 0.00014;

/**
 * Cursor influence, as a radius in model units. Deliberately no positional
 * displacement — pushing cells apart tears a hole in the subject. What it does
 * instead is light: a brightness lift (see HOVER_LIFT) under a warm tint.
 */
export const HOVER_RADIUS = 0.22;
/** Peak opacity of the highlight pass. Kept low; it should read as sheen. */
export const HIGHLIGHT_ALPHA = 0.55;
/* Colour of the highlight is --highlight-rgb, read through themeInk(). Every
   theme sets it to the palest end of its own ramp, so the cursor reads as a
   light brought close to the mask rather than as an effect laid over it. It
   replaces a rotating rainbow, which was legible but belonged to a different
   piece of design than the rest of the page. */

/**
 * Device-pixel budget for the portrait canvas, per frame.
 *
 * Generous enough that any ordinary laptop or 1080p display renders at its
 * native ratio; a 4K or 5K panel steps down to 1 rather than trying to fill
 * 15M+ pixels every frame. Fill has been the dominant cost of this piece
 * throughout, well ahead of the per-cell maths.
 */
export const MAX_DEVICE_PX = 9_500_000;

/**
 * Painter's-algorithm buckets, cheaper than a true sort.
 *
 * The mask no longer relies on this to sort itself — the cell z-buffer resolves
 * its own surfaces exactly. What is left for the buckets is interleaving the
 * mask's cells with the ring glyphs, which is a much coarser problem.
 */
export const DEPTH_BINS = 96;

/**
 * Deterministic 0..1 from two integers.
 *
 * Not Math.random(): the decode churn and the ring flicker are recomputed every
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

/** ── cursor ─────────────────────────────────────────────────────────── */

/**
 * How much the cursor lifts the shading under it, at its centre.
 *
 * This replaced a glyph churn — a fraction of the cells inside the radius were
 * re-rolled to random characters on a tick. That read as damage rather than as
 * light: the cursor appeared to be corrupting the subject, and because the
 * re-roll was per cell and per tick it flickered against the smooth tint pass
 * laid over the top of it.
 *
 * A lift is the better instrument now that the glyph comes off the live shading
 * rather than a baked density. Brightening a cell walks it *up the ramp* — ':'
 * to '=' to '*' to '@' — so the characters still change under the pointer, but
 * monotonically and in step with their neighbours. The subject reads as being
 * lit rather than glitched, which is also what the tint pass was always doing.
 */
export const HOVER_LIFT = 0.62;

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
 * What the rings carry: the site's own line, transliterated into katakana.
 *
 * Katakana rather than hiragana or kanji, and a transliteration rather than a
 * translation, because that is what the script is actually for — Japanese
 * reaches for katakana on foreign and machine words, so an English sentence
 * written in it is the idiomatic form rather than a costume. It also keeps the
 * band even: every glyph is one em wide with roughly the same stroke count,
 * where kanji would swing between two strokes and twenty.
 *
 * Interpuncts, not spaces, between the words. That is the real convention for
 * katakana phrases, and it gives the ring a beat you can see from across the
 * room even when the glyphs themselves are too small to read. The trailing one
 * closes the loop — without it the tail butts straight into the head at the
 * seam, which is the one place a rotating band gets read as broken.
 */
export const WORD_TEXT = "エブリシング・カムズ・アット・ア・プライス・トゥ・ペイ・";

/** The same line, for the fallback set. */
export const WORD_TEXT_FALLBACK = "EVERYTHING COMES AT A PRICE TO PAY / ";

/**
 * Atlas alphabet: every glyph `WORD_TEXT` needs, plus the rest of the base 46
 * and the long-vowel mark, which only ever appear through the flicker. Two
 * trailing spaces for the same reason they were always there — a set with no
 * gaps in it churns as an unbroken bar.
 *
 * Order is arbitrary and internal; nothing outside this file indexes it by
 * hand. `wordStream` resolves the text against it.
 */
export const WORD_CHARS =
  "アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲンブグズッゥプペー・  ";

/**
 * Latin set, used only where the browser cannot draw katakana at all (see
 * `hasKatakana`). It does not have to match `WORD_CHARS` in length — the ring
 * takes its glyph count from whichever set `wordStream` hands back.
 */
export const WORD_CHARS_FALLBACK = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%&@*+=-/\\<>  ";

/**
 * Chance a given slot shows noise instead of its letter on a given tick.
 *
 * The ring used to be pure churn, and the reason was sound: half of it is on
 * the far side, where the sequence runs backwards and legible text reads as a
 * bug. What makes the line survivable there is that the far half is already
 * dimmed to `WORD_FLOOR`, so backwards katakana lands as texture rather than as
 * a mistake. Keeping a few percent of the slots rolling is what stops the near
 * half going the other way and reading as a printed label — it still has to
 * look like a signal being decoded.
 */
export const WORD_FLICKER = 0.07;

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
 * How far past the left and right edges a ring may run on a portrait stage,
 * as a multiple of the half-width.
 *
 * Fitting a ring wholly inside the frame is right on a landscape stage and
 * wrong on a phone. There the subject is fit to the *width*, so the width is
 * also what the ring has to fit inside, and it collapses: measured at 390x780
 * the scale bound out at 0.350, putting the inner ring's radius at 0.393 model
 * units against a mask half-width of 0.391. The rings landed exactly on the
 * silhouette and read as a hoop welded to the mask rather than as an orbit
 * around it. Meanwhile the vertical budget sat at five times what was used.
 *
 * Letting the arcs leave the frame sideways costs the least of any fix. The
 * left and right extremes of an orbit are its most foreshortened part, moving
 * fastest and carrying the least legible type — a ring reads as a ring from the
 * near and far arcs, which stay on screen.
 *
 * 2.2 rather than the 1.6 this started at, because matching desktop's
 * *proportions* is not the goal. At 1.6 a phone got a ring radius 1.61x the
 * mask's half-width against desktop's 1.67x — near parity, and still congested,
 * because on a narrow screen the arcs that clear the mask are the ones running
 * off the edges, so what is left on screen is mostly the part crossing the face.
 * A cramped frame needs the ring proportionally *larger* than a roomy one, not
 * equal to it. At 2.2 the clearance is 2.2x and roughly 120px of each side
 * leaves a 390px-wide screen.
 */
const RING_OVERFLOW_X = 2.2;

/**
 * Largest ring scale that keeps every ring in frame.
 *
 * Solved per ring on both axes rather than assumed, because which axis binds
 * changes with the viewport: height on a landscape stage, width on a phone.
 * Returning the minimum means the radii above can be set for the look and this
 * pulls them in only where a viewport cannot afford them.
 *
 * The horizontal allowance opens up as the stage gets taller than it is wide,
 * and is exactly 1 on anything landscape — so this changes nothing on a desktop
 * and everything on a phone.
 */
export function ringScaleFor(halfWidthModel: number, halfHeightModel: number): number {
  const portrait = Math.min(1, Math.max(0, halfHeightModel / halfWidthModel - 1));
  const overflow = 1 + (RING_OVERFLOW_X - 1) * portrait;

  const roomX = (halfWidthModel * overflow) / RING_BULGE - Math.abs(WORD_CENTER_X);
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
export const WORD_TRACKING = 1.15;

/**
 * Ring cell, as a multiple of the portrait cell. Square — a katakana glyph is a
 * 1em box, not the tall narrow slot a monospace latin sits in.
 *
 * The ring used to inherit the portrait's cell outright, and that was fine only
 * because latin at this size is a few strokes that survive being tiny. The
 * portrait cell is `scale / cols`, which at a 100-column grid on a 1x display
 * is *four device pixels*. Katakana in four pixels is not a small glyph, it is
 * a grey smudge — the ring came back looking like a dotted line.
 *
 * So the ring's type is decoupled from the grid. Nothing forces the two to
 * match: the ring indexes its own atlas and its slots are placed by angle, so
 * the only real constraint is that neighbours do not collide, which is
 * `WORD_TRACKING`'s job. 3x lands the katakana around 12 CSS px on any display
 * — legible, and still clearly secondary to the portrait it orbits.
 *
 * Staying a multiple of `tw` rather than a fixed pixel size is what keeps it
 * consistent across dpr: `tw` already carries the device ratio.
 *
 * 4.4, from 3.0, and only about a quarter of that is the type actually getting
 * bigger. The rest is standing still, against two changes pulling in opposite
 * directions: the grid went from 80 columns to 124, which shrinks `tw`, while
 * `scale` grew by a third when the fit moved from the relief's cropped box to a
 * bounding sphere. Net, an unchanged 3.0 would have come out slightly small —
 * and the 6.0 this was first set to, sized against the grid alone, put katakana
 * across the whole composition.
 */
export const WORD_TILE = 4.4;

/**
 * Fraction of the ring cell a glyph may fill, on both axes. The remainder is
 * the gap that keeps a dense katakana from touching its neighbour's ink.
 */
const WORD_FIT = 0.94;

/** Ring cell in device px, from the portrait's. Square, per `WORD_TILE`. */
export function wordTileWidth(tw: number): number {
  return Math.max(4, Math.round(tw * WORD_TILE));
}

/**
 * Brightness floor and ceiling baked into the ring's atlas.
 *
 * The floor sits far below the portrait's 0.34, and that is the price of
 * carrying a sentence instead of noise. Wrap text around a ring and half of it
 * is on the far side running backwards — physically correct, and the previous
 * floor left it bright enough to read, which is the worst of both: legible
 * enough to try, reversed enough to look like a bug. At a tenth the far half
 * drops to texture. You see a band that has a front and a back, and only the
 * front asks to be read.
 */
const WORD_LEVEL_LO = 0.1;
const WORD_LEVEL_HI = 1.26;

/* The ring's own colour is --ring-rgb, read through themeInk(). Every theme
   sets it well away from the portrait's ramp: the ring and the mask are drawn
   from the same depth sort and pass through each other, so hue is the only
   thing telling you which surface you are looking at — a ring in the
   portrait's own colour read as part of the mask every time it crossed it. */

/**
 * Depth → brightness for the ring type.
 *
 * The far half is dimmed hard so the ring reads as having a front and a back
 * rather than as a flat outline drawn over the portrait.
 */
export const WORD_NEAR_LO = 0.86;
export const WORD_NEAR_SPAN = 0.3;
/**
 * 0.08 put the far half on atlas level *1*, not 0 — `(0.08 * LEVELS) | 0` is 1
 * — so it never actually reached the floor the atlas provides for it, and the
 * reversed text stayed readable. Anything under `1 / LEVELS` lands it on 0.
 */
export const WORD_FLOOR = 0.04;

/**
 * How much of the canvas the model box occupies.
 *
 * Leaves headroom rather than filling the frame: perspective magnifies the near
 * face by up to 1.08, so a tight fit clips as the mask turns.
 *
 * The box being fitted is a bounding *sphere*, which is the concession the full
 * rotation costs. A box cropped to the subject holds it tighter, and that is
 * what the relief did — but it is only sound while there is one viewing angle.
 * Turn the model and a cropped box no longer contains it. The sphere does, at
 * every angle, at the price of the subject spanning about 60% of it; `GRID_COLS`
 * is raised to buy the character detail back.
 *
 * It used to be the *rings* that set this, not the subject. `ringScaleFor`
 * already re-solves them against the viewport every layout, so giving the
 * subject the room and letting the rings pull themselves in costs nothing.
 */
export const MODEL_FIT = 0.93;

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

export const MONO_STACK =
  'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace';

/**
 * Font stack for the ring type. The mono stack has no Japanese coverage at all,
 * so the katakana is drawn from whatever face the platform ships — Hiragino on
 * macOS, Yu Gothic on Windows, Noto on Android and most Linux, with the mono
 * stack still on the end to catch the fallback set's latin.
 *
 * All system faces, deliberately. A webfont would be a request that has to land
 * before the atlas can be baked, and the atlas is baked on the first layout —
 * we would either block the first frame on it or bake the wrong glyphs and not
 * find out until someone looked.
 */
export const WORD_FONT_STACK =
  '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", YuGothic, ' +
  '"Noto Sans JP", "Noto Sans CJK JP", Meiryo, "MS Gothic", ' +
  MONO_STACK;

const glyphCache = new Map<string, boolean>();

/**
 * Whether this browser can actually draw every one of `chars` in the ring's
 * font stack.
 *
 * Every current desktop and mobile OS ships a Japanese face, but one that does
 * not would bake a ring of tofu into the atlas — and there is no second chance,
 * since the atlas is drawn once at layout and blitted from then on. So render a
 * glyph and compare its ink against U+FFFF: a permanent noncharacter, which no
 * font is allowed to map, so whatever comes back for it *is* this browser's
 * "missing glyph". Identical ink means the character is missing too.
 */
export function hasGlyphs(...chars: readonly string[]): boolean {
  const key = chars.join("");
  const cached = glyphCache.get(key);
  if (cached !== undefined) return cached;

  const S = 24;
  const cv = document.createElement("canvas");
  cv.width = S;
  cv.height = S;
  // This probe is the one place in the piece that reads pixels back, and it
  // does so several times in a row; without the hint Chrome warns and keeps the
  // surface on the GPU, which makes each readback a stall.
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    glyphCache.set(key, false);
    return false;
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `${S - 4}px ${WORD_FONT_STACK}`;
  ctx.fillStyle = "#fff";

  // FNV-1a over the alpha channel — the fill is flat white, so alpha alone
  // carries the whole shape.
  const ink = (ch: string) => {
    ctx.clearRect(0, 0, S, S);
    ctx.fillText(ch, S / 2, S / 2);
    const d = ctx.getImageData(0, 0, S, S).data;
    let h = 2166136261;
    for (let i = 3; i < d.length; i += 4) {
      h ^= d[i];
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  };

  const missing = ink("￿");
  const ok = chars.every((ch) => ink(ch) !== missing);
  glyphCache.set(key, ok);
  return ok;
}

/**
 * Two glyphs rather than one, because a latin face carrying a stray katakana it
 * happens to have is not the same as a face that can set the script.
 */
export function hasKatakana(): boolean {
  return hasGlyphs("ア", "ヲ");
}

export type WordStream = {
  /** Atlas alphabet actually in use. */
  chars: string;
  /** The line, as glyph indices into `chars`. */
  index: Uint8Array;
};

let stream: WordStream | null = null;

/**
 * The line resolved against whichever alphabet this browser can draw.
 *
 * Resolving once, here, is what keeps the fallback from leaking outward: the
 * ring asks for indices and a glyph count and never learns which script it got.
 */
export function wordStream(): WordStream {
  if (stream) return stream;

  const jp = hasKatakana();
  const chars = jp ? WORD_CHARS : WORD_CHARS_FALLBACK;
  const text = jp ? WORD_TEXT : WORD_TEXT_FALLBACK;

  const index = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    // A character missing from the alphabet would be a typo in one of the two
    // constants above; fall back to the blank rather than to glyph 0, so it
    // shows up as a gap in the band instead of a plausible wrong letter.
    const at = chars.indexOf(text[i]);
    index[i] = at < 0 ? chars.length - 1 : at;
  }

  stream = { chars, index };
  return stream;
}

type RGB = readonly [number, number, number];

/**
 * Where the portrait's four ramp stops sit. Positions live here, colours live
 * in CSS — the shape of the ramp is a property of the shading, not of a theme.
 */
const PALETTE_POSITIONS = [0.0, 0.35, 0.7, 1.0] as const;

/** Used only if a custom property is missing, which would mean a broken build. */
const INK_FALLBACK: readonly RGB[] = [
  [0x1a, 0x0b, 0x33],
  [0x3d, 0x8b, 0xff],
  [0x22, 0xe5, 0xc8],
  [0xe6, 0xfb, 0xff],
];

type ThemeInk = {
  /** Ramp stops, shadow to specular. Four stops rather than a single hue lifted
      through brightness, so the shading carries a hue shift as well as a value
      shift and the mask reads as lit rather than as tinted. */
  stops: readonly (readonly [number, RGB])[];
  /** Base colour of the ring type, before the level multipliers. */
  ring: RGB;
  /** Colour of the cursor's sheen pass. */
  highlight: string;
};

let inkCache: ThemeInk | null = null;

function channels(value: string, fallback: RGB): RGB {
  const p = value.trim().split(/[\s,]+/).map(Number);
  return p.length === 3 && p.every(Number.isFinite) ? [p[0], p[1], p[2]] : fallback;
}

/**
 * The current theme's canvas colours, read from the custom properties on
 * :root and held until the theme changes.
 *
 * Canvas cannot resolve a CSS variable, so these used to be a second copy of
 * the palette living in this file — which meant a theme switch recoloured the
 * text and left the portrait and the rings behind. Reading them here keeps
 * globals.css the only place a colour is written down.
 */
export function themeInk(): ThemeInk {
  if (inkCache) return inkCache;

  const cs = getComputedStyle(document.documentElement);
  const at = (name: string, fb: RGB) => channels(cs.getPropertyValue(name), fb);

  const hi = at("--highlight-rgb", [0xc8, 0xff, 0xf4]);
  inkCache = {
    stops: PALETTE_POSITIONS.map(
      (t, i) => [t, at(`--portrait-${i}`, INK_FALLBACK[i])] as const,
    ),
    ring: at("--ring-rgb", [0x8b, 0x5c, 0xf6]),
    highlight: `rgb(${hi[0]}, ${hi[1]}, ${hi[2]})`,
  };
  return inkCache;
}

/**
 * Drop the cached colours so the next atlas build picks up a new theme. The
 * caller is responsible for forcing that rebuild — see ascii-3d.
 */
export function resetThemeInk(): void {
  inkCache = null;
}

export function paletteAt(t: number): [number, number, number] {
  const stops = themeInk().stops;
  const c = Math.min(1, Math.max(0, t));
  let a = stops[0];
  let b = stops[stops.length - 1];
  for (let s = 0; s < stops.length - 1; s++) {
    if (c >= stops[s][0] && c <= stops[s + 1][0]) {
      a = stops[s];
      b = stops[s + 1];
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
  /** Model-space position per point. */
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  /** Unit surface normal per point, model space. Camera-facing reads nz < 0. */
  nx: Float32Array;
  ny: Float32Array;
  nz: Float32Array;
  /** Intrinsic brightness — occlusion and paint, everything but the live light. */
  tone: Float32Array;
  /** Coverage 0..1 per point. */
  cover: Float32Array;
  count: number;
};

/** 'ACL1' */
const CLOUD_MAGIC = 0x41434c31;

/**
 * Decode public/cloud.bin.
 *
 * A flat buffer rather than a PNG read back through a canvas, which is what the
 * relief used. That path cost a hack the format still carries a comment about:
 * canvas readback premultiplies alpha, so a baker writing RGBA had to burn the
 * alpha channel on a constant 255 or watch it corrupt the other three. Nothing
 * here needs an image decoder, so nothing here pays for one.
 *
 * The typed-array views are copied out rather than kept. They are windows onto
 * the fetched buffer, and holding them would pin the whole thing — including the
 * int16 and int8 source ranges — for the life of the page.
 */
export function decodeCloudBin(buf: ArrayBuffer): Cloud {
  const head = new DataView(buf);
  if (head.getUint32(0, false) !== CLOUD_MAGIC) {
    throw new Error("cloud.bin: bad magic");
  }
  const count = head.getUint32(4, true);

  let o = 8;
  const pos = new Int16Array(buf, o, count * 3);
  o += count * 6;
  const nrm = new Int8Array(buf, o, count * 3);
  o += count * 3;
  const toneRaw = new Uint8Array(buf, o, count);
  o += count;
  const coverRaw = new Uint8Array(buf, o, count);

  const x = new Float32Array(count);
  const y = new Float32Array(count);
  const z = new Float32Array(count);
  const nx = new Float32Array(count);
  const ny = new Float32Array(count);
  const nz = new Float32Array(count);
  const tone = new Float32Array(count);
  const cover = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const p = i * 3;
    x[i] = pos[p] / 65534;
    y[i] = pos[p + 1] / 65534;
    z[i] = pos[p + 2] / 65534;
    nx[i] = nrm[p] / 127;
    ny[i] = nrm[p + 1] / 127;
    nz[i] = nrm[p + 2] / 127;
    tone[i] = toneRaw[i] / 255;
    cover[i] = coverRaw[i] / 255;
  }

  return { x, y, z, nx, ny, nz, tone, cover, count };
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
export function buildWordAtlas(tileW: number, tileH: number): HTMLCanvasElement {
  const w = Math.max(2, Math.ceil(tileW));
  const h = Math.max(2, Math.ceil(tileH));
  const chars = wordStream().chars;
  const n = chars.length;

  const atlas = document.createElement("canvas");
  atlas.width = w * n;
  atlas.height = h * LEVELS;

  const ctx = atlas.getContext("2d");
  if (!ctx) return atlas;

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // Per-character size, not one size for the set — and fit on both axes.
  //
  // The two scripts overflow a square cell in opposite directions: katakana is
  // a full em wide against a latin monospace advance of 0.6, so it runs over
  // the sides, while latin's cap height is the taller of the two and runs over
  // the top. The blit reads a fixed tile, so either one comes back sliced.
  //
  // Measured rather than assumed from those ratios, because the ring's stack
  // resolves latin to a *proportional* Japanese face on most machines (Hiragino
  // measures 'A' at 0.77em, not 0.6), and the ink box is what actually has to
  // fit, not the advance.
  const base = Math.max(4, w / 0.6);
  const roomW = w * WORD_FIT;
  const roomH = h * WORD_FIT;
  const size = new Float64Array(n);
  ctx.font = `${base}px ${WORD_FONT_STACK}`;
  for (let ci = 0; ci < n; ci++) {
    const m = ctx.measureText(chars[ci]);
    const inkH = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    const kW = m.width > roomW ? roomW / m.width : 1;
    const kH = inkH > roomH ? roomH / inkH : 1;
    size[ci] = base * Math.min(kW, kH);
  }

  const ring = themeInk().ring;
  for (let li = 0; li < LEVELS; li++) {
    const k = WORD_LEVEL_LO + ((WORD_LEVEL_HI - WORD_LEVEL_LO) * li) / (LEVELS - 1);
    ctx.fillStyle = `rgb(${Math.min(255, ring[0] * k) | 0}, ${Math.min(255, ring[1] * k) | 0}, ${
      Math.min(255, ring[2] * k) | 0
    })`;
    for (let ci = 0; ci < n; ci++) {
      if (chars[ci] === " ") continue;
      ctx.font = `${size[ci]}px ${WORD_FONT_STACK}`;
      ctx.fillText(chars[ci], ci * w + w / 2, li * h + h / 2);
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
  ctx.fillStyle = themeInk().highlight;

  for (let gi = 0; gi < n; gi++) {
    if (RAMP[gi] === " ") continue;
    ctx.fillText(RAMP[gi], gi * w + w / 2, h / 2);
  }
  return atlas;
}
