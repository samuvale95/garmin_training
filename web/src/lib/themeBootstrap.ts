/** Server-safe theme constants: imported by the root layout (a Server Component). */
export const THEME_STORAGE_KEY = "passo-theme";

/** Runs inline in <head> before first paint (layout.tsx), so the stored theme is on
 * <html> before anything is drawn: no flash of carta on a grafite phone. Kept tiny and
 * dependency-free; the logic must match `resolveTheme` in lib/theme.ts. */
export const THEME_BOOTSTRAP_SCRIPT = `(function(){var d=document.documentElement;try{var p=localStorage.getItem("${THEME_STORAGE_KEY}");if(p!=="carta"&&p!=="grafite"&&p!=="notte"){p=window.matchMedia("(prefers-color-scheme: dark)").matches?"grafite":"carta"}d.setAttribute("data-theme",p)}catch(e){d.setAttribute("data-theme","carta")}})();`;
