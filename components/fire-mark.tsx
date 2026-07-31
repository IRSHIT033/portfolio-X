"use client";

import { useEffect, useState, type CSSProperties } from "react";

import { hasGlyphs } from "@/lib/cloud";

/**
 * 火 — the mark that stands in for the name, on the splash and beside it.
 *
 * Starts true and only ever falls back, for two reasons. It keeps SSR and the
 * first client render agreeing, so there is no hydration mismatch; and the
 * fallback is for a machine carrying no CJK face at all, which in practice
 * means a bare Linux desktop. Everywhere else the probe confirms what is
 * already on screen and nothing moves.
 *
 * The square is the mark this replaced, kept as the fallback because it is the
 * one shape that needs no font. It takes its size in em and its colour from
 * `currentColor`, so a caller styles both branches with the same className.
 */
export default function FireMark({
  className,
  style,
}: {
  className?: string;
  style?: CSSProperties;
}) {
  const [drawable, setDrawable] = useState(true);

  useEffect(() => setDrawable(hasGlyphs("火")), []);

  const cls = ["fire-mark shrink-0", className].filter(Boolean).join(" ");

  // aria-hidden on both: the name beside it already carries the text, and a
  // screen reader announcing "fire" ahead of someone's name helps nobody.
  return drawable ? (
    <span aria-hidden className={cls} style={style}>
      火
    </span>
  ) : (
    <i aria-hidden className={`${cls} inline-block size-[0.62em] bg-current`} style={style} />
  );
}
