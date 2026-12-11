> **2026-12-11 — superseded direction.** The visual system below (Wada #179, poster, bollino, Archivo) was replaced by the approved mock-up round 8: premium sport, 3 themes (Editoriale chiaro default, Grafite e crema, Notte luminosa), hand-drawn icons/line art, 3D line-art loader animations, Fiato as static placeholder, profile/onboarding/settings, AI credits. v2 replaces v1 directly (no flag). See `design.md` and `tasks.md`; the old ones are kept as `*-superseded.md`.

## Why

The 2026-12-04 redesign (3 tabs, `Sposta o adatta`, 5 infographics) was locked on paper but never built: the app still ships 5 tabs, clay 3D illustrations and a crimson accent. In the meantime Samuele collected visual references (2026-12-10): ultramarine/cream line-art apps (Cool Cat's, Brew Bliss), a periwinkle illustration pack with one red dot (play dot), a 3D fuzzy mood creature driven by a slider, Bloom's big rounded blocks. This change turns the locked architecture plus those references into one buildable, phased plan.

## What Changes

- **Visual system v2**: Sanzo Wada combination **#179** (Deep Lyons Blue `#1c4286`, Red Orange `#dd4027`, Golden Yellow `#f3a257`), Archivo (already loaded) in 4 sizes, 3 radii, 4/8 spacing. Replaces the crimson token set in `web/src/app/globals.css`.
- **Thesis**: a screen-printed race poster. Flat blue fields to the screen edge, white single-stroke line art, and one recurring mark: the red-orange **bollino** that always means "now / here".
- **Illustrations**: 18 clay PNGs retired; replaced by about 10 single-stroke line-art SVGs that draw themselves once (stroke reveal).
- **One 3D character** (working name *Fiato*), modelled and rendered in Blender through Blender MCP on Samuele's Mac. It is used **only** in the post-run check-in (slider Facile → Troppo changes pose and background tint) and in **celebrations** (week completed, race done).
- **Navigation 3 tabs**: `Oggi`, `Piano`, `Forma`. Old routes redirect; nothing is lost.
- **Screens**: Oggi pre-run (blue poster + Profilo a Blocchi), Oggi post-run (Previsto/Eseguito + check-in with Fiato), Piano week, Forma (Corsia di Forma, Aderenza 4×7 + 80/20, Righello gara + 3 leve, Pattern causa → effetto), shared `Sposta o adatta` bottom sheet.
- **Motion system**: 5 named motions only, each tied to cause/effect or continuity; transform/opacity only; haptic ticks (no audio); full `prefers-reduced-motion` fallback.
- **Backend**: `correlations.py` extended (stress, Body Battery, time of day, consecutive days, skipped weekdays) — already decided 2026-12-04; `SessionVariantRequest` gains last-48h missed context (open item from the brain).
- **BREAKING (UI only)**: tab bar goes from 5 to 3; gamification UI (points, badges, old `Mascot` message) is removed from screens. API contracts stay.

## Capabilities

### New Capabilities
- `passo-redesign-v2`: visual system v2, 3-tab navigation, the five infographics, the check-in character, the motion system and their states.

### Modified Capabilities
None at spec level. `ux-navigation-foundations` (change `passo-ux-foundations`) is superseded on destinations: 5 → 3.

## Impact

`web/src/app/globals.css`, `web/src/lib/motion.ts`, new `web/src/lib/haptics.ts`, `web/src/components/{Workspace,TabBar,CheckInCard,Illustration}.tsx`, `web/src/components/tabs-views/*`, new `web/src/components/v2/*`, new route `web/src/app/(tabs)/forma/`, `web/public/illustrazioni/` (line art), new `web/public/mascotte/`, new `assets-src/mascotte/` (Blender sources and scripts). Backend: `training_plan/correlations.py`, `training_plan/session_variant.py`, `training_plan/api/routes_body.py`. No new npm dependency (framer-motion already present). No DB migration.

## Non-goals

New metrics or algorithms beyond the two backend items; nutrition redesign beyond the one `Oggi` row; desktop-specific layouts beyond a centred 390–480px column plus the existing sidebar; WebGL/three.js at runtime.
