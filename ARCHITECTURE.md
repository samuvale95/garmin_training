# Architettura di Passo

La PWA Next.js (`web/`) legge e scrive tramite FastAPI (`training_plan/api/`).
Supabase Auth identifica l'utente. PostgreSQL conserva i dati applicativi. I
lettori del calendario usano `plan_session` e i relativi `user_training_plan`
dell'utente. I programmi attivi alimentano oggi, calendario aggregato e push.
Riepiloghi (compresa la narrazione), progressi, nutrizione e obiettivi escludono
le sedute dei programmi spenti. Riepiloghi e progressi applicano il filtro
anche alle settimane chiuse e continuano a leggere tutte le attività
registrate dallo storico. Una pausa può quindi cambiare serie e badge passati.
YAML originale e `user_plan` restano disponibili per import, migrazione ed export.

## Quattro ingressi

| Ingresso | Percorso e scrittura |
| --- | --- |
| AI guidata | `routes_programs.py` crea una bozza e avvia la generazione in background. `programs.py`, `plan_generator.py` e `credits.py` applicano vincoli e crediti. La proposta si convalida e si attiva separatamente. |
| YAML | `POST /plan/drafts` accetta il documento. `parser.py` e `programs.py` producono l'anteprima. La CLI in `cli.py` usa lo stesso ingresso REST dopo il controllo locale della forma; i limiti li decide il server. |
| MCP | `api/mcp_server.py` espone `/mcp` via Streamable HTTP. Crea bozze da YAML o JSON, con origine `import` e canale `mcp`. Usa gli stessi servizi di convalida e attivazione del REST. |
| Manuale | `POST /plan/sessions` passa da `programs.py` a `plan_store.py`. Salva subito una seduta bloccata. Un programma inattivo esplicito resta inattivo. «Copia in Passo» usa la creazione manuale a partire dal dettaglio Garmin. |

La conferma di una bozza verifica revisione e token di convalida, poi rifà il
controllo e lo confronta con quello letto (`draft_changes.py`): scritture che non
cambiano ciò che è stato mostrato non bloccano, le differenze tornano come elenco
(409, codice `review_changed`). Le regole usano livello e storico dell'utente e
avvisano solo sui giorni che la bozza può ancora cambiare. Programma, sedute,
collegamenti agli obiettivi e ricevuta si aggiornano insieme. Ripetere la stessa
conferma restituisce la ricevuta.
`PUT /plan` e `POST /plan/generate` rispondono con 409. Lo scope MCP `activate`
abilita solo attivazioni senza sostituzione o rimozione. Web e backend sono
verificati con provider finti, non ancora con quelli reali.

## Moduli e tabelle

| Area | Moduli e tabelle |
| --- | --- |
| Calendario | `db.py`, `plan_store.py`, `programs.py` · `user_training_plan`, `plan_session`, `program_draft`, `planning_context_revision`, `planning_constraints`, `training_goal`, `training_goal_request`, `program_goal` |
| Garmin | `garmin_push.py`, `garmin_sync.py`, `api/jobs.py` · `garmin_link`, `garmin_move`, `garmin_credentials` |
| Storico | `backfill.py`, `history.py`, `strava_sync.py` · `activity`, `activity_stream`, `wellness_day`, `backfill_progress`, `strava_credentials`, `strava_oauth_state` |
| Account | `athlete.py`, `account.py`, `api/user_tokenstore.py` · `athlete_data`, `user_settings`, `account_deletion_audit`, `account_write_guard` |
| MCP e push | `mcp_tokens.py`, `notifications.py`, `webpush.py` · `mcp_token`, `push_subscription`, `notification_log` |
| Adattamento e agenti | `plan_adaptation.py`, `agents/runtime.py`, `agents/store.py` · `plan_adaptation`, `agent_runs`, `agent_proposals` |
| Percorso e rinnovo | `planning_basis.py`, `plan_skeleton.py`, `plan_generator.py`, `renewal.py` · `user_training_plan.skeleton`, `plan_renewal` |

## Percorso e rinnovo

Il percorso fino alla gara è aritmetica salvata col programma; le sedute sono una
finestra mobile che `renewal.py` allunga quando restano meno di 10 giorni, solo
in avanti, dall'apertura dell'app e da un giro orario nel processo API (senza
timer di sistema). Lease per programma, scrittura sotto il lock di
pianificazione.

