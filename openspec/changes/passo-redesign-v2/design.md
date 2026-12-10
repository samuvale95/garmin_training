## Context

- Locked 2026-12-04 (brain `projects/passo/shared.md`, archive `passo-ui-redesign.md`): 3 tabs, `Sposta o adatta`, 5 infographics, rejection log v1–v4, craft gate.
- Current code (main @ 9c15e67): 5 tabs (`/today /week /activities /body /nutrition`), Archivo, crimson `--accent #c42250`, 18 clay PNGs in `web/public/illustrazioni`, framer-motion 12, `lib/motion.ts` durations 120–1300 ms.
- Stale, ignore: `PIANO_RIPROGETTAZIONE_UX.md` (2026-10-30, 5-tab plan), branches `redesign-ui`, `feat/airbnb-style-motion-ui` (Sept, unrelated history).
- References 2026-12-10: Cool Cat's, Brew Bliss (ultramarine field + white line art + self-drawing loader), fuzzy 3D mood creature (slider drives face + background), Bloom (big rounded blocks), play dot (one red dot on periwinkle line art), yellow mood tracker (week strip of faces).
- Decisions 2026-12-10 (Samuele): line art + exactly one 3D character; Wada #179; character only in post-run check-in and celebrations; Blender work runs on his Mac through Blender MCP.
- Correction: the brain's "Wada #194 = #f8f4e8/#233663/#eb5324/#fdd4bd" is wrong. Real #194 = Jasper Red `#eb5324`, Seashell Pink `#fdd4bd`, Olympic Blue `#5a82b3` (checked with `wada.py combo 194`).

## Goals / Non-Goals

Goals: understand today in under 2 s; adapt in 1 tap; post-run check-in that feels like play; infographics readable without a legend; one coherent visual language a stranger could not mistake for a template.

Non-goals: see proposal.

## D1 — Visual thesis

> **A screen-printed race poster pinned on the fridge, with today's bib on it.**

Real-world references: screen-printed race posters (flat ink fields, 2–3 inks, huge numerals), the race bib (pettorale: one big number, small facts around it), the pen sketches in a coach's notebook.

