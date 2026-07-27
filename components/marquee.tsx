"use client";

/**
 * Wanted-poster ticker. The track holds the item list twice and slides exactly
 * -50%, so the loop is seamless without measuring anything.
 */
export default function Marquee({ items }: { items: readonly string[] }) {
  const run = [...items, ...items];

  return (
    <div className="relative w-full overflow-hidden border-y border-white/8 py-3.5">
      {/* fade the ends so text doesn't collide with the viewport edge */}
      <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-32 bg-gradient-to-r from-bg to-transparent" />
      <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-32 bg-gradient-to-l from-bg to-transparent" />

      <div className="flex w-max animate-marquee gap-12 will-change-transform motion-reduce:animate-none">
        {run.map((item, i) => (
          <span key={i} className="label flex shrink-0 items-center gap-12 text-ink/50">
            <span className="text-accent">&laquo;</span>
            {item}
            <span className="text-accent">&raquo;</span>
          </span>
        ))}
      </div>
    </div>
  );
}
