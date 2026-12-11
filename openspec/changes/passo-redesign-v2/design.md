# Design — Passo v2 (from mock-up round 8)

Approved by Samuele 2026-12-11 ("per il primo prototipo può andare molto bene, iniziamo a implementare").
Decisions page: https://claude.ai/artifact/9KsUKr8TSWVREdQURVCApR (all 16 rows agreed; changes folded in below).
The old Wada/poster design is superseded → `design-v1-wada-superseded.md` (do not follow it).

## D0 — Source of truth

- **The mock-up is the spec.** `mockup/` in this folder is the round-8 clickable prototype (open `mockup/index.html` in a browser; pick a mood top-right; every screen is in the left list).
  - `mockup/index.html` = all CSS (tokens per mood `.s[data-m=carta|grafite|notte]`, components, stage/loader, phases).
  - `mockup/kit.js` = render helpers (icons `ic()`, glyphs `glyph()`, line art `la()`, loader `stage()`, animation `anim()`/`animStep()`, charts).
  - `mockup/screens.js` = every screen's markup, copy and navigation (`S` array: id, flow, title, html).
- **Reference renders**: `reference/carta/<id>.png` (Editoriale chiaro, default) and `reference/grafite/<id>.png` (dark), 380×820 phone. List with flow and title: `reference/screens.txt` (76 screens).
- Every app screen is built from its mock-up twin: same hierarchy, copy (Italian), components, spacing. Real data replaces mock numbers. When mock and real data disagree (a field we do not have), keep the layout and show the honest empty/unknown state — never invent numbers.

## D1 — Themes

- 3 themes from CSS tokens only, `:root[data-theme=carta|grafite|notte]` on `<html>`:
  - **carta = Editoriale chiaro** (default, built and polished first),
  - **grafite = Grafite e crema** (dark warm),
  - **notte = Notte luminosa** (dark, lime/teal).
- Token names: take the mock-up's per-mood variables (`--sbg --sf --sfs --bd --tx --mu --g1 --g2 --g3 --ink --paper --track --track2 --onp --pri --ok --warn --sheet --fill --fillb` + the stage set `--stg --sink --sdot --stx`) and give them readable names in `globals.css` (e.g. `--bg`, `--surface`, `--surface-solid`, `--border`, `--text`, `--text-muted`, `--accent` …). Keep one mapping table as a comment. No raw hex outside the token block.
- Carta specific rules from the mock-up: `.grad` text becomes solid `--g1`; small orange text uses `#c2410c` (AA); cards get the soft double shadow.
- Dark themes: filled inputs/chips/segmented (Strava/NRC style: fill slightly lighter than ground, faint border, orange focus ring) — mock-up lines `.s[data-m=grafite] .fld input…`.
- Settings › Tema: `Automatico` (carta if system light, grafite if dark), `Chiaro`, `Grafite`, `Notte`. Stored server-side (D9) + localStorage for first paint; an inline script in `layout.tsx` sets `data-theme` before paint (no flash).
- Phase colours (piano fasi): Base `#3a3632`, Costruzione `#c98a3a`, Picco `#ff7a3d`, Scarico `#34407e`; on carta Base = `#d9d3cb` with dark text (mock-up line `.s[data-m=carta] .phase>div:nth-child(1)`).

## D2 — Type

- `next/font/google` (self-hosted at build): **Inter** 400/500/600/700 (UI), **Barlow Condensed** 500–800 (titles, big numbers, uppercase headings), **Instrument Serif** italic (only the greeting "Buongiorno," and the loader subtitles), **Caveat** 600 (only loader percentages). Remove Archivo.
- `font-variant-numeric: tabular-nums` on every number. Minimum text 12px (mock-up labels), body 14–16.

## D3 — Icons (swappable set)

- One component `web/src/components/v2/Icon.tsx`: `<Icon name="heart" size={22} />` renders a CSS-mask `<i>` (`mask: url(/ic/<name>.svg)`, `background: currentColor`), `aria-hidden` unless `label` is given.
- Assets: `web/public/ic/` = **Phosphor Regular** (MIT), mapped onto the mock-up names (`web/public/ic/LICENSE-phosphor.txt`). [DEC 2026-12-11] Hand-drawn (C) and duotone (B) sets rejected; the mock-up's hand-drawn look is NOT the reference for icons.
- **Samuele may replace the set later** ("non mi convincono fino in fondo"): no screen may reference an SVG path directly; names are the only API. The name list lives in one typed union `IconName`.
- `WorkoutGlyph` = 46px tile + 30px icon, mapping workout kind → glyph (`GLY` map in `mockup/kit.js`); used at the start of Piano and Corse rows instead of mini charts.
- Google sign-in mark stays a normal SVG.

