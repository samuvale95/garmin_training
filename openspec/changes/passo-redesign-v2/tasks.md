## How the tasks run

- Branch `feat/passo-v2`. Waves run in order; tasks inside a wave run in parallel, each sub-agent in its own git worktree (`isolation: worktree`), branch `v2/<task-id>`; the orchestrator merges each wave into `feat/passo-v2`.
- All sub-agents run on the strongest model (Samuele: no token saving).
- **Rules for every web task** (paste into each prompt):
  1. Read `design.md` (this folder), `web/AGENTS.md`, and for any Next API `web/node_modules/next/dist/docs/` (Next 16, breaking changes).
  2. Open the mock-up twin of every screen you build: `mockup/screens.js` (markup/copy), `mockup/index.html` (CSS), `reference/carta/<id>.png` + `reference/grafite/<id>.png`.
  3. Use only the Wave-0 primitives and tokens (`web/src/components/v2/`, `globals.css`). Need a new primitive? Add it in your own folder and say so in the report; do not edit shared primitives (owned by W0).
  4. Read `~/.claude/skills/impeccable/reference/craft-floor.md` before UI edits, and `~/.agents/skills/animate/SKILL.md` before any motion.
  5. Done = `npm run lint` + `npm run build` clean; screenshots at 390×844 and 1440×900 in carta, grafite, reduced-motion, saved to `openspec/changes/passo-redesign-v2/shots/<task-id>/`, each next to its reference; a short report listing deviations from the mock-up and why.
  6. Commit in your worktree branch with a clear message; do not push.

## Wave 0 — Foundations (1 agent) → GATE 0

- [ ] **W0 Foundations** · frontend
  - `globals.css`: 3 themes per D1 (carta default), legacy token names mapped so v1 screens still render during the transition; base element styles from the mock-up (`.btn`, `.btn.sec`, `.btn.ghost`, `.fld`, `.chip`, `.seg`, `.card`, `.row`, `.lbl`, `.tag`, sheet, toast, tab bar).
  - Fonts per D2 (`next/font`), Archivo removed.
  - Theme bootstrap (no flash) + `useTheme()` hook (localStorage now; server sync added by W1-P).
  - `lib/motion.ts` tokens per D6, `lib/haptics.ts`.
  - Assets copied: `public/ic`, `public/la`, `public/anim`, `public/fiato`.
  - Primitives in `web/src/components/v2/`: `Icon`, `WorkoutGlyph`, `LineArt`, `Button`, `Field`, `Chip`/`ChipGroup`, `Segmented`, `Card`, `Row`/`RowGroup`, `Tag`, `Sheet` (focus trap, Esc, swipe-down, `--ease-drawer`), `Toast`, `ScreenHeader` (back + title + action), `TabBar` (3 tabs), `Stat` (big number + unit + label), `PhaseBar`, `RunnerAnim`, `Stage` (loader), `Fiato` (static placeholder + slider crossfade), `EmptyState`, `ErrorState`, `OfflineBanner`.
  - Dev page `/dev/kit` (404 in production) showing every primitive in all states × 3 themes.
- [ ] **GATE 0** · Samuele reviews `/dev/kit` screenshots (carta first).

## Wave 1 — Screens + backend (6 agents in parallel, after GATE 0)

File ownership is exclusive; shared files (`globals.css`, `components/v2/*`, `next.config.ts`, `lib/queries.ts`, `lib/types.ts`) — only additive changes, new exports appended at the end, to keep merges clean.

- [ ] **W1-O Oggi** · frontend — ids oggi_pre, oggi_low, fasi, garmin_stato, sposta, adatta, quota_finita, sync, oggi_post, oggi_fatto, checkin, checkin_dolore, festa, cibo, pasto, diario, riposo. Owns `tabs-views/TodayView.tsx`, `/today/*`, sheets for check-in, sposta/adatta, cibo.
- [ ] **W1-P Piano** · frontend — piano, giorno, giorno_saltato, programmi, nuovo, nuovo_finito, importa, singolo, crea_*, generazione_piano, bozza, invio_diff, cancellazioni, invio_progress, invio_ok, rate_limit. Owns `tabs-views/WeekView.tsx`, `/week/*`, `/watch-sync`, `/confirm-deletions`, `/rate-limit`, `/diff`.
- [ ] **W1-F Forma e corse** · frontend — forma, forma_det, prontezza, gara, pattern, corse, corsa, strava_cmp, coach. Owns new `/forma/*`, `/session/[id]`, `/workout/[id]`, `/body/*`, `/progress`, `/summary`, `/coach`, `tabs-views/BodyView.tsx`.
- [ ] **W1-A Primo accesso e stati** · frontend — avvio, benvenuto, su_di_te, come_corri, garmin, garmin_2fa, import, strava, obiettivo, livello, generazione, piano_pronto, vuoto, caricamento, offline, errore, server. Owns `/login`, `/onboarding/*`, `/connect-garmin`, `/connect-strava`, `/import`, `/sync`, `AuthGate`, `ServerWaking`, `error.tsx`.
- [ ] **W1-U Profilo e impostazioni** · frontend — profilo, dati, zone, record, impostazioni, notifiche, privacy, elimina, livello_set, crediti, peso, scarpe, collegamenti, orologio. Owns `/profile/*`, `/settings/*`, `/shoes`. Wires theme setting to `/settings`.
- [ ] **W1-B Backend** · backend — D9 items 1–6 + API client types in `web/src/lib/types.ts`/`queries.ts` (hooks `useAthleteProfile`, `useSettings`, `useRecords`, `useProfileStats`, `useCredits`, `useDeleteAccount`). Frontend agents code against these hook names; until merged they use the hook signatures from this file.

Shell (`Workspace.tsx`, `AppShell.tsx`, `TabBar.tsx`, `lib/navigation.ts`, redirects) is done in W0 (3 tabs, sidebar ≥1024px).

## Wave 2 — Themes and cleanup

- [ ] **W2.1 Grafite e Notte** · frontend — walk every screen in grafite and notte against `reference/grafite`, fix token gaps, filled controls on dark.
- [ ] **W2.2 Cleanup** · frontend — delete v1 views/components no longer imported (clay `Illustration`, `ClayFloat`, `ClayLoader`, `TiltCard`, `LoadingIndicator3D`, `ProgressBits`, `Icons.tsx`, old cards), `public/illustrazioni/*.webp`; legacy token aliases removed. `grep` proves no dangling import.

## Wave 3 — Independent review (read-only agents) → fixes

- [ ] **W3.1 qa-reviewer** — FE/BE contract parity, `uv run pytest`, lint/build, security of D9 endpoints (auth on every route, delete-account guard).
- [ ] **W3.2 impeccable audit** — every route × 390/1440 × carta/grafite/notte/reduced-motion: contrast, spacing, targets, overflow, focus, copy; `impeccable detect`.
- [ ] **W3.3 motion review** (`impeccable-motion-reviewer`) — loaders, sheets, check-in slider, screen transitions against D6.
- [ ] **W3.4 Fixes** — findings back to owning agents; re-run W3.2 on touched screens.
- [ ] **GATE 3** — Samuele uses v2 for real runs; deploy to homeserver only on his request.
