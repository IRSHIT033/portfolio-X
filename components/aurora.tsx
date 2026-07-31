/**
 * Aurora field behind everything.
 *
 * The effect is Aceternity's aurora-background, ported rather than installed:
 * the shadcn route wanted an init that rewrites globals.css, a cn() helper for
 * a component that takes no props here, and a tailwind.config.js to hold the
 * keyframe — none of which this project has. The technique is intact and lives
 * in the aurora block in globals.css; see the note there for what changed.
 *
 * A layer rather than the original's wrapper component. Upstream renders a
 * <main> that centres its children inside a 100vh flex column, which is a
 * layout this piece already has its own opinion about.
 *
 * No state, no canvas, no animation frame: this replaced a second full-viewport
 * canvas that ran its own rAF loop, and the point of the replacement was to
 * leave the whole frame budget to the portrait.
 */
export default function Aurora() {
  return (
    // The z-index here isolates the field, so its difference blend resolves
    // against itself rather than against the page behind it.
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div className="aurora-field" />
      <div className="aurora-grain" />
    </div>
  );
}
