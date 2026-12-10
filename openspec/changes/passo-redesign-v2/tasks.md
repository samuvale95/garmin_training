## How the tasks run

- **Waves**: tasks in the same wave run in parallel, each in its own git worktree (`isolation: worktree`), branch `v2/<task-id>`. The orchestrator merges a wave into `claude/claim-credit-endpoint-bsy2tw` before the next wave starts.
- **Where**: `cloud` = Claude Code sub-agent in this repo. `mac` = Claude Code or Claude Desktop on Samuele's Mac with the Blender MCP addon running (`blender-mcp`), repo cloned locally.
- **Rules for every web task** (paste into each sub-agent prompt):
  1. Read `design.md` D1–D6 of this change and `web/AGENTS.md` first. Next 16: read `web/node_modules/next/dist/docs/` before using a Next API.
  2. Tokens only (no raw hex outside `globals.css`); 4 type sizes; 3 radii; 4/8 spacing; Italian copy, specific verbs.
  3. Every page calls `useScreenReady`; busy buttons use `dis()`; errors `role="alert"`; tappables have `data-track`.
  4. Never: card stacks, box-in-box, hard `0 4px 0` lips, middot metadata strings, 2 px progress bars, a second bollino on screen.
  5. Done = `npm run lint` and `npm run build` clean + Playwright screenshots at 390×844 and 1440×900, light, dark and reduced motion, saved in `openspec/changes/passo-redesign-v2/shots/<task-id>/`, with the 5-second test written in the PR note.
- **Mac contract** (Fiato and line art): outputs land at fixed paths with fixed formats (below), so the cloud tasks code against them before they exist.

## Wave 0 — Foundations (1 cloud agent, then gate)

- [ ] **W0.1 Tokens and type** · cloud
  Replace the token block in `web/src/app/globals.css` with D2 (light + dark); map legacy names (`--accent`, `--sport-*`, `--ok/warn/danger`) to the new tokens so v1 screens keep working. Archivo axes per D3. Add the `passo_v2` cookie flag read in `AppShell.tsx`.
  Accept: `wada.py tokens 179` contrasts reproduced in a comment; no hex outside the token block (grep).
- [ ] **W0.2 Motion and haptics** · cloud
  `web/src/lib/motion.ts`: `SPRINGS`/`TIMINGS` for the 5 motions of D4, keep `usePrefersReducedMotion`. New `web/src/lib/haptics.ts` (`tick`, `confirm`, `warn`, feature-detected, user setting).
  Accept: unit test of the reduced-motion branch; haptics no-op on desktop.
- [ ] **W0.3 v2 primitives** · cloud · `web/src/components/v2/`
  `Field` (full-bleed blue band), `Bollino` (with ring on field, `layoutId` support), `Figure` (number + unit + label), `LineArt` (inline SVG + `draw` once per session), `Sheet` (bottom sheet with `sheet-rise` from an origin `layoutId`, focus trap, swipe-down + close button), `DetentSlider` (4 detents, keyboard arrows, `aria-valuetext`, haptic tick), `Row` (paper list row). Dev page `/dev/kit` (excluded in production) showing all states.
  Accept: kit screenshots pass the craft gate (radii concentric, nowrap at 390, no box-in-box).
- [ ] **GATE 0** · Samuele reviews `/dev/kit` screenshots before Wave 1.

## Wave M — Mac, Blender MCP (starts with Wave 0, runs in parallel)

- [ ] **M.1 Fiato model** · mac
  Using Blender MCP, build Fiato per D7: body sphere + geometry-nodes hair (`#f3a257`), eyes, mouth, legs, blue shoes `#1c4286`; shape keys `facile`, `giusta`, `dura`, `troppo`; studio light top-left, transparent film, camera 512×512.
  Out: `assets-src/mascotte/fiato.blend`, 4 still PNGs `assets-src/mascotte/preview/<pose>.png`.
  Accept: Samuele approves the 4 stills (GATE M1). Face readable at 160 px; fur colour identical in all poses.
- [ ] **M.2 Renders and atlas** · mac · after GATE M1
  `assets-src/mascotte/render.py` (bpy, headless) renders `scrub` 48 f, `idle_<pose>` 4×16 f, `festa_settimana` 36 f, `festa_gara` 36 f; `pack_atlas.py` packs WebP atlases (8 columns, quality 80) + `<set>.json` `{frameW, frameH, cols, frames, detents?}`.
  Out: `web/public/mascotte/{scrub,idle_facile,idle_giusta,idle_dura,idle_troppo,festa_settimana,festa_gara}.{webp,json}`.
  Accept: `blender -b fiato.blend -P render.py` reproduces everything without MCP; budgets per D7 (check-in ≤ 1.2 MB, each festa ≤ 500 KB).
- [ ] **M.3 Line art set** · mac
  Per D8: Grease Pencil Line Art on simple scenes → SVG → `svgo` + path merge.
  Out: `web/public/illustrazioni/v2/<name>.svg` for the 10 names in D8.
  Accept: GATE M3, side by side with the references; ≤ 6 KB each; ≤ 4 paths each (needed for `draw`). If rejected → hand-drawn fallback.

## Wave 1 — Structure (4 cloud agents in parallel, after GATE 0)

- [ ] **W1.1 Navigation 5 → 3** · cloud
  `Workspace.tsx`, `TabBar.tsx`, new `web/src/app/(tabs)/forma/page.tsx` (sections as placeholders with the real headings), redirects in `next.config.ts` per D5, sidebar with 3 items. Remove points/badges/old `Mascot` message from all v2 screens.
  Accept: every legacy route in D5 resolves (Playwright loop), no 404; tab focus order correct.
