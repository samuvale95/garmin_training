# Mappa del sito e flussi — Passo

Analisi delle rotte in `web/src/app/` e della navigazione in `web/src/components/Workspace.tsx`, `web/src/lib/navigation.ts`, `web/src/components/v2/TabBar.tsx`.

## 1. Struttura di navigazione (stato attuale)

- **Telefono (`< 1024px`)**: nessuna barra superiore globale; tab bar fissa in basso (`TabBar.tsx:11-28`, `globals.css:365,1143-1144`) con 3 voci (**Oggi**, **Piano**, **Forma**), visibile solo sulle 6 rotte primarie (`isPrimaryRoute` in `navigation.ts:27-29`: `/today`, `/week`, `/week/programs`, `/week/goals`, `/forma`, `/forma/corse`). Le schermate di dettaglio/flusso usano la freccia Indietro di `ScreenHeader` (`ScreenHeader.tsx:50-71`). **Profilo** si apre dall'avatar in alto a destra in Oggi (`TodayScreen.tsx:48`) e Forma (`FormaView.tsx:59`).
- **Desktop (`>= 1024px`)**: griglia a 2 colonne (`globals.css:373`) con sidebar fissa a sinistra (`--sidebar-w: 248px`, `Workspace.tsx:22-35`): brand in alto, lista verticale Oggi/Piano/Forma (`ui-sidenav`), Profilo ancorato in basso; contenuto centrato fino a `--column-max: 720px` (`globals.css:66,362`).
- **Rotte nude (`isBareRoute`, `navigation.ts:32-42`)**: `/`, `/login`, `/connect-garmin*`, `/connect-strava*`, `/onboarding*`, `/dev/screens/a` escono da `Workspace` (`AppShell.tsx:31-37`).

---

## 2. Elenco completo di rotte e sezioni

### Ingresso e accesso
| Rotta | File | Funzione | Stato |
| --- | --- | --- | --- |
| `/` | `web/src/app/page.tsx:20-42` | Smistamento iniziale: piano → `/today`; nuovo account o onboarding incompleto → `/onboarding`; altrimenti `/today`. | Attiva |
| `/login` | `web/src/app/login/page.tsx:11-45` | Schermata `Welcome` (`Welcome.tsx:20-78`) con Google OAuth, login dev opzionale, recupero copia locale. | Attiva |

### Onboarding (`/onboarding/*`)
| Rotta | File | Funzione | Stato |
| --- | --- | --- | --- |
| `/onboarding` | `web/src/app/onboarding/page.tsx:8-14` | `ChoiceStep` (`ChoiceStep.tsx:11-64`): bozze aperte, 4 ingressi, oppure «Piano guidato». | Attiva |
| `/onboarding/su-di-te` | `web/src/app/onboarding/su-di-te/page.tsx` | `AboutStep` (`AboutStep.tsx:19-65`): Passo 1/5 (anno nascita, altezza, peso, sesso). | Attiva |
| `/onboarding/come-corri` | `web/src/app/onboarding/come-corri/page.tsx` | `RunningStep` (`RunningStep.tsx:41-156`): Passo 2/5 (esperienza, uscite/sett., infortuni, corsa recente). | Attiva |
| `/onboarding/orologio` | `web/src/app/onboarding/orologio/page.tsx:10-37` | `WatchConnect` (`WatchConnect.tsx:29-201`): Passo 3/5 (credenziali Garmin + 2FA o salta). | Attiva |
| `/onboarding/storico` | `web/src/app/onboarding/storico/page.tsx:9-21` | `HistoryRead` (`HistoryRead.tsx:58-103`): lettura 12 settimane corse da Garmin. | Attiva |
| `/onboarding/strava` | `web/src/app/onboarding/strava/page.tsx:9-27` | `StravaConnect` (`StravaConnect.tsx:29-92`): Passo 3/5 (Strava facoltativo). | Attiva |
| `/onboarding/obiettivo` | `web/src/app/onboarding/obiettivo/page.tsx` | `GoalStep` (`GoalStep.tsx:16-81`): Passo 4/5 (gara o stare in forma, saltabile). | Attiva |
| `/onboarding/livello` | `web/src/app/onboarding/livello/page.tsx` | `AvailabilityStep` (`AvailabilityStep.tsx:28-129`): Passo 5/5 (giorni, lungo, minuti feriali, livello, conferma credito AI). | Attiva |
| `/onboarding/generazione` | `web/src/app/onboarding/generazione/page.tsx:9-31` | `PlanGeneration` (`PlanGeneration.tsx:83-282`): creazione obiettivo/vincoli/bozza AI + validazione. | Attiva |
| `/onboarding/pronto` | `web/src/app/onboarding/pronto/page.tsx:8-24` | Redirect a `/week/programs/drafts/[id]?from=onboarding` (o `/onboarding`). | Non usata (solo redirect) |
| `/onboarding/import` | `web/src/app/onboarding/import/page.tsx` | Vecchio passo import; rimanda a `/onboarding/storico`. | Non usata (legacy) |

