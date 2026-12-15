# Passo · 15 dicembre 2026

## Completato
- `web/src/app/globals.css`, `web/src/components/Workspace.tsx` e `web/src/components/motion/RouteTransition.tsx` per contrasto (etichetta sport ≥ 6,48:1 sui tre temi), menu e transizioni.
- `web/src/components/v2/piano/{WeekScreen.tsx,piano.module.css,DayScreens.tsx,dayDetail.module.css,sessionInfo.ts,sessionInfo.test.ts}`, `web/src/components/SessionDetailBody.tsx` e pagine `web/src/app/(tabs)/week/[day]/page.tsx`, `web/src/app/session/[id]/page.tsx`, `web/src/app/workout/[id]/page.tsx` per calendario, riepilogo e dettaglio seduta (titoli senza valori ripetuti, metriche pertinenti a 3 colonne a 375 px, ripetute compatte `6 × 800 m` con recupero e passi in `/km`, profilo giorno visibile, note/versione breve/Strava espandibili, un solo «Modifica» nel dettaglio piano).
- `web/src/components/v2/{RunnerAnim.tsx,oggi/TodayScreen.tsx,oggi/oggi.module.css}` e `web/src/app/dev/screens/oggi/[id]/OggiFixture.tsx` per riposo, camminata, fixture animazioni e 6 nuove animazioni originali della runner (`web/public/anim/*.png`, `scripts/render_runner.py`). `.gitignore` esclude `.delegations/`.
- Rimosso il doppio accesso a «Modifica» nella pagina Garmin `/workout/[id]`.
- Verifiche integrate in `web`: `npm run build` OK (62/62 pagine statiche), `npx tsc --noEmit` OK, `npx eslint` mirato sui 13 file TS/TSX modificati e nuovi OK, `node --test` (con hook TS/`@/`) su `src/components/v2/piano/sessionInfo.test.ts` → 4/4 passati, `git diff --check` OK. Verifiche animazioni: `python3 scripts/render_runner.py`, audit PNG (24–30 fotogrammi, trasparenza, margini), rendering React su 9 fixture e test player passati.

## In corso e prossimi passi
- Verifica visiva sui tre temi e misura della fluidità su telefono (Chromium headless bloccato da macOS `MachPortRendezvousServer`; dev server `:3101` in timeout).
- Nessun deploy manuale.

## Decisioni
- Conservare i tre temi e le animazioni esistenti della runner.
- Mantenere montato il contenitore di navigazione e distinguere i giorni a livello di gruppo.
- Nel dettaglio piano usare il titolo effettivo senza metriche duplicate, compattare le ripetute nella lista fasi mantenendole espanse nel profilo, rendere espandibili note/variante breve/Strava e lasciare un solo comando «Modifica».
