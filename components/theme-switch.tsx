"use client";

import { useEffect, useState } from "react";

import { DEFAULT_THEME, isTheme, THEME_KEY, THEMES, type ThemeId } from "@/lib/theme";

/**
 * Three swatches, one per palette.
 *
 * Setting data-theme on <html> is the whole mechanism — every colour in the
 * piece resolves through a custom property, so the DOM retints on the next
 * frame. The canvas cannot read those properties, so it watches the attribute
 * and rebuilds its atlases; see the observer in ascii-3d.
 */
export default function ThemeSwitch() {
  // Mirrors what the boot script in <head> already applied, so the first paint
  // and this state agree without reading localStorage during render.
  const [theme, setTheme] = useState<ThemeId>(DEFAULT_THEME);

  useEffect(() => {
    const applied = document.documentElement.dataset.theme;
    if (isTheme(applied)) setTheme(applied);
  }, []);

  function pick(id: ThemeId) {
    setTheme(id);
    document.documentElement.dataset.theme = id;
    try {
      localStorage.setItem(THEME_KEY, id);
    } catch {
      // Private mode and locked-down browsers throw here. The theme still
      // applies for this visit; it just will not be remembered.
    }
  }

  return (
    <div
      role="group"
      aria-label="Colour theme"
      className="pointer-events-auto flex items-center gap-2"
    >
      {THEMES.map((t) => {
        const on = t.id === theme;
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => pick(t.id)}
            aria-label={`${t.label} theme`}
            aria-pressed={on}
            title={t.label}
            // The swatch reads its own theme's accent, not the active one, so
            // the row shows what each choice would do rather than three copies
            // of the current colour. data-theme on the button scopes the
            // override to it.
            data-theme={t.id}
            className={[
              "size-4 rounded-full bg-accent transition-all duration-200",
              // The active state is carried by a ring rather than by dimming
              // the other two: a swatch is a colour sample, and a sample at
              // half strength is the wrong colour.
              on
                ? "opacity-100 ring-1 ring-ink/70 ring-offset-2 ring-offset-bg"
                : "opacity-70 hover:scale-115 hover:opacity-100",
              "focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-ink",
            ].join(" ")}
          />
        );
      })}
    </div>
  );
}
