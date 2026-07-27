"use client";

import { useEffect, useRef, useState } from "react";

const CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%&@*+=-/\\<>";

/** Re-roll rate of the unresolved glyphs. Per-frame is too flickery to read. */
const TICK_MS = 34;

/**
 * Deterministic per (index, tick) glyph.
 *
 * Not Math.random(): the scramble is recomputed on every animation frame, so a
 * fresh random per frame would re-roll far faster than TICK_MS and undo the
 * throttle. Hashing the tick keeps each glyph stable within its window.
 */
function glyphFor(i: number, tick: number): string {
  let h = (i * 374761393 + tick * 668265263) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return CHARS[h % CHARS.length];
}

type Props = {
  text: string;
  /** Flips true when the page is revealed. */
  active?: boolean;
  /** Milliseconds before this element starts decoding. */
  delay?: number;
  /** Milliseconds between adjacent characters resolving. */
  stagger?: number;
  /** How long each character scrambles before locking. */
  hold?: number;
  replayOnHover?: boolean;
  className?: string;
};

export default function Scramble({
  text,
  active = true,
  delay = 0,
  stagger = 22,
  hold = 260,
  replayOnHover = false,
  className,
}: Props) {
  // starts as the real text so SSR and hydration agree; the page is still
  // faded out at this point, so the swap to scrambled is never seen
  const [out, setOut] = useState(text);
  const [run, setRun] = useState(0);
  const rafRef = useRef(0);

  useEffect(() => {
    if (!active) return;

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setOut(text);
      return;
    }

    const chars = [...text];
    const start = performance.now() + delay;

    const loop = (now: number) => {
      const t = now - start;
      const tick = Math.floor(t / TICK_MS);
      let settled = true;

      const next = chars
        .map((c, i) => {
          if (c === " ") return " ";
          if (t >= i * stagger + hold) return c;
          settled = false;
          // every character scrambles from the outset, so the string keeps its
          // final width and nothing reflows while it decodes
          return glyphFor(i, tick);
        })
        .join("");

      setOut(next);
      if (settled) setOut(text);
      else rafRef.current = requestAnimationFrame(loop);
    };

    rafRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafRef.current);
  }, [active, text, delay, stagger, hold, run]);

  return (
    <span
      className={className}
      onPointerEnter={replayOnHover ? () => setRun((n) => n + 1) : undefined}
      // the scrambled glyphs are decoration; screen readers get the real text
      aria-label={text}
    >
      <span aria-hidden>{out}</span>
    </span>
  );
}
