"use client";

import { useEffect, useRef } from "react";

import { MONO_STACK } from "@/lib/cloud";

const RAMP = " .:-=+*#";
/** Cell width in CSS px. Larger = cheaper and calmer. */
const CELL = 11;
const CHAR_ASPECT = 1.8;
const LEVELS = 5;

/**
 * Cool slate, deliberately not the accent. Tinting the field with the same
 * warm orange as the portrait made the two read as one surface — the glyphs
 * are identical, so hue is the only thing separating figure from ground.
 */
const TINT: readonly [number, number, number] = [0x6b, 0x7a, 0x99];
const LEVEL_LO = 0.18;
const LEVEL_HI = 0.52;

/** Backdrop runs at a fraction of the portrait's rate — nothing here moves fast. */
const FRAME_MS = 1000 / 24;

function buildAtlas(tw: number, th: number): HTMLCanvasElement {
  const n = RAMP.length;
  const c = document.createElement("canvas");
  c.width = tw * n;
  c.height = th * LEVELS;
  const ctx = c.getContext("2d");
  if (!ctx) return c;

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `${Math.max(4, tw / 0.6)}px ${MONO_STACK}`;

  for (let li = 0; li < LEVELS; li++) {
    const k = LEVEL_LO + ((LEVEL_HI - LEVEL_LO) * li) / (LEVELS - 1);
    ctx.fillStyle = `rgb(${(TINT[0] * k) | 0}, ${(TINT[1] * k) | 0}, ${(TINT[2] * k) | 0})`;
    for (let gi = 0; gi < n; gi++) {
      if (RAMP[gi] === " ") continue;
      ctx.fillText(RAMP[gi], gi * tw + tw / 2, li * th + th / 2);
    }
  }
  return c;
}

/**
 * Slow domain-warped plasma rendered as sparse ASCII, with a radial hole in the
 * middle so it never competes with the portrait sitting on top of it.
 */
export default function AsciiBackdrop() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let atlas: HTMLCanvasElement | null = null;
    let cols = 0;
    let rows = 0;
    let tw = CELL;
    let th = Math.round(CELL * CHAR_ASPECT);
    let dpr = 1;
    let raf = 0;
    let lastDraw = 0;

    function resize() {
      // Pinned to 1: this is a soft background field, and at dpr 2 it was a
      // second full-viewport 7M-pixel canvas competing with the portrait.
      dpr = 1;
      const w = window.innerWidth;
      const h = window.innerHeight;
      cv!.width = Math.round(w * dpr);
      cv!.height = Math.round(h * dpr);

      tw = Math.round(CELL * dpr);
      th = Math.round(CELL * CHAR_ASPECT * dpr);
      cols = Math.ceil(cv!.width / tw) + 1;
      rows = Math.ceil(cv!.height / th) + 1;
      atlas = buildAtlas(tw, th);
    }

    function draw(now: number) {
      raf = requestAnimationFrame(draw);
      if (!atlas || now - lastDraw < FRAME_MS) return;
      lastDraw = now;

      const t = reduced ? 0 : now * 0.00016;
      const n = RAMP.length;
      const cx = cols / 2;
      const cy = rows / 2;
      const rx = cols * 0.5;
      const ry = rows * 0.5;

      ctx!.clearRect(0, 0, cv!.width, cv!.height);

      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const u = x * 0.13;
          const v = y * 0.22;

          // Domain-warped sines — organic without needing real noise. Four
          // octaves with falling amplitude, rather than three equal ones:
          // equal weights make a few huge blobs that pool on one side, which
          // reads as a bug instead of a texture.
          const wx = u + Math.sin(v * 0.6 + t * 1.1) * 1.1;
          const wy = v + Math.cos(u * 0.45 - t * 0.9) * 0.9;
          let s =
            Math.sin(wx + t) * 0.5 +
            Math.sin(wy * 1.3 - t * 0.7) * 0.3 +
            Math.sin((wx + wy) * 0.8 + t * 1.5) * 0.2 +
            Math.sin((wx - wy) * 1.9 - t * 2.1) * 0.15;
          s = (s / 1.15 + 1) / 2; // -> 0..1

          // Soft hole where the portrait sits. Wide, and ramping in gradually,
          // so the field never crowds the silhouette — the portrait needs
          // clean black around its edge to read as a separate object.
          const dx = (x - cx) / rx;
          const dy = (y - cy) / ry;
          const d = Math.sqrt(dx * dx + dy * dy);
          s *= Math.min(1, Math.max(0, (d - 0.5) / 0.32));

          if (s < 0.36) continue;

          const gi = Math.min(n - 1, (s * n) | 0);
          if (RAMP[gi] === " ") continue;
          const li = Math.min(LEVELS - 1, (((s - 0.36) / 0.64) * LEVELS) | 0);

          ctx!.drawImage(atlas!, gi * tw, li * th, tw, th, x * tw, y * th, tw, th);
        }
      }
    }

    resize();
    window.addEventListener("resize", resize);
    raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return (
    <canvas
      ref={ref}
      aria-hidden
      className="pointer-events-none fixed inset-0 -z-10 size-full"
    />
  );
}
