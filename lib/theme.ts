/**
 * The three palettes. Colours live in globals.css under
 * :root[data-theme="…"]; this file only names them and handles the swap.
 */
export const THEMES = [
  { id: "oni", label: "Oni" },
  { id: "ember", label: "Ember" },
  { id: "frost", label: "Frost" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

export const DEFAULT_THEME: ThemeId = "oni";

export const THEME_KEY = "portrait-theme";

export function isTheme(v: unknown): v is ThemeId {
  return THEMES.some((t) => t.id === v);
}

/**
 * Runs before first paint, inlined into the document head.
 *
 * Without it the page renders the default palette and then corrects itself
 * once React mounts, which on a saved theme is a visible flash of the wrong
 * colours across the whole piece. Kept to one statement and wrapped, because
 * localStorage throws outright in a locked-down browser and this script blocks
 * rendering — a throw here would leave the page blank rather than mis-coloured.
 */
export const THEME_BOOT_SCRIPT = `try{var t=localStorage.getItem(${JSON.stringify(
  THEME_KEY,
)});if(t&&${JSON.stringify(
  THEMES.map((t) => t.id),
)}.indexOf(t)>-1)document.documentElement.dataset.theme=t}catch(e){}`;