`planning_basis.py` è l'unico punto che decide da cosa parte un piano (storico o
dati dichiarati, ritmi, giorni e tempo, infortuni, freschezza della
sincronizzazione); anteprima, bozza, controllo e rinnovo passano di lì, e il
compositore a regole è uno solo (`plan_generator.compose_rules`). Assenza di
dati non è allenamento saltato. Regole complete in `docs/DB_FIRST_SPEC.md`.

## Migrazione, lock e Garmin

- Il lifespan di `api/app.py` esegue il bootstrap con un advisory lock
  transazionale per schema e passi di migrazione con transazioni proprie. Copia
  una sola volta le sedute leggibili di `user_plan.sessions`. Il backfill crea
  i programmi attivi mancanti per le sedute orfane dello stesso utente.
- Calendario e attivazione condividono un advisory lock transazionale.
  L'attivazione blocca anche la bozza. Le revisioni del contesto invalidano
  anteprime divenute obsolete. La cancellazione account coordina lock Garmin,
  storico e scritture dell'utente. Un registro blocca le scritture tardive.
- Dopo il commit, il dominio avvia il riconciliatore Garmin. Avvio manuale e
  retry da `GET /garmin/push/status` usano lo stesso job. Il retry è limitato
  a cinque minuti per utente e processo. Un advisory lock di sessione per
  utente rimane attivo durante le chiamate remote.
- Il riconciliatore usa le sedute effettive dei programmi attivi da ieri a
  oggi + 28 giorni. Adotta solo un riscontro univoco di data, sport, titolo
  e contenuto. Rimuove solo dopo aver verificato il marcatore Passo registrato.
  Cerca l'esito remoto prima di ripetere una creazione ambigua. In modalità
  `PASSO_GARMIN_READONLY` la riconciliazione si ferma prima di scrivere i link.
  `garmin_link` sopravvive ai riavvii. Job, cancellazione e MFA pendente sono
  in memoria. Le route dirette ricevono gli ID dal client: chiedono conferma
  se il workout non porta un marcatore registrato. La cancellazione toglie le
  voci e lascia il workout in libreria se è pianificato anche altrove.
- Se la voce scelta nel calendario Garmin è quella registrata da Passo per una
  seduta, `linked_calendar.py` cambia prima la seduta nel DB con `programs.py`
  e poi esegue il riconciliatore per quella sola seduta. Le copie dell'utente
  e i workout esterni restano azioni sul solo calendario Garmin.
- Uno spostamento Garmin rimasto a metà (`garmin_move`) rifiuta con 409 lo
  spostamento delle due voci verso altri giorni, finché non si completa o se ne
  elimina una. È rifiutato anche lo spostamento su un giorno che ha già lo
  stesso allenamento.
- I link inviati dalla versione precedente, senza marcatore, vengono
  riconosciuti al primo giro con scritture attive (`legacy_check`). Il dettaglio
  è nel [runbook](docs/RILASCIO_DB_FIRST.md).

## Sicurezza e cron

- L'API verifica i JWT Supabase e filtra per utente. Il bootstrap abilita RLS
  e revoca i privilegi client sugli oggetti gestiti quando il ruolo lo permette.
  Le credenziali Garmin e Strava sono cifrate con `TOKEN_ENCRYPTION_KEY`.
  Strava usa state OAuth monouso. Export con elenco esplicito dei campi.
- I bearer MCP sono personali, revocabili, memorizzati come digest e limitati
  per scope, scadenza e frequenza. Il trasporto verifica Host e Origin.
  L'eliminazione account richiede conferma `ELIMINA`, coordina l'identità
  Supabase nello stesso DB e conserva audit e registro degli ID ritirati.
- I timer in `deploy/homeserver/` invocano `/agents/cron` ogni giorno alle
  03:15 UTC e i moduli `training_plan.backfill` (storico Garmin e Strava) e
  `training_plan.notifications` (Web Push con VAPID) ogni cinque minuti.
  Gli agenti usano un lock per agente. Lo storico usa un lock di sessione
  globale e lease per utente. Il log delle notifiche deduplica gli invii.
  L'attivazione dei timer segue la verifica del rilascio.