## D4 — Line art and Fiato

- Line art: `mockup/la/*.svg` → `web/public/la/`, rendered as mask in `currentColor` (`<LineArt name>`). Replaces clay PNGs in `web/public/illustrazioni/` (delete once unreferenced).
- **Fiato: do not modify.** `mockup/fiato/*.png` → `web/public/fiato/`. Component `<Fiato mood="facile|giusta|dura|troppo|festa|neutro|perplesso|dolore" />` shows the static PNG (check-in slider crossfades between the images exactly as the mock-up's `apply()` does). It is a placeholder: the real-time 3D Fiato will replace the component's internals later; props stay.

## D5 — Loader animation

- Sprite strips `mockup/anim/{run,walk,idle}.png` → `web/public/anim/`. Frame data `ANIM={run:{n:20,d:.62,sp:300},walk:{n:24,d:.95,sp:150},idle:{n:30,d:2.6,sp:0}}`, frame aspect 393/521.
- `<RunnerAnim kind="run|walk|idle" width ground />`: CSS mask of the strip, colour = `currentColor`, frame stepped by one rAF loop (paused when off-screen via IntersectionObserver and when the tab is hidden), dashed ground scrolling at `sp` px/s. Shadow copy only in carta. `prefers-reduced-motion`: static frame 4, no ground scroll.
- `<Stage>` = the full-screen loader of the mock-up (`stage()` in kit.js): coloured ground `--stg`, eyebrow + step counter, animated figure, Caveat percentage, real step label, outro with big title. Rig per loader: avvio/import/arrivo → run, generazione/invio → walk, server → idle. Percentages and steps come from real progress (sync job status, generation polling); never fake progress.
- The character is provisional (test model); strips will be re-rendered later with the same file names and frame counts.

## D5b — Animation never covers text

- [DEC 2026-12-11] An animated figure (RunnerAnim, Fiato, line-art reveal) always owns its own layout box: no text, number, link or control may sit on top of or under it, at any viewport (check 360×640, 375×667, 390×844, 1440×900). Use flex/grid slots, never absolute overlap. The mock-up's Oggi-card runner and loader outro overlapped text: do not copy that.

## D6 — Motion (skill `animate`, Emil Kowalski rules)

- Tokens in `web/src/lib/motion.ts` + CSS: `--ease-out: cubic-bezier(0.23,1,0.32,1)`, `--ease-in-out: cubic-bezier(0.77,0,0.175,1)`, `--ease-drawer: cubic-bezier(0.32,0.72,0,1)`.
- transform/opacity (and clip-path) only. Press feedback 100–160ms (`scale(.97)`), UI ≤ 250ms, sheets 300–500ms with `--ease-drawer`, screen push 280ms. No animation on actions done 100+/day (tab switch is instant crossfade ≤150ms). Stagger 30–60ms for lists entering once. `:hover` motion gated by `(hover:hover) and (pointer:fine)`.
- `prefers-reduced-motion`: opacity-only, loaders static frame.
- Haptics `web/src/lib/haptics.ts`: `tick()` detents, `confirm()` save, `warn()` blocked move. Feature-detected, setting in Impostazioni › Vibrazione. Never sounds.
- framer-motion stays (already a dependency) for sheets/drag; CSS for everything else.

## D7 — Navigation and shell

- 3 tabs: **Oggi** `/today`, **Piano** `/week`, **Forma** `/forma` (new). Tab bar exactly as mock-up (icon + label, active = text colour + filled icon tint).
- Profile: avatar top-right on Oggi → `/profile`; gear on profile → `/settings`. Corse = `/forma/corse` (also "Tutte" from Forma).
- Redirects (`next.config.ts`): `/activities → /forma/corse`, `/body → /forma`, `/nutrition → /today/cibo` (or the route chosen for Cibo), `/progress`, `/summary → /forma`, `/coach → /forma/coach`. Detail routes (`/session/[id]`, `/workout/[id]`) stay.
- Desktop ≥1024px: left sidebar (brand, 3 items, profile at bottom) + content column max 720px, same components. No desktop-only screens.
- **No v1/v2 flag**: v2 replaces v1 directly (Samuele is the only user). Old views are deleted in the cleanup task once every route is covered.

## D8 — Screens (ids from `reference/screens.txt`)

| Flow | Mock-up ids | Route(s) |
|---|---|---|
| Primo accesso | avvio, benvenuto, su_di_te, come_corri, garmin, garmin_2fa, import, strava, obiettivo, livello, generazione, piano_pronto | `/login`, `/onboarding/[step]`, `/connect-garmin`, `/connect-strava`, `/import` |
| Prima della corsa | oggi_pre, oggi_low, fasi (sheet), garmin_stato (sheet), sposta, adatta, quota_finita, cibo | `/today` (+ sheets), `/today/cibo` |
| Dopo la corsa | sync, oggi_post, oggi_fatto, corsa, strava_cmp, checkin, checkin_dolore, festa | `/today`, `/session/[id]`, sheets |
| Piano | piano, giorno, giorno_saltato, programmi, nuovo, nuovo_finito, importa, singolo, crea_obiettivo, crea_tempo, crea_pref, crea_riepilogo, generazione_piano, bozza, invio_diff, cancellazioni, invio_progress, invio_ok, rate_limit | `/week`, `/week/[day]`, `/week/programs`, `/week/new/*`, `/watch-sync`, `/confirm-deletions`, `/rate-limit` |
| Forma | forma, forma_det, prontezza, gara, pattern, corse, coach | `/forma`, `/forma/*` |
| Cibo | pasto, diario | `/today/cibo`, `/today/cibo/diario` |
| Profilo | profilo, dati, zone, record, impostazioni, notifiche, privacy, elimina, livello_set, crediti, peso, scarpe, collegamenti, orologio | `/profile`, `/profile/*`, `/settings/*` |
| Stati | vuoto, riposo, caricamento, offline, errore, server | shared components |

Existing routes may be kept/renamed by the owning task; the owner updates redirects.

## D9 — Backend additions (FastAPI, `training_plan/`)

1. **Athlete profile (onboarding)**: birth year, height cm, weight kg, sex (optional: `uomo|donna|non_dico`), experience (`iniziato|1_3_anni|3_piu`), runs per week (1–7), injuries (list of `caviglia_achille|ginocchio|polpaccio|anca_schiena|piede`) + timestamps. `GET/PUT /profile/athlete`. Used by zones (max HR estimate when no Garmin data) and plan generation constraints.
2. **User settings**: units (`km|mi`), theme (`auto|carta|grafite|notte`), language (`it`), haptics on/off, notifications (`reminder`, `checkin`, `weekly_summary`, `plan_changes`, each bool + reminder time). `GET/PATCH /settings`.
3. **Personal records**: best 5 km, 10 km, half, marathon from activities (Garmin best efforts if available, else fastest activity of matching distance ±3%), with date and activity id. `GET /profile/records`.
4. **Year stats** for profile header: km this year, run count, consecutive weeks with ≥1 run. `GET /profile/stats`.
5. **Account deletion**: `DELETE /account` (confirm phrase in body), removes user rows + Garmin/Strava tokens; audited; admin cannot be deleted by mistake.
6. **AI credits**: custom plan 1 per calendar month, AI session edits 3 per ISO week, rule-based features unlimited, admins unlimited. `GET /credits` → `{plan: {used, limit, resets_at}, edits: {…}}`; enforced server-side on `/plan/generate` (custom) and `/plan/session-variant` (AI variant only) with 429 + `{code: "quota_finita", resets_at}`.
- Every new table via the existing db layer and its migration pattern; tests with `uv run pytest`.

## D10 — Craft gate (impeccable + animate)

- impeccable `craft-floor.md` + `audit.md`: contrast AA (body ≥4.5:1, large ≥3:1), touch targets ≥44px, spacing on 4/8, more space above headings than below, `nowrap` controls at 390px, no box-in-box, no side-stripe borders, focus rings visible and themed, tabular numerals, real copy that never overflows at 360/390/1440.
- `impeccable detect` clean on built pages except the known accepted ones (Inter as brand font; marquee/repeating stripes on the loader ground).
- animate "Never ship" table must pass.
- Tracking rules of `web/AGENTS.md`: `useScreenReady`, `dis()`, `role="alert"`, `data-track`.