### Scheda Oggi (`/(tabs)/today/*`)
| Rotta | File | Funzione | Stato |
| --- | --- | --- | --- |
| `/today` | `web/src/app/(tabs)/today/page.tsx` | `TodayView.tsx` → `TodayScreen` (`TodayScreen.tsx:22-145`): pre-corsa, post-corsa, riposo, proposta adattamento, fogli (fasi, sposta/adatta, check-in, cibo, stato Garmin, attività manuale). | Attiva |
| `/today/cibo` | `web/src/app/(tabs)/today/cibo/page.tsx` | Stima pasto da foto o descrizione (`Cibo.tsx`). | Attiva |
| `/today/cibo/diario` | `web/src/app/(tabs)/today/cibo/diario/page.tsx:15-52` | `DiarioScreen` (`Cibo.tsx:225`): pasti di oggi e carboidrati 14 gg. | Attiva |
| `/today/festa` | `web/src/app/(tabs)/today/festa/page.tsx` | Schermata celebrazione «Settimana completa» (`oggi.module.css:131-136`). | Attiva |

### Scheda Piano (`/(tabs)/week/*` e dettagli collegati)
| Rotta | File | Funzione | Stato |
| --- | --- | --- | --- |
| `/week` | `web/src/app/(tabs)/week/page.tsx` | `WeekView.tsx` → `PianoView` (`WeekScreen.tsx:62-397`): calendario settimanale, drag-and-drop giorni, avanzamento km/sedute. | Attiva |
| `/week/[day]` | `web/src/app/(tabs)/week/[day]/page.tsx` | Dettaglio giorno (`DayScreens.tsx`): sedute del giorno, recupero/lascia seduta saltata, attività manuali/Garmin. | Attiva |
| `/week/programs` | `web/src/app/(tabs)/week/programs/page.tsx` | `ProgramsView` (`ProgramScreens.tsx:41-106`): programmi attivi, in pausa, bozze, azioni su programma, link a Obiettivi e Orologio. | Attiva |
| `/week/programs/new` | `web/src/app/(tabs)/week/programs/new/page.tsx:10-28` | Scelta dei 4 ingressi (`AddChoices.tsx:31-40`) + recupero copia locale. | Attiva |
| `/week/programs/new/ai` | `web/src/app/(tabs)/week/programs/new/ai/page.tsx` | Richiesta AI con conferma credito (`AiRequest.tsx`). | Attiva |
| `/week/programs/new/su-misura` | `web/src/app/(tabs)/week/programs/new/su-misura/page.tsx` | Richiesta AI su misura (`CreateScreens.tsx`). | Attiva |
| `/week/programs/new/importa` | `web/src/app/(tabs)/week/programs/new/importa/page.tsx` | Caricamento file YAML (`YamlImport.tsx`). | Attiva |
| `/week/programs/new/mcp` | `web/src/app/(tabs)/week/programs/new/mcp/page.tsx` | Guida e token per assistente AI MCP (`McpConnect.tsx`). | Attiva |
| `/week/new/libera` | `web/src/app/week/new/libera/page.tsx` | Inserimento manuale seduta singola (`ProgramScreens.tsx`). | Attiva |
| `/week/programs/drafts/[id]` | `web/src/app/(tabs)/week/programs/drafts/[id]/page.tsx` | `DraftPreviewView` (`DraftPreview.tsx:102`): anteprima bozza, conflitti, validazione, attivazione (o 409 diff). | Attiva |
| `/week/programs/drafts/[id]/modifica` | `web/src/app/(tabs)/week/programs/drafts/[id]/modifica/page.tsx` | Modifica manuale sedute di una bozza prima dell'attivazione. | Attiva |
| `/week/goals` | `web/src/app/(tabs)/week/goals/page.tsx` | `GoalsScreen` (`goals/GoalsScreen.tsx`): elenco e gestione obiettivi gara/forma. | Attiva |
| `/session/[id]` | `web/src/app/session/[id]/page.tsx` | `SessionDetailBody` (`SessionDetailBody.tsx:24-166`): struttura, note, versione breve, com'è andata, modifica/elimina/sposta. | Attiva |
| `/session/[id]/edit` | `web/src/app/session/[id]/edit/page.tsx` | `WorkoutEditor`: modifica seduta pianificata. | Attiva |
| `/session/[id]/strava` | `web/src/app/session/[id]/strava/page.tsx` | Confronto seduta pianificata vs attività Strava. | Attiva |
| `/workout/[id]` | `web/src/app/workout/[id]/page.tsx` | Dettaglio allenamento solo Garmin («Copia in Passo», sposta, elimina). | Attiva |
| `/workout/[id]/strava` | `web/src/app/workout/[id]/strava/page.tsx` | Confronto allenamento Garmin vs Strava. | Attiva |
| `/attivita/manuale/[day]/[id]` | `web/src/app/attivita/manuale/[day]/[id]/page.tsx` | `ManualActivityDetail`: dettaglio/modifica attività inserita senza orologio. | Attiva |
| `/watch-sync` | `web/src/app/watch-sync/page.tsx` | Stato coda push verso Garmin per sedute pianificate. | Attiva |

