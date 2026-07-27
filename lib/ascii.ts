/**
 * ASCII conversion core.
 *
 * Kept free of React so the same constants drive the live canvas and
 * tools/render_ascii.py, which bakes the exports. Change a value here and
 * change it there.
 */

export type Ramp = { readonly name: string; readonly chars: string };

export const RAMPS: readonly Ramp[] = [
  { name: "ASCII 10", chars: " .:-=+*#%@" },
  {
    name: "ASCII 70",
    chars:
      " .'`^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$",
  },
  { name: "BLOCKS", chars: " ░▒▓█" },
  { name: "BINARY", chars: " ..0011" },
] as const;

export const COLS_STEPS = [48, 64, 80, 100, 128, 160] as const;

/** Glyph height ÷ glyph width. Monospace advance is ~0.6em. */
export const CHAR_ASPECT = 1.8;

/**
 * The source is a "plate": one video carrying two stacked signals.
 *   y      0..1023  the frame
 *   y   1024..2047  the person matte, greyscale
 * See tools/make_plate.py for why this beats an alpha-channel codec.
 */
export const PLATE = { w: 576, h: 2048 } as const;
export const SOURCE = { w: 576, h: 1024 } as const;

/** Applied to the downsampled frame before tone mapping. */
export const GRADE = "saturate(1.15) contrast(1.05)";

export const BG = "#080809";
export const ACCENT = "#f9481f";
export const INK = "#f2f2f0";

export const MONO_STACK =
  'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace';

/**
 * Monochromatic ramp built from the site palette: a deep ember through the
 * accent to a hot tint. Hue stays in one family, so density reads as tone
 * rather than as colour.
 */
export const PALETTE_STOPS: readonly (readonly [number, readonly [number, number, number]])[] = [
  [0.0, [0x2b, 0x09, 0x03]],
  [0.45, [0xf9, 0x48, 0x1f]],
  [1.0, [0xff, 0xd2, 0xb8]],
] as const;

/**
 * Tone mapping for the cut-out portrait.
 *
 * With the sky gone the exposure problem changes: we only have the person, who
 * sits in a narrow band of the histogram. `exposure*` stretches that band to
 * the full ramp — measured once across the whole clip (p2/p98 of luminance
 * inside the matte) rather than per frame, so the image cannot pulse.
 *
 * A slice of matte-weighted local contrast is mixed back in for facial detail;
 * the weighting matters, since an unmasked blur would drag the local mean
 * toward the removed background and halo the silhouette.
 *
 * `floor` guarantees every cell inside the matte draws at least a '.', so dark
 * hair reads as sparse texture instead of punching holes in the cut-out.
 */
export const TONE = {
  exposureLo: 0.08,
  exposureHi: 0.69,
  blurRadius: 6,
  detail: 1.7,
  base: 0.6,
  globalMix: 0.3,
  /** Blend of exposure stretch vs. local contrast. */
  percentileMix: 0.65,
  floor: 0.13,
  /** Matte remap, firms up H.264-softened edges. */
  matteLo: 0.25,
  matteHi: 0.75,
} as const;

/** Row count that keeps the source aspect ratio intact for a given column count. */
export function rowsFor(cols: number): number {
  return Math.max(2, Math.round((cols * (SOURCE.h / SOURCE.w)) / CHAR_ASPECT));
}

/** Rec.709 luma, 0..1, from 8-bit channels. */
export function luma(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** 256-entry RGB lookup built from PALETTE_STOPS. */
export function buildPalette(): Uint8Array {
  const lut = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let a = PALETTE_STOPS[0];
    let b = PALETTE_STOPS[PALETTE_STOPS.length - 1];
    for (let s = 0; s < PALETTE_STOPS.length - 1; s++) {
      if (t >= PALETTE_STOPS[s][0] && t <= PALETTE_STOPS[s + 1][0]) {
        a = PALETTE_STOPS[s];
        b = PALETTE_STOPS[s + 1];
        break;
      }
    }
    const span = b[0] - a[0] || 1;
    const k = (t - a[0]) / span;
    lut[i * 3] = a[1][0] + (b[1][0] - a[1][0]) * k;
    lut[i * 3 + 1] = a[1][1] + (b[1][1] - a[1][1]) * k;
    lut[i * 3 + 2] = a[1][2] + (b[1][2] - a[1][2]) * k;
  }
  return lut;
}

/**
 * Separable box blur, 3 passes — close enough to a Gaussian of the same radius
 * and O(n) regardless of radius. Writes the result back into `src`.
 */
export function blurField(
  src: Float32Array,
  scratch: Float32Array,
  cols: number,
  rows: number,
  radius: number,
): void {
  const w = radius * 2 + 1;
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < rows; y++) {
      const o = y * cols;
      let sum = 0;
      for (let x = -radius; x <= radius; x++) sum += src[o + Math.min(cols - 1, Math.max(0, x))];
      for (let x = 0; x < cols; x++) {
        scratch[o + x] = sum / w;
        sum += src[o + Math.min(cols - 1, x + radius + 1)] - src[o + Math.max(0, x - radius)];
      }
    }
    for (let x = 0; x < cols; x++) {
      let sum = 0;
      for (let y = -radius; y <= radius; y++)
        sum += scratch[Math.min(rows - 1, Math.max(0, y)) * cols + x];
      for (let y = 0; y < rows; y++) {
        src[y * cols + x] = sum / w;
        sum +=
          scratch[Math.min(rows - 1, y + radius + 1) * cols + x] -
          scratch[Math.max(0, y - radius) * cols + x];
      }
    }
  }
}

/**
 * Deterministic per-cell values driving the resolve-in reveal.
 * xorshift32 — stable across reloads, so the reveal is choreographed, not random.
 */
export function makeNoise(n: number): Float32Array {
  const out = new Float32Array(n);
  let s = 0x2f6e2b1;
  for (let i = 0; i < n; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    out[i] = s / 4294967296;
  }
  return out;
}

/**
 * Pre-render every ramp glyph, white on transparent, into a horizontal strip.
 * Per-cell drawImage off this strip is far cheaper than per-cell fillText,
 * which is what makes a 160-column grid viable at 60fps.
 */
export function buildAtlas(chars: string, tw: number, th: number): HTMLCanvasElement {
  const w = Math.max(1, Math.ceil(tw));
  const h = Math.max(1, Math.ceil(th));

  const atlas = document.createElement("canvas");
  atlas.width = w * chars.length;
  atlas.height = h;

  const ctx = atlas.getContext("2d");
  if (!ctx) return atlas;

  ctx.font = `${Math.max(4, w / 0.6)}px ${MONO_STACK}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#fff";

  for (let i = 0; i < chars.length; i++) {
    if (chars[i] === " ") continue;
    ctx.fillText(chars[i], i * w + w / 2, h / 2);
  }
  return atlas;
}