Consequences:
- Big flat **Deep Lyons Blue fields** that run to the screen edges carry the moment of value (today's workout, the check-in). Everything else sits on paper.
- **Single-stroke line art** in paper colour on blue, or blue on paper. No fills, no gradients, no grain.
- **The bollino**: a 12 px Red Orange dot means "now / here". Today in Piano, `Oggi` on the Corsia di Forma, `Ora` on the Righello gara, the active pattern on Oggi, the selected slider detent. At most **one bollino per screen**. On blue it gets a 2 px paper ring, because Red Orange on blue is only 2.23:1.
- Hierarchy through size and space, not boxes. No card stacks, no box-in-box.

## D2 — Colour tokens (Wada #179, verified)

| Token | Light | Dark | Use |
|---|---|---|---|
| `--paper` | `#fdeee1` | `#0d1e3c` | page ground |
| `--paper-sunk` | `#f1e4da` | `#192742` | sheet / grouped rows |
| `--ink` | `#122b57` | `#fadabc` | text, strokes |
| `--ink-muted` | `#5a6781` | `#a7988f` | secondary text (5.0:1 / 5.9:1) |
| `--field` | `#1c4286` | `#1c4286` | poster fields, primary button fill |
| `--on-field` | `#fdeee1` | `#fdeee1` | text/line art on field (8.51:1) |
| `--dot` | `#dd4027` | `#dd4027` | bollino, non-text only (3.82:1 on paper) |
| `--dot-text` | `#b8331f` | `#f0a897` | small warning text (5.24:1) |
| `--warm` | `#f3a257` | `#f3a257` | Fiato's fur, "facile" share in 80/20, warm highlights |
| `--line` | `#d3cbc8` | `#384053` | hairlines only |

Effort ramp (block heights, 5 steps): mixes of `--field` with `--paper` at 25/40/55/75/100 %. Height also encodes effort, so colour is never the only signal.
Rule: no hue outside #179. Semantic states (caution, error) = `--dot` + icon + text, always.

## D3 — Type, space, shape

- Archivo variable (already in `app/layout.tsx`). Display: weight 800, `wdth 125` (expanded, the poster's numerals). UI: weight 500/700, `wdth 100`. `tabular-nums` on every number.
- 4 sizes: 13 (labels), 16 (body/UI), 24 (section verdicts), 56 (one hero number per screen). Nothing smaller than 13.
- Spacing: 4, 8, 12, 16, 24, 32, 48. Gutter 16.
- 3 radii: 28 (sheets, hero field bottom corners), 16 (controls, blocks), 999 (pills, bollino). Nested: `R_in = max(0, R_out − padding)`.
- Elevation: one soft shadow token for sheets only (`0 -8px 32px rgb(18 43 87 / 14%)`). No hard 0 4px 0 lips.
- Controls `white-space: nowrap`, ≥44 px tall, verified at 390 px.

## D4 — Motion system (5 named motions, nothing else)

| Name | What moves | Why (cause → effect) | Spec |
|---|---|---|---|
| `draw` | line art + block profile outline stroke reveal, left → right | the profile is time: drawing it in time order explains it | 700 ms ease-out, once per session per illustration (sessionStorage flag) |
| `dot-travel` | the bollino slides between days / scale positions | shows where "now" moved after a move/adapt | spring 420/34, shared `layoutId` |
| `sheet-rise` | `Sposta o adatta` sheet grows from its button | continuity: the sheet comes from what you tapped | spring 300/30, `layoutId` on button ↔ sheet |
| `before-after` | blocks morph `Prima → Ora` in the adapt sheet | shows exactly what changed | 250 ms per block, 40 ms stagger |
| `fiato-scrub` | character frame + background tint follow the slider | your input changes the character | frame = f(slider), 0 ms latency, tint interpolated in OKLCH between paper and `--dot` at 18 % |

- Response to touch ≤120 ms; UI transitions 120–250 ms; only `draw` is longer.
- Transform/opacity only (plus canvas frame swaps). No layout animation of width/height.
- `prefers-reduced-motion`: every motion jumps to its end state. Fiato shows a static frame per detent.
- `lib/motion.ts`: replace `DURATIONS` with `SPRINGS` + `TIMINGS` named as above. Delete unused clay motions (`ClayFloat`, `ClayLoader`, `TiltCard`) once nothing imports them.

**Haptics** (`lib/haptics.ts`): `tick()` on slider detent and bollino landing, `confirm()` on save, `warn()` on a blocked move. Android: `navigator.vibrate(8 | [12,40,12])`. iOS Safari ≥17.4: hidden `<input type="checkbox" switch>` toggle trick, progressive enhancement only. Never audio. A setting in `/settings` turns haptics off.

## D5 — Navigation (5 → 3)

| Tab | Route | Absorbs |
|---|---|---|
| Oggi | `/today` | today, check-in, 1 nutrition row |
| Piano | `/week` | week, programs (`/week/programs`) |
| Forma | `/forma` (new) | `/activities`, `/body`, `/body/*` (level-3 drill-downs keep their routes), `/progress`, `/summary`, `/coach`, `/week/goals` |

Redirects in `next.config.ts`: `/activities → /forma#corse`, `/body → /forma`, `/nutrition → /today?foglio=cibo`, `/progress` and `/summary → /forma`. Detail routes (`/session/[id]`, `/workout/[id]`, `/body/stato`…) stay and are reached from Forma rows. `Workspace.tsx` keeps the desktop sidebar with 3 items.

## D6 — Screens

**Oggi, before the run**
1. Blue field (top ~55 % of the 390×844 viewport, full bleed, bottom corners 28): date, sync state; sport line art (`draw`); kind `Soglia` (24) + structure `3×2 km` (56, expanded); figures `52′` and `10,5 km` as two labelled figures (never a middot line); readiness as one quiet line (`Corpo pronto`), or loud on caution (`⚠ Prontezza bassa · Sonno 5 h 10′`, with bollino).
2. **Profilo a Blocchi** inside the field: paper blocks, width = time share, height = effort 1–5, direct labels under (`15′ risc.`, `3× 2 km 4:35–4:45`, `2′`, `10′ def.`). Tap → phases sheet.
3. Primary action under the field: `Sposta o adatta` (field fill, paper text, 999 radius). Secondary text link `Su Garmin ✓`.
4. Rows on paper (no cards): `Cibo · spuntino ~40 g carbo 90′ prima`, `Domani · Riposo`.

**Oggi, after the run**: the field shows **Previsto / Eseguito** (dashed paper outline = plan, solid paper fill = done) + verdict (`Centrata`, `Troppo forte sul facile`) + `Com'è andata?` → **Check-in** sheet.

**Check-in with Fiato** (full-height sheet)
- Background = paper tinted by slider (`fiato-scrub`). Fiato centred, ~45 % of height.
- Title `Com'è andata la corsa?`. Slider with 4 detents, labels always visible: `Facile · Giusta · Dura · Troppo`. The active detent carries the bollino. Maps 1:1 to the existing `CheckInEffort` (`facile|giusta|dura|troppo`), no API change.
- Then `E il corpo?` chips `Bene / Stanco / Dolore` (Dolore opens the existing area chips). Save fires when both answers exist (existing "no Salva button" rule), `confirm()` haptic, Fiato does a small settle, the sheet closes.

**Piano**: week header `11 – 17 mag` with arrows; `28 / 46 km · 3 di 5`; one row per day (no cards), proportional micro block profile per session, ✓/○ status with text; bollino on today; missed session row has `Recupera` (opens the sheet pre-filled). Move = `dot-travel` + row reorder.

**Forma** (one scroll, verdict first):
1. `Stai costruendo bene` (24) + **Corsia di Forma**: 28 d history + 7 d projection, 3 bands (`Sovraccarico` / `Zona produttiva` highlighted / `Scarico`), bollino at today; scrub → level-3 sheet (HRV, sleep, RHR, CTL/ATL/TSB, EF). Data `/body/fitness-fatigue`, `/body/load`.
2. **Aderenza 4×7** (`●` done, `◐` adapted, `○` skipped, `·` rest) + `4/4` + **80/20 bar** with direct % labels. Data `/plan`, `/activities`, `/checkins`.
3. **Righello gara**: ±5 min honest scale, `Ora` pin (bollino) or uncertainty band, `Target` flag, gap `4″/km · 6 sett.`; max 3 levers. Data `/plan/goal-prediction`, `/plan/goal-fit`. No goal → one-line invite.
4. **I tuoi pattern**: cause → effect rows in runner units (`Sonno < 6 h → +13″/km`). Data `/body/correlations` (extended). Tap → paired runs.
5. **Ultime corse** (planned vs done) → `Tutte (42)`.

**Sposta o adatta** sheet: segmented `Sposta giorno | Adatta seduta`. Sposta: 7-day strip with conflict check (`/plan/move-check`), apply → `/garmin/workouts/reschedule`. Adatta: context chip `↺ Recupera salite di ieri` (new 48 h context), presets, text + voice dictation (Web Speech where available, otherwise text only), preview `Prima → Ora` (`before-after`), `Applica al piano` + 8 s undo.

## D7 — Fiato, the 3D character (Blender MCP on the Mac)

- **Brief**: a fuzzy ball about the size of a tennis ball, fur in `--warm` `#f3a257`, two thin legs in small `--field` blue running shoes, large simple eyes, small mouth. No arms, no text, no logo. One light from top-left, soft contact shadow, transparent background.
- **Poses (shape keys + fur params)**: `facile` (half-closed eyes, small smile, fur relaxed), `giusta` (bright eyes, determined), `dura` (squint, sweat drop, fur puffed), `troppo` (flattened, dizzy eyes, tongue out). Fur colour **never** changes; only pose and background tint. The emotion reads from the face, not from red/green.
- **Renders**: Cycles, 512×512, RGBA, 24 fps.
  - `scrub`: 48 frames interpolating facile → troppo (detents at 0, 16, 32, 47).
  - `idle_<pose>`: 16-frame loop each (breathing + 1 blink).
  - `festa_settimana`, `festa_gara`: 36 frames each (jump, fur poof, land).
- **Delivery**: pack each set into one WebP sprite atlas (8 columns) + JSON frame map in `web/public/mascotte/`. Budget: check-in set ≤ 1.2 MB total, each celebration ≤ 500 KB. A `<FiatoCanvas>` component draws frames from the atlas onto `<canvas>`. Lazy-load when the check-in opens; preload after a new activity sync.
- **Reproducibility**: Blender MCP is used for interactive modelling, but the result must be saved as `assets-src/mascotte/fiato.blend` + `assets-src/mascotte/render.py` (bpy, headless: `blender -b fiato.blend -P render.py`) + `pack_atlas.py` (Pillow). Re-rendering must never need the MCP session.
- **Placeholder**: until the renders land, `<FiatoCanvas>` falls back to a 2D line-art Fiato (4 SVG faces), so the frontend wave is not blocked.

## D8 — Line art set

About 10 single-stroke SVGs, 2 px stroke at 390 px width, round caps, `currentColor`, ≤ 6 KB each: `corsa`, `bici`, `forza`, `riposo`, `sync`, `attesa`, `nessun-obiettivo`, `errore-rete`, `benvenuto`, `cibo`. Source: Blender Grease Pencil **Line Art** modifier on simple scenes (same Mac session) → SVG export → `svgo` + a path-merge script to get a few long continuous strokes (needed for `draw`). Fallback if it looks mechanical: Samuele sketches on iPad → `potrace` → same cleanup. Gate: side by side with the references, no visible jitter, recognisable at 96 px.

## D9 — Celebrations (peak-end)

Triggers, from existing data, at most once each (flag in `localStorage` + server-side `progress.py` dedupe): **week completed** (every planned session done or adapted; reuse `WeekState` from `training_plan/progress.py`), **race done** (activity matched on the goal race date). Full-screen paper sheet, Fiato `festa_*`, one sentence with the real figure (`5 di 5 sedute, 46 km`), `confirm()` haptic, tap anywhere to close. Never for points, streak counters or badges.

## Risks / Trade-offs

- **Fur in a PWA**: realtime fur is impossible on phones → pre-rendered atlas. Trade-off: fixed frames, ~1.2 MB; mitigated by lazy load + cache in `public/sw.js`.
- **Blender MCP only on the Mac**: cloud agents cannot render → strict interface: the Mac task delivers atlas + JSON with a fixed contract; the web side codes against the placeholder.
- **iOS haptics**: no Vibration API; the switch trick may break with Safari updates → optional, feature-detected, never required for feedback (visual feedback always exists).
- **Red Orange contrast**: 2.23:1 on blue, 3.82:1 on paper → bollino only as a non-text mark with a ring on blue; small text uses `--dot-text`.
- **"Contro-cliché" risk** (cream + accent): avoided by the saturated blue fields carrying the first screen, the expanded Archivo numerals and the absence of serif/mono labels.
- **Line art from Blender can look technical**: gate in D8 with a hand-drawn fallback.

## Migration Plan

Ship in waves behind a cookie flag `passo_v2=1` (read in `AppShell`) so `development` can run v1 and v2 side by side; flip the default when Wave 3 QA passes; delete v1 views in the cleanup task. Rollback = clear the flag.

## Open Questions

- [OPEN] Fiato's final name (working name *Fiato*).
- [OPEN] Line art source: Blender Line Art vs Samuele's iPad sketches; decided at the D8 gate.
- [OPEN] 2–3 Mobbin / 60fps motion references (brain open item); the 12-10 references cover the visual side, not yet interaction timing.