### Scheda Forma (`/(tabs)/forma/*`)
| Rotta | File | Funzione | Stato |
| --- | --- | --- | --- |
| `/forma` | `web/src/app/(tabs)/forma/page.tsx` | `FormaView` (`FormaView.tsx:55-191`): curva forma/fatica, aderenza, intensità, gara, coach, pattern, ultime corse + sheet dettagli. | Attiva |
| `/forma/prontezza` | `web/src/app/(tabs)/forma/prontezza/page.tsx` | Dettaglio prontezza/sonno/HRV. | Attiva |
| `/forma/gara` | `web/src/app/(tabs)/forma/gara/page.tsx` | Previsione tempo gara, andamento e leve. | Attiva |
| `/forma/coach` | `web/src/app/(tabs)/forma/coach/page.tsx` | Analisi e indicazioni coach su ultimi mesi. | Attiva |
| `/forma/pattern` | `web/src/app/(tabs)/forma/pattern/page.tsx` | Correlazioni e ricorrenze nei dati (`?m=`). | Attiva |
| `/forma/corse` | `web/src/app/(tabs)/forma/corse/page.tsx` | `CorseView`: elenco corse con filtri, volumi settimanali, aggiungi manuale. | Attiva |
| `/forma/corsa/[id]` | `web/src/app/(tabs)/forma/corsa/[id]/page.tsx` | `CorsaView`: dettaglio corsa registrata (passo, FC, zone, ripetute, scarpe). | Attiva |
| `/forma/corsa/[id]/strava` | `web/src/app/(tabs)/forma/corsa/[id]/strava/page.tsx` | Confronto corsa registrata con Strava. | Attiva |