- [ ] **W1.2 Profilo a Blocchi** · cloud · `components/v2/BlockProfile.tsx`
  Input `TrainingSession.steps` (`Step`, `RepeatBlock`, `duration_type`, `duration_value`, `target_pace`, `target_hr`). Width = time share (distance steps converted with target pace, else the athlete's easy pace from `paces.py` data), height = effort 1–5, direct labels, `draw` reveal in time order, variants `field` (paper on blue) and `paper` (blue on paper), `micro` (Piano rows, no labels), and `compare` (planned dashed + executed solid).
  Accept: fixtures for easy run, threshold 3×2 km, fartlek, long run with progression, strength (non-run → no profile, line art instead); labels never collide at 390 px.
- [ ] **W1.3 Oggi pre-run** · cloud · `tabs-views/TodayView.tsx` (v2 branch)
  Layout per D6 Oggi pre-run with `Field`, `LineArt`, `BlockProfile`, readiness line, `Sposta o adatta` button (origin for the sheet), rows `Cibo`, `Domani`. States: rest day, double session (`PIÙ TARDI OGGI` row), caution readiness, loading (skeleton shaped like the field), sync error, not on Garmin yet.
  Accept: first viewport 390×844 contains kind, structure, both figures, profile and the button.
- [ ] **W1.4 Backend: 48 h context + correlations** · cloud · Python
  (a) `training_plan/session_variant.py` + `api/schemas.py`: `SessionVariantRequest.recent_missed` (last 48 h missed/off-plan sessions, computed server-side), used by the variant prompt and by a new `recover_suggestion` field. (b) `training_plan/correlations.py`: add daytime stress, Body Battery, time of day, consecutive run days, skipped weekdays; output rows `{cause, effect, delta, unit, n_pairs, confidence}`, minimum pairs per D-rule (no row under 6 pairs).
  Accept: `uv run pytest` green, new tests for each factor with synthetic data; no LLM in the computation.

## Wave 2 — Flows and Forma (4 cloud agents in parallel)

- [ ] **W2.1 Sposta o adatta sheet** · cloud · `components/v2/AdaptSheet.tsx`
  Per D6. Uses `/plan/move-check`, `/plan/move-decisions`, `/plan/session-variant`, `/garmin/workouts/reschedule`; `before-after` preview with `BlockProfile compare`; 8 s undo; voice via Web Speech API only if available. Replaces `AdaptationCard`, `MoveControl`, `SessionVariantPanel`, `/body/conflict` entry points in v2.
  Accept: blocked move shows the deterministic reason + `warn()`; undo restores the plan and Garmin.
- [ ] **W2.2 Post-run + check-in with Fiato** · cloud · `components/v2/{PostRun,CheckInSheet,FiatoCanvas}.tsx`
  Previsto/Eseguito in the field (`StravaActivityMatch` / `WorkoutAnalysis`), verdict line, `Com'è andata?` → `CheckInSheet` per D6: `DetentSlider` → `FiatoCanvas` frame + tint; body chips + existing pain areas; save via `useSaveCheckIn` (contract unchanged). `FiatoCanvas` reads the atlas JSON contract of M.2 and falls back to 2D faces.
  Accept: works with atlas absent and present; 60 fps scrub on a mid Android (Chrome performance trace); keyboard-only completion possible.
- [ ] **W2.3 Piano** · cloud · `tabs-views/WeekView.tsx` (v2 branch)
  Per D6: week header, totals, day rows with `BlockProfile micro`, status text, bollino on today with `dot-travel` on move, `Recupera` on missed rows → `AdaptSheet` pre-filled; `Programmi` link in the header.
  Accept: week with 2 sessions on one day, a missed day, a moved session, an empty week.
- [ ] **W2.4 Forma** · cloud · `app/(tabs)/forma/` + `components/v2/forma/*`
  Corsia di Forma (SVG, scrub → level-3 sheet), Aderenza 4×7 + 80/20 (HTML rows), Righello gara + 3 leve, Pattern rows from W1.4, Ultime corse. Edge states per archive §4 (<14 d, no goal, uncertain prediction band, night data missing).
  Accept: every number traceable to an endpoint (comment per component); no legend needed (direct labels).

## Wave 3 — Delight, cleanup, QA

- [ ] **W3.1 Celebrations** · cloud — per D9, `components/v2/Celebration.tsx`, triggers from `progress.py` week state + goal race match, dedupe flag. Accept: fires once per event; reduced-motion shows the last frame.
- [ ] **W3.2 Cleanup** · cloud — flip `passo_v2` default on, delete v1 views and unused components (`ClayFloat`, `ClayLoader`, `TiltCard`, `LoadingIndicator3D`, `Illustration` clay map, `ProgressBits` gamification), remove `web/public/illustrazioni/*.webp` clay files once unreferenced. Accept: `grep` finds no import of deleted files; build size not larger than v1.
- [ ] **W3.3 QA and craft gate** · cloud (fresh agent, read-only on code) — Playwright run of every screen × state × {390, 1440} × {light, dark, reduced-motion}; WCAG check (axe); craft gate (concentric radii, ≤3 radii, 4/8, no box-in-box, nowrap at 390, one bollino); substitution test; a written report `openspec/changes/passo-redesign-v2/verification.md` with screenshots. Findings go back as fix tasks, never silently patched by QA.
- [ ] **GATE 3** · Samuele uses v2 for 3 real days (run + check-in + one adapt) before the default flips in production.
