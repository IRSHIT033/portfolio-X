"use client";

import { useEffect, useState } from "react";

import FireMark from "@/components/fire-mark";

const LETTER_MS = 85;
const HOLD_MS = 260;

/**
 * Teal field, the fire mark, letter-by-letter word, then a wipe up. The mark is
 * the same one the name carries, so the splash introduces it before the page
 * arrives rather than being a shape you never see again.
 */
export default function BootOverlay({
  word = "LOADING",
  onDone,
}: {
  word?: string;
  onDone: () => void;
}) {
  const [shown, setShown] = useState(0);
  const [wiped, setWiped] = useState(false);

  useEffect(() => {
    if (shown < word.length) {
      const t = setTimeout(() => setShown((n) => n + 1), LETTER_MS);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => {
      setWiped(true);
      onDone();
    }, HOLD_MS);
    return () => clearTimeout(t);
  }, [shown, word.length, onDone]);

  return (
    <div
      aria-hidden
      className="fixed inset-0 z-100 flex flex-col items-center justify-center gap-3.5 bg-accent transition-[clip-path] duration-900 ease-[cubic-bezier(.76,0,.24,1)]"
      style={{ clipPath: wiped ? "inset(0 0 100% 0)" : "inset(0 0 0 0)" }}
    >
      <FireMark className="text-bg" style={{ fontSize: 22 }} />
      <div className="label-lg font-medium text-bg" style={{ letterSpacing: "0.34em", textIndent: "0.34em" }}>
        {[...word].map((c, i) => (
          <span key={i} className={i < shown ? "opacity-100" : "opacity-0"}>
            {c}
          </span>
        ))}
      </div>
    </div>
  );
}