### Profilo, Impostazioni e Connessioni (`/profile/*`, `/settings/*`, `/connect-*`, `/shoes`)
| Rotta | File | Funzione | Stato |
| --- | --- | --- | --- |
| `/profile` | `web/src/app/profile/page.tsx` | `ProfileView` (`ProfileView.tsx:41-185`): statistiche anno, record personali, menu profilo. | Attiva |
| `/profile/dati` | `web/src/app/profile/dati/page.tsx` | `DatiView`: anagrafica, corsa recente, FC, link peso. | Attiva |
| `/profile/record` | `web/src/app/profile/record/page.tsx` | `RecordView`: tutti i record personali. | Attiva |
| `/profile/zone` | `web/src/app/profile/zone/page.tsx` | `ZoneView`: zone FC e passo + ricalcolo. | Attiva |
| `/profile/crediti` | `web/src/app/profile/crediti/page.tsx` | `CreditiView`: quota piani e ritocchi AI. | Attiva |
| `/profile/collegamenti` | `web/src/app/profile/collegamenti/page.tsx` | `CollegamentiView`: stato e collegamento Garmin/Strava. | Attiva |
| `/profile/orologio` | `web/src/app/profile/orologio/page.tsx` | `OrologioView`: stato ultima lettura Garmin e forza aggiornamento. | Attiva |
| `/profile/privacy` | `web/src/app/profile/privacy/page.tsx` | `PrivacyView`: export JSON/YAML, consenso eventi, reset locale. | Attiva |
| `/shoes` | `web/src/app/shoes/page.tsx` | `ScarpeView`: scarpe Strava (attive/ritirate). | Attiva |
| `/settings` | `web/src/app/settings/page.tsx` | `ImpostazioniView` (`ImpostazioniView.tsx:43-103`): nome, link allenamento/collegamenti/notifiche, tema, unità, movimento, vibrazione, privacy, account, agenti. | Attiva |
| `/settings/disponibilita` | `web/src/app/settings/disponibilita/page.tsx` | Giorni, lungo, limite generale, feriali e weekend separati. | Attiva |
| `/settings/goal` | `web/src/app/settings/goal/page.tsx` | Obiettivo gara/legacy e race sentence. | Attiva |
| `/settings/level` | `web/src/app/settings/level/page.tsx` | Livello atleta e modalità di adattamento. | Attiva |
| `/settings/body` | `web/src/app/settings/body/page.tsx` | `PesoView`: peso per calcolo nutrizione. | Attiva |
| `/settings/mcp` | `web/src/app/settings/mcp/page.tsx` | Gestione token MCP (crea, scope `activate`, revoca). | Attiva |
| `/settings/notifiche` | `web/src/app/settings/notifiche/page.tsx` | Iscrizione Web Push per dispositivo e notifica di prova. | Attiva |
| `/settings/account` | `web/src/app/settings/account/page.tsx` | Logout ed eliminazione account. | Attiva |
| `/settings/agents` | `web/src/app/settings/agents/page.tsx` | Pannello admin agenti automatici e sonde Garmin. | Attiva (solo admin) |
| `/connect-garmin` | `web/src/app/connect-garmin/page.tsx` | Flusso collegamento Garmin + 2FA fuori dal frame. | Attiva |
| `/connect-strava` | `web/src/app/connect-strava/page.tsx` | Avvio OAuth Strava. | Attiva |
| `/connect-strava/callback` | `web/src/app/connect-strava/callback/page.tsx` | Ritorno OAuth Strava → `returnTo`. | Attiva |

### Pagine parziali, legacy irraggiungibili e dev
- **Parziali (raggiungibili solo su stato specifico)**: `/import` (`lib/guards.ts`, redirect ad aggiunta), `/rate-limit` (`WatchConnect.tsx:44` su errore 429 Garmin).
- **Irraggiungibili (nessun link nell'app)**: `/week/new`, `/sync`, `/sync/result`, `/diff`, `/confirm-deletions`, `/workout/[id]/edit`, `/onboarding/import`, `/onboarding/pronto`.
- **Sviluppo (spente in prod)**: `/dev/anim`, `/dev/kit`, `/dev/screens/a`, `/dev/screens/a-app`, `/dev/screens/oggi/[id]`, `/dev/screens/piano/[id]`, `/dev/screens/forma/[id]`, `/dev/screens/profilo/[id]`, `/dev/screens/w4/[id]`.

---

## 3. Diagramma dei flussi principali

```mermaid
flowchart TD
  %% Ingresso e Onboarding
  Login["/login (Welcome)"] -->|Google OAuth| Root["/ (EntryPage)"]
  Root -->|Ha piano attivo| Today["/today (Oggi)"]
  Root -->|Nuovo o incompleto| Onb["/onboarding (ChoiceStep)"]
  Root -->|Saltato in passato| Today

  Onb -->|Più tardi| Today
  Onb -->|Bozza aperta| Draft["/week/programs/drafts/id"]
  Onb -->|4 ingressi| AddChoices
  Onb -->|Piano guidato| S1["/onboarding/su-di-te (1/5)"]
  S1 --> S2["/onboarding/come-corri (2/5)"]
  S2 --> S3["/onboarding/orologio (3/5)"]
  S3 -->|Collega + 2FA| S3h["/onboarding/storico"]
  S3 -->|Salta| S3s["/onboarding/strava (3/5)"]
  S3h --> S3s
  S3s --> S4["/onboarding/obiettivo (4/5)"]
  S4 -->|Avanti / Salta| S5["/onboarding/livello (5/5)"]
  S5 -->|Conferma 1 credito AI| Gen["/onboarding/generazione"]
  Gen --> Draft

  %% Oggi e Dopo corsa
  Today -->|Pre-corsa: Prontezza| Ready["/forma/prontezza"]
  Today -->|Pre-corsa: Fasi / Sposta / Garmin| TodaySheets["Sheet Oggi"]
  Today -->|Post-corsa: Check-in| Checkin["CheckinSheet"]
  Today -->|Post-corsa: Analisi| Corsa["/forma/corsa/id"]
  Checkin -->|Settimana completa| Festa["/today/festa"]
  Today -->|Cibo| Cibo["/today/cibo"] --> Diario["/today/cibo/diario"]
  Today -->|Avatar| Profile["/profile"]

  %% Piano e 4 ingressi
  Today <-->|Tab bar / Sidebar| Week["/week (Piano)"]
  Week -->|Tocca giorno| Day["/week/day"]
  Week -->|Programmi| Programs["/week/programs"]
  Day --> Session["/session/id"]
  Day --> Workout["/workout/id (solo Garmin)"]
  Day --> ManualAct["/attivita/manuale/day/id"]
  Session --> SessionEdit["/session/id/edit"]
  Session --> SessionStrava["/session/id/strava"]

  Programs --> WatchSync["/watch-sync"]
  Programs --> Goals["/week/goals"]
  Programs -->|Aggiungi allenamento| AddChoices["/week/programs/new"]
  AddChoices -->|AI| NewAI[".../new/ai → .../su-misura"] --> Draft
  AddChoices -->|YAML| NewYAML[".../new/importa"] --> Draft
  AddChoices -->|MCP| NewMCP[".../new/mcp"] --> Draft
  AddChoices -->|Manuale| NewManual["/week/new/libera"] --> Week
  Draft -->|Modifica| DraftEdit[".../drafts/id/modifica"]
  Draft -->|Attiva| Week

  %% Forma
  Week <-->|Tab bar / Sidebar| Forma["/forma"]
  Forma -->|Curva| FormaSheet["Sheet dettagli Forma"]
  Forma --> Ready
  Forma --> Gara["/forma/gara"]
  Forma --> Coach["/forma/coach"]
  Forma --> Pattern["/forma/pattern"]
  Forma --> Corse["/forma/corse"] --> Corsa

  %% Profilo, Impostazioni e Connessioni
  Profile --> PData["/profile/dati"] --> Body["/settings/body"]
  Profile --> PRec["/profile/record"]
  Profile --> PZone["/profile/zone"]
  Profile --> PCred["/profile/crediti"]
  Profile --> Shoes["/shoes"]
  Profile --> PConn["/profile/collegamenti"]
  Profile --> PWatch["/profile/orologio"]
  Profile --> PPriv["/profile/privacy"]
  Profile -->|Ingranaggio| Settings["/settings"]
  Settings --> SDisp["/settings/disponibilita"]
  Settings --> SGoal["/settings/goal"]
  Settings --> SLevel["/settings/level"]
  Settings --> SMcp["/settings/mcp"]
  Settings --> SNotif["/settings/notifiche"]
  Settings --> SAcc["/settings/account"]
  Settings -->|Admin| SAgents["/settings/agents"]
  PConn --> ConnG["/connect-garmin"]
  PConn --> ConnS["/connect-strava"] --> ConnSCb["/connect-strava/callback"]
```
