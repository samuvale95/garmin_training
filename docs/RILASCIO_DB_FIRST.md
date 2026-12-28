# Rilascio database-first

La procedura parte da un ripristino isolato. Il target attuale è l'app in locale.
Le istruzioni systemd valgono per un eventuale rilascio su un host predisposto.
I passi marcati **Conferma utente** possono cambiare dati, configurazione o
disponibilità e vanno autorizzati prima di eseguirli.

**Regola d'ordine:** nessun avvio della nuova API sul DB reale, nemmeno con
`scripts/dev-local.sh`, prima del backup verificato del passo 1. L'avvio scrive
nel database anche con Garmin in sola lettura.

> [!WARNING]
> **Al primo avvio sul DB reale l'API scrive nei programmi e chiama il modello
> AI vero.** Dopo 60 secondi il giro di rinnovo aggancia i programmi creati con
> l'AI e, a quelli con meno di 10 giorni coperti, aggiunge o propone sedute
> (vale anche per `scripts/dev-local.sh`). Per tenerlo spento:
>
> 1. `PASSO_PLAN_RENEWAL=off` in `api.env` (in locale in `.env.local`, oppure
>    `PASSO_PLAN_RENEWAL=off bash scripts/dev-local.sh`). Spegne **solo il giro
>    orario**.
> 2. **L'apertura dell'app rinnova comunque.** Per non chiamare il modello,
>    avviare senza `OPENROUTER_API_KEY` e senza `OPENRUTER_API_KEY`: le sedute
>    le scrivono le regole.
> 3. Nessuna variabile impedisce le scritture all'apertura dell'app: finché non
>    si vogliono, tenere il web spento.

## Primo rilascio: fermare il ritorno automatico

> **Prima di fare push su `development`, e prima di qualunque comando di rilascio,
> spegnere l'autodeploy. Non lanciare `deploy.sh` né `install.sh`.**
>
> `deploy.sh` controlla la salute dopo lo switch e, se fallisce, torna da solo
> alla release precedente e riavvia i servizi. Al primo rilascio quella è
> a58dfed, con le credenziali Garmin ancora nel DB: il suo invio riparte e
> riscrive gli allenamenti su Garmin (sezione 7). `passo-autodeploy.timer`
> lancia `deploy.sh` entro un minuto da ogni nuovo commit, anche alla prima
> riaccensione dell'host.

Sull'host, **Conferma utente · ferma il rilascio automatico**:

```bash
sudo systemctl disable --now passo-autodeploy.timer
sudo systemctl stop passo-autodeploy.service
systemctl is-active passo-autodeploy.timer passo-autodeploy.service   # non devono risultare active
```

Se l'host è spento, farlo appena si riaccende e **prima** del push: il timer
parte due minuti dopo il boot. Al posto di `deploy.sh`, completate le sezioni
1-3 e le verifiche sul clone (sezione 4, passi 1 e 2), eseguire a mano quanto
segue. Sono i passi dello script, con la sosta dopo l'API e senza ritorno
automatico. **Conferma utente · cambia il servizio e il DB reale.**

1. Fermare timer e servizi, poi fare il backup finale.

   ```bash
   sudo systemctl disable --now passo-agents-cron.timer passo-history-import.timer passo-notifications.timer
   sudo systemctl stop passo-web.service passo-api.service
   ```

2. Costruire la release senza toccare `current`. Fermarsi al primo errore:
   la vecchia release è ancora quella puntata. Impostare `SHA` sul commit
   approvato.

   ```bash
   bash   # shell separata: un errore non chiude la sessione
   set -euo pipefail
   SHA=<commit approvato>
   REL=/opt/passo/releases/$SHA
   git -C /opt/passo/repo fetch -q origin development
   test ! -e "$REL"
   mkdir -p "$REL"
   git -C /opt/passo/repo archive "$SHA" | tar -x -C "$REL"
   cd "$REL/web"
   npm ci --no-audit --no-fund
   set -a; . /opt/passo/web.env; set +a
   GIT_COMMIT="$SHA" npm run build
   cd "$REL"
   ~/.local/bin/uv venv -q --python 3.13 "$REL/.venv"
   VIRTUAL_ENV="$REL/.venv" ~/.local/bin/uv pip install -q "$REL"
   "$REL/.venv/bin/python" -c "import training_plan.api"
   ```

3. In `/opt/passo/api.env` impostare `PASSO_GARMIN_READONLY=1`. Poi, nella
   stessa shell, puntare la release e avviare prima l'API.

   ```bash
   ln -sfn "$REL" /opt/passo/current.new && mv -T /opt/passo/current.new /opt/passo/current
   sudo systemctl start passo-api.service
   curl --fail http://127.0.0.1:8000/health
   ```

4. Controllare log, fotografia SQL e query sulle aggiunte (sezione 2). Solo
   dopo avviare il web e verificarlo.

   ```bash
   sudo systemctl start passo-web.service
   curl --fail -o /dev/null http://127.0.0.1:3000/login
   echo "$SHA" > /opt/passo/deployed-sha
   ```

**Se qualcosa fallisce dopo lo switch**, fermare i servizi e lasciarli fermi:
`sudo systemctl stop passo-web.service passo-api.service`. Non ripuntare
`current` ad a58dfed e non avviarla finché le credenziali Garmin sono nel DB:
seguire prima i passi della sezione 7. Riattivare l'autodeploy solo dopo il
collaudo (sezione 6).

## 1. Preparare backup e ripristino isolato

- Installare gli strumenti client PostgreSQL (`psql`, `pg_dump`, `pg_restore`)
  di versione non inferiore a quella del server e verificare con
  `command -v psql pg_dump pg_restore`. Sul Mac di sviluppo al 26/12/2026 `psql`
  e `pg_dump` non erano nel `PATH`.
- Identificare versione corrente, schema applicativo e ruolo effettivo dell'API.
  Annotare la release di partenza e conservare in privato le configurazioni e le
  chiavi. Verificare che gli strumenti client PostgreSQL siano compatibili con
  la versione del server. Per il dump usare l'accesso diretto o in modalità
  sessione e una connessione con i permessi di lettura necessari.
- **Conferma utente · scrive un backup con dati personali e credenziali cifrate.**
  Usare un backup completo protetto, con Supabase Auth incluso se nello stesso
  DB. Dalla shell, impostare `PASSO_BACKUP_SOURCE_DSN` come variabile operativa
  per la connessione sorgente e salvare il file in una directory privata.

  ```bash
  umask 077
  pg_dump --format=custom --file=passo-pre-db-first.dump "${PASSO_BACKUP_SOURCE_DSN:?}"
  pg_restore --list passo-pre-db-first.dump
  ```

  Su un'istanza gestita, se il ruolo non può esportare tutti gli oggetti
  necessari, usare il backup del provider e verificarne la ripristinabilità.
  `pg_dump` salva un singolo database. Verificare anche la disponibilità dei
  ruoli e la compatibilità di proprietà, grant, integrazioni e configurazione
  del provider.
- **Conferma utente · scrive nel database isolato.** Preparare un database
  vuoto su un'istanza di prova con ruoli, estensioni e oggetti Auth compatibili.
  Verificare a quale host e database punta la variabile operativa
  `PASSO_RESTORE_DSN` prima del ripristino. Per ripristinare il dump, usare questo comando.

  ```bash
  pg_restore --exit-on-error --single-transaction --dbname="${PASSO_RESTORE_DSN:?}" passo-pre-db-first.dump
  ```

  Riprodurre proprietà e grant del ruolo API. Per il primo collaudo tenere
  l'istanza fuori dal traffico utente, i timer fermi e i servizi esterni
  disabilitati. Lasciare assenti chiavi Garmin/Strava, AI e VAPID sul clone e
  bloccare il traffico verso i provider. Usare account di collaudo dedicati
  nella fase con i servizi esterni.

## 2. Salvare la fotografia SQL prima e dopo

Eseguire lo stesso blocco con `psql -X -v ON_ERROR_STOP=1` prima del boot,
dopo il primo e dopo il secondo. Collegarsi come il ruolo API, con lo stesso
`search_path`. Le query usano lo schema corrente, indicato nella prima riga.
Conservare gli output in privato. Le query condizionali gestiscono tabelle e
colonne ancora assenti nel DB di partenza.

```sql
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT current_database(), current_schema(), current_user;

SELECT format('SELECT %L AS tabella, count(*) AS righe FROM %I.%I;',
              c.relname, n.nspname, c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p')
  AND c.relname IN ('user_plan', 'user_training_plan', 'plan_session', 'program_draft',
                    'training_goal', 'activity', 'activity_stream', 'wellness_day',
                    'garmin_link', 'garmin_move', 'garmin_credentials', 'strava_credentials',
                    'mcp_token', 'push_subscription', 'notification_log')
ORDER BY c.relname
\gexec

SELECT $q$SELECT count(*) AS elementi_legacy
FROM user_plan
CROSS JOIN LATERAL jsonb_array_elements(
  CASE WHEN jsonb_typeof(sessions) = 'array' THEN sessions ELSE '[]'::jsonb END
) AS legacy;$q$
WHERE to_regclass('user_plan') IS NOT NULL
\gexec

SELECT $q$SELECT count(*) AS sedute_orfane
FROM plan_session s
WHERE NOT EXISTS (
  SELECT 1 FROM user_training_plan p WHERE p.user_id = s.user_id AND p.id = s.plan_id
);$q$
WHERE to_regclass('user_training_plan') IS NOT NULL
AND EXISTS (
  SELECT 1 FROM information_schema.columns
  WHERE table_schema = current_schema() AND table_name = 'plan_session' AND column_name = 'plan_id'
)
\gexec

SELECT $q$SELECT count(*) AS link_garmin_da_verificare
FROM garmin_link WHERE workout_id >= 9000000000;
SELECT session_id, workout_id, scheduled_id, garmin_date, status
FROM garmin_link WHERE workout_id >= 9000000000 ORDER BY workout_id, session_id;$q$
WHERE to_regclass('garmin_link') IS NOT NULL
\gexec

-- Link scritti dalla versione precedente (vedi sotto). Solo lettura, vale prima e dopo il boot.
SELECT $q$SELECT CASE
    WHEN workout_id IS NULL THEN 'senza workout'
    WHEN workout_id >= 9000000000 THEN 'ID di test'
    WHEN pushed_hash IS NULL THEN 'senza hash'
    WHEN pushed_hash ~ '^\d{4}-\d{2}-\d{2}\|.*\|[0-9a-f]{16}$' THEN 'da riconoscere'
    ELSE 'formato nuovo'
  END AS tipo_link, status, coalesce(garmin_date >= current_date - 1, false) AS da_ieri_in_poi,
  count(*) AS righe
FROM garmin_link GROUP BY 1, 2, 3 ORDER BY 1, 2, 3;$q$
WHERE to_regclass('garmin_link') IS NOT NULL
\gexec

SELECT c.relname AS tabella, pg_get_userbyid(c.relowner) AS proprietario
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity
ORDER BY c.relname;

-- Privilegi effettivi, inclusi quelli ereditati o da PUBLIC.
WITH oggetti AS (
  SELECT c.oid, c.relname, c.relkind
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
)
SELECT r.rolname, o.relname, p.privilegio
FROM pg_roles r CROSS JOIN oggetti o
CROSS JOIN LATERAL unnest(
  CASE WHEN o.relkind = 'S' THEN ARRAY['USAGE', 'SELECT', 'UPDATE']
       ELSE ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] END
) AS p(privilegio)
WHERE r.rolname IN ('anon', 'authenticated')
AND CASE WHEN o.relkind = 'S' THEN has_sequence_privilege(r.oid, o.oid, p.privilegio)
         WHEN p.privilegio IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
           THEN has_any_column_privilege(r.oid, o.oid, p.privilegio)
         ELSE has_table_privilege(r.oid, o.oid, p.privilegio) END
ORDER BY r.rolname, o.relname, p.privilegio;

SELECT n.nspname, r.rolname, has_schema_privilege(r.oid, n.oid, 'USAGE') AS uso,
       has_schema_privilege(r.oid, n.oid, 'CREATE') AS creazione
FROM pg_namespace n CROSS JOIN pg_roles r
WHERE n.nspname = current_schema() AND r.rolname IN ('anon', 'authenticated')
ORDER BY r.rolname;

SELECT $q$SELECT has_schema_privilege(current_user, 'auth', 'USAGE') AS uso_auth,
                 has_table_privilege(current_user, 'auth.users', 'DELETE') AS elimina_identita,
                 has_column_privilege(current_user, 'auth.users', 'id', 'SELECT') AS legge_id,
                 row_security_active('auth.users') AS rls_effettiva_auth;$q$
WHERE to_regclass('auth.users') IS NOT NULL
\gexec
COMMIT;
```

### Sedute con fasi illeggibili

Prima del rilascio contare le sedute le cui fasi la nuova versione non sa
leggere. Il conteggio è in sola lettura e vale anche sullo schema di a58dfed.
La regola è quella di `training_plan/stored_session.py`.

<!-- sedute-illeggibili -->
```sql
WITH liste AS (
  SELECT user_id, id, steps AS lista FROM plan_session
  UNION ALL
  SELECT user_id, id, short_variant->'steps' FROM plan_session
  WHERE jsonb_typeof(short_variant) = 'object'
),
esterne AS (
  SELECT user_id, id, fase, false AS interna
  FROM liste CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(lista) = 'array' THEN lista ELSE '[]'::jsonb END) AS e(fase)
),
tutte AS (
  SELECT * FROM esterne
  UNION ALL
  SELECT user_id, id, f.fase, true
  FROM esterne CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(esterne.fase->'steps') = 'array' AND esterne.fase ? 'reps'
         THEN esterne.fase->'steps' ELSE '[]'::jsonb END) AS f(fase)
),
illeggibili AS (
  SELECT user_id, id FROM liste WHERE jsonb_typeof(lista) NOT IN ('array', 'null')
  UNION
  SELECT user_id, id FROM plan_session
  WHERE jsonb_typeof(short_variant) <> 'null' AND (
    jsonb_typeof(short_variant) <> 'object'
    OR jsonb_typeof(short_variant->'title') IS DISTINCT FROM 'string'
    OR coalesce(jsonb_typeof(short_variant->'description'), 'null') NOT IN ('string', 'null'))
  UNION
  SELECT user_id, id FROM tutte
  WHERE CASE
    WHEN jsonb_typeof(fase) <> 'object' THEN true
    WHEN fase ? 'reps' THEN
      interna
      OR jsonb_typeof(fase->'reps') <> 'number' OR (fase->>'reps') !~ '^[1-9][0-9]{0,2}$'
      OR coalesce(jsonb_typeof(fase->'steps'), 'null') NOT IN ('array', 'null')
    ELSE
      coalesce(fase->>'type', '') NOT IN ('warmup', 'interval', 'recovery', 'rest', 'cooldown')
      OR coalesce(fase->>'duration_type', '') NOT IN ('time', 'distance', 'reps')
      OR CASE WHEN jsonb_typeof(fase->'duration_value') = 'number'
              THEN (fase->>'duration_value')::numeric NOT BETWEEN 0 AND 1000000000
              ELSE true END
      -- passo e target: assenti, oppure esattamente due numeri
      OR EXISTS (
        SELECT 1 FROM (VALUES ('target_pace', 'slower_sec_per_km', 'faster_sec_per_km'),
                              ('target_power', 'low', 'high'), ('target_hr', 'low', 'high'),
                              ('target_cadence', 'low', 'high')) AS t(campo, a, b)
        WHERE CASE coalesce(jsonb_typeof(fase->t.campo), 'null')
          WHEN 'null' THEN false
          WHEN 'object' THEN
            (fase->t.campo) - t.a - t.b <> '{}'::jsonb
            OR EXISTS (
              SELECT 1 FROM (VALUES (fase->t.campo->t.a), (fase->t.campo->t.b)) AS n(v)
              WHERE CASE WHEN jsonb_typeof(v) = 'number' THEN
                      abs((v #>> '{}')::numeric) > 1000000000
                      OR (t.campo = 'target_pace'
                          AND ((v #>> '{}')::numeric <= 0
                               OR (v #>> '{}')::numeric <> trunc((v #>> '{}')::numeric)))
                    ELSE true END)
          ELSE true END)
      OR EXISTS (
        SELECT 1 FROM (VALUES ('note'), ('exercise'), ('stroke'), ('equipment')) AS k(campo)
        WHERE coalesce(jsonb_typeof(fase->k.campo), 'null') NOT IN ('string', 'null'))
    END
)
SELECT count(*) AS sedute_illeggibili FROM illeggibili;
```

Un numero diverso da zero non blocca il rilascio: quelle sedute restano visibili
con titolo, data e sport, senza fasi e con un avviso, non vengono inviate a
Garmin (ciò che Garmin ha già resta) e l'IA non le sostituisce. Le righe non
vengono riscritte; l'esportazione dell'account conserva gli originali. L'utente
può aggiungere di nuovo le fasi oppure eliminarle.

Dopo il primo boot verificare zero orfane e riconciliare il numero di sedute
con l'archivio e le righe già presenti. Un elemento legacy già rappresentato
può essere saltato. Un elemento illeggibile resta in `user_plan` e genera
un avviso di migrazione. Al secondo boot controllare che il numero di sedute,
programmi, bozze e link resti stabile senza traffico. Rivedere eventuali
tabelle applicative senza RLS o con privilegi client e consultare anche gli
advisor Supabase. Il solo `/health` non certifica le protezioni.

Gli ID Garmin da 9000000000 in su vanno confrontati con origine, log e
calendario remoto. Il client di test genera ID in quella fascia. Tenere il
push in sola lettura finché le righe sospette sono spiegate.
**Conferma utente · modifica dati** per sanare link o privilegi.

### Link Garmin della versione precedente

La versione precedente inviava i workout senza marcatore. Il conteggio
`tipo_link` sopra dice cosa aspettarsi al primo giro con le scritture attive.

- `da riconoscere`: Passo li ha creati e inviati. Se titolo, descrizione e
  passi su Garmin sono ancora quelli inviati, aggiunge il marcatore alla
  descrizione e salva il token. Per ogni link sono due letture e una modifica
  del workout, una volta sola. Le sedute invariate in Passo restano dove sono
  sul calendario. Quelle spostate, modificate o cancellate vengono allineate
  nello stesso giro. I link passati restano intatti finché una seduta non torna
  nella finestra o una route diretta li usa.
- `senza hash`: invio interrotto o workout adottato. Non c'è prova di chi lo
  abbia creato, quindi Passo non lo tocca.
- `da riconoscere` ma modificati su Garmin: come sopra.
- `senza workout` in `failed`: la versione precedente può aver lasciato su
  Garmin un workout senza collegamento. Controllare il calendario a mano. Se è
  identico alla seduta viene adottato, se è diverso la seduta resta in errore.
- `ID di test`: non vengono riconosciuti; restano valide le note sopra.

Per i link che Passo non tocca, la seduta risulta `failed` con il messaggio
«Passo non può confermare di aver creato questo allenamento su Garmin…».
`workout_id` e hash restano salvati e non viene creato un doppione. Per uscirne,
l'utente rimuove la voce dal calendario Garmin (da Passo, con la conferma
prevista per gli esterni, o da Garmin Connect): al giro successivo Passo invia
la sua versione, oppure chiude il link se la seduta è stata cancellata. Una
voce spostata su Garmin in un mese fuori dall'intervallo letto conta come
rimossa. Ripristinare a mano il contenuto originale non basta: il giudizio non
viene ripetuto.

Limiti della prova: il vecchio hash non comprende note dei passi, esercizio,
stile, attrezzo, vasca e obiettivi secondari. Una modifica solo a questi campi
non viene rilevata: resta su Garmin finché la seduta non cambia in Passo, poi
viene sostituita. Per lo stesso motivo una nota di passo cambiata in Passo
prima del rilascio, e mai inviata, resta da inviare alla modifica successiva.
La cancellazione diretta toglie le voci scelte e le altre registrate da Passo
per lo stesso workout. Il workout esce dalla libreria solo se nessun'altra voce
lo pianifica; se quella lettura fallisce, resta. Vengono letti i mesi delle
voci scelte e quelli da ieri a 28 giorni: una copia pianificata in un altro
mese non viene vista e sparisce con il workout.
Se la voce scelta è quella di una seduta Passo, spostamento ed eliminazione
cambiano prima la seduta nel DB. Se Garmin non conferma, Passo mostra «Garmin
da aggiornare» e completa al push successivo.

Con `PASSO_GARMIN_READONLY=1` non avviene alcun riconoscimento e nessuna riga
cambia; lo stato mostra questi link come `pending`. Il riconoscimento è provato
solo con un Garmin finto. Al primo giro reale usare il solo account di prova e
controllare con queste query (colonna presente dopo il boot). Se tutti i link
risultano `external`, fermare il push: la risposta di Garmin differisce da ciò
che la prova si aspetta.

```sql
SELECT legacy_check, status, count(*) FROM garmin_link
WHERE workout_id IS NOT NULL GROUP BY 1, 2 ORDER BY 1, 2;
SELECT session_id, workout_id, garmin_date, status FROM garmin_link
WHERE legacy_check = 'external' ORDER BY garmin_date;
```

### Aggiunte allo schema rispetto ad a58dfed

Sono tutte additive: nessuna tabella o colonna viene rimossa. Il confronto è
stato fatto il 26/12/2026 su PostgreSQL di prova (da 38 a 45 tabelle); il
27/12/2026 si è aggiunta `plan_renewal` (46).

| Tabella | Colonne aggiunte |
| --- | --- |
| `garmin_credentials` | `needs_reconnect` |
| `garmin_link` | `existing_ids`, `legacy_check`, `managed_token`, `move_date`, `move_scheduled_id`, `move_unsent`, `pending_hash`, `pending_schedule_started`, `removal_started`, `replacement` |
| `plan_session` | `manual_request_fingerprint` |
| `program_draft` | `request_fingerprint`, `request_id` |
| `strava_credentials` | `last_sync_at`, `needs_reconnect` |
| `athlete_data` | `recent_date`, `recent_distance_km`, `recent_seconds`, `weekly_minutes` |

Tabelle nuove: `account_write_guard`, `garmin_move`, `mcp_token`,
`notification_log`, `plan_renewal`, `push_subscription`, `strava_oauth_state`,
`training_goal_request`. È nuovo anche il trigger `passo_guard_account_write`.
Dopo il primo boot questa query deve restituire 8 tabelle, 20 colonne e almeno
un trigger.

```sql
SELECT
  (SELECT count(*) FROM information_schema.tables
   WHERE table_schema = current_schema() AND table_name IN (
     'account_write_guard', 'garmin_move', 'mcp_token', 'notification_log',
     'plan_renewal', 'push_subscription', 'strava_oauth_state', 'training_goal_request')) AS tabelle,
  (SELECT count(*) FROM information_schema.columns
   WHERE table_schema = current_schema() AND (table_name, column_name) IN (
     ('garmin_credentials', 'needs_reconnect'), ('garmin_link', 'existing_ids'),
     ('garmin_link', 'legacy_check'), ('garmin_link', 'managed_token'),
     ('garmin_link', 'move_date'), ('garmin_link', 'move_scheduled_id'),
     ('garmin_link', 'move_unsent'), ('garmin_link', 'pending_hash'),
     ('garmin_link', 'pending_schedule_started'), ('garmin_link', 'removal_started'),
     ('garmin_link', 'replacement'), ('plan_session', 'manual_request_fingerprint'),
     ('program_draft', 'request_fingerprint'), ('program_draft', 'request_id'),
     ('strava_credentials', 'last_sync_at'), ('strava_credentials', 'needs_reconnect'),
     ('athlete_data', 'weekly_minutes'), ('athlete_data', 'recent_distance_km'),
     ('athlete_data', 'recent_seconds'), ('athlete_data', 'recent_date'))) AS colonne,
  (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
   JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = current_schema() AND t.tgname = 'passo_guard_account_write') AS trigger_guardia;
```

### Rinnovo automatico dei programmi

Un minuto dopo l'avvio, e poi ogni ora, l'API allunga i programmi creati con
l'AI a cui restano meno di 10 giorni: aggiunge sedute (o le propone), può
chiamare il modello AI e non usa crediti. Per le prove di avvio e il collaudo
tenere `PASSO_PLAN_RENEWAL=off` in `api.env`; toglierlo alla fine, insieme ai
timer. Anche l'apertura dell'app rinnova, con o senza questa variabile. Vale
pure per `scripts/dev-local.sh` sul DB reale.

## 3. Verificare configurazione e ruolo API

La tabella elenca le variabili nuove rispetto ad a58dfed, più
`PASSO_GARMIN_READONLY`. `deploy/homeserver/api.env.example` le elenca; quelle
della CLI di import si impostano sul client, non sull'API. In locale
`scripts/dev-local.sh` richiede `.env.local` e `web/.env.local`.

| Area | Nomi |
| --- | --- |
| MCP e indirizzo pubblico API | `PASSO_API_PUBLIC_URL`, `PASSO_MCP_ALLOWED_HOSTS`, `PASSO_MCP_RATE_PER_MINUTE` |
| CLI di import | `PASSO_API_URL`, `PASSO_ACCESS_TOKEN` |
| Web Push | `PASSO_VAPID_PUBLIC_KEY`, `PASSO_VAPID_PRIVATE_KEY`, `PASSO_VAPID_SUBJECT` |
| Riconciliazione e storico | `PASSO_GARMIN_LOCK_DATABASE_URL`, `PASSO_HISTORY_LOCK_DATABASE_URL`, `PASSO_GARMIN_READONLY` |

L'indirizzo MCP deve corrispondere alla URL raggiungibile dai client, porta
inclusa. `PASSO_MCP_ALLOWED_HOSTS` e il limite di frequenza sono opzionali.
Controllare anche `PASSO_WEB_ORIGIN`, `SUPABASE_URL`, `STRAVA_CLIENT_ID`,
`STRAVA_CLIENT_SECRET`, `STRAVA_REDIRECT_URI`, `AGENTS_CRON_SECRET` e
`PASSO_TZ`. Il web riceve in build `NEXT_PUBLIC_API_BASE_URL`,
`NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_ANON_KEY`.

**Conferma utente · cambia configurazione.** Mantenere invariata
`TOKEN_ENCRYPTION_KEY` sul target con credenziali salvate. Una chiave diversa
non decifra i blob esistenti. Per una prima configurazione Web Push,
`.venv/bin/python -m training_plan.notifications --generate-keys` genera la
coppia VAPID. Custodire la chiave privata e mantenere stabile la coppia per
i dispositivi già iscritti.

Il ruolo API deve poter creare oggetti nello schema, alterare quelli gestiti
e installare funzioni e trigger. Deve poter leggere e scrivere dati e usare
le sequenze. Perché la protezione del bootstrap si applichi, il ruolo deve
risultare proprietario effettivo degli oggetti gestiti con accesso attraverso
RLS; controllare i log per i passi saltati su tabelle o viste. Per i lock
Garmin, storico e agenti serve una connessione con affinità di sessione allo
stesso database. Gli override sono disponibili per Garmin e storico. Per
un pooler Supabase su porta 6543 il codice dei lock prova la porta di
sessione 5432. Verificare che sia raggiungibile dal processo.

Per eliminare un account Supabase, `auth.users` deve essere nello stesso DB.
Il ruolo deve avere `USAGE` su `auth`, `DELETE` su `auth.users`, accesso
in lettura a `id` e RLS non effettiva per quell'operazione. Servono anche
i permessi di cancellazione sulle tabelle utente e di scrittura su audit e
registro. L'identità e i dati Passo vengono rimossi nella stessa transazione.
Il flusso richiede `ELIMINA` e protegge l'ultimo amministratore. Conserva
l’audit, il registro di cancellazione e il conteggio dei crediti AI.
Gli allenamenti già inviati a Garmin restano sul servizio.
**Conferma utente · modifica permessi o cancella dati.** Concordare le
modifiche ai grant con chi gestisce Supabase. Provare la cancellazione solo
su un account dedicato e verificare che una nuova iscrizione usi un nuovo ID.

## 4. Provare due avvii e rilasciare API, poi web

1. **Conferma utente · DDL, backfill, pulizia dei vecchi eventi sul clone.**
   Impostare `DATABASE_URL` sul ripristino usando il ruolo API. Esportare
   `PYTHON_DOTENV_DISABLED=1`, `PASSO_GARMIN_READONLY=1`,
   `AGENTS_DISABLED=1`, `PASSO_KEEPALIVE_HOURS=off` e `PASSO_PLAN_RENEWAL=off`,
   senza `OPENROUTER_API_KEY` né `OPENRUTER_API_KEY`. Avviare dalla radice.

   ```bash
   .venv/bin/python -m uvicorn training_plan.api:app --host 127.0.0.1 --port 8000
   ```

   Da un secondo terminale usare `curl --fail http://127.0.0.1:8000/health`.
   Raccogliere log e snapshot SQL, fermare con Ctrl+C e ripetere l'avvio
   sullo stesso ripristino. Se il secondo boot fallisce o muta i dati
   attesi, fermare il rilascio. Il bootstrap ha più transazioni.
2. Verificare sul clone la suite backend con i suoi database di test dedicati
   e la build web candidata. Controllare compatibilità API/web, accesso di
   due utenti distinti e integrità del piano importato. Registrare la
   release precedente e il backup verificato. I test su database dedicati
   sono descritti nel [README](../README.md).
3. **Conferma utente · finestra di manutenzione e backup finale.** Fermare
   gli ingressi che scrivono (web e client MCP, timer, job in corso), attendere
   o cancellare cooperativamente i job Garmin, quindi acquisire un backup
   recente. Mantenere Garmin in sola lettura. Eseguire la fotografia SQL del
   passo 2 sul DB reale, avviare l'API candidata, ripetere la fotografia e la
   query sulle aggiunte, verificare log e `/health`, poi rendere disponibile
   il web della stessa release. In locale, eseguire il primo boot API con il
   comando sopra, le stesse variabili di protezione e la configurazione
   approvata. Dopo il controllo, fermarlo e
   avviare entrambi con `bash scripts/dev-local.sh`.
4. Su systemd seguire [Primo rilascio: fermare il ritorno
   automatico](#primo-rilascio-fermare-il-ritorno-automatico). Predisporre la
   release completa (venv e build Next.js) e il link `/opt/passo/current`
   nella finestra di manutenzione. Con `passo-web.service` fermo, avviare
   o riavviare `passo-api.service`, controllare migrazioni e salute, quindi
   avviare `passo-web.service` e verificare `/login` via web. Lo script
   `deploy/homeserver/deploy.sh` fa uno switch unico e richiede il riavvio
   di entrambi i servizi. Per il primo cutover va orchestrata la sequenza
   con verifica intermedia. Anche `install.sh` avvia alcuni timer, perciò
   l'installazione delle sole unità è un passo distinto.

## 5. Collaudo con account e dispositivi reali

- **Conferma utente · scritture di collaudo.** Con Google via Supabase, controllare redirect all'origine web pubblicata, nuovo utente, utente
  esistente, uscita e rientro. Provare onboarding, quattro ingressi,
  salvataggio manuale, revisione obsoleta, conferma di un `replace` solo
  nell'app e calendario dopo reload. Provare una bozza MCP, revoca del token
  e separazione per utente. Verificare export e persistenza delle impostazioni.
- **Conferma utente · sessioni provider e possibili aggiornamenti locali.**
  Con un account Garmin di prova reale verificare login, MFA se attiva,
  calendario e dispositivo, storico, riconnessione su token revocato e
  assenza di scritture remote in sola lettura. Per Strava verificare callback
  OAuth autorizzata, state monouso, import attività, ultimo aggiornamento e
  riconnessione. Evitare prove di revoca su collegamenti ordinari.
- **Conferma utente · scritture reali su Garmin.** Dopo i controlli SQL,
  abilitare il push su un'istanza con il solo account di prova. Verificare
  invio e comparsa di una seduta di prova sull'orologio, aggiornamento,
  adozione univoca, retry senza doppioni, rimozione con marcatore e
  conservazione dei workout privi di marcatore. Dal dettaglio Garmin provare
  la cancellazione: senza il marcatore registrato chiede conferma con titolo e
  data; un workout pianificato anche in un altro giorno perde solo la voce
  scelta e resta in libreria. Su una seduta di Passo spostare ed eliminare dal
  calendario Garmin: la seduta cambia nel Piano, Garmin mostra una sola data e
  un nuovo invio non riporta nulla. Lo script locale forza la sola lettura. Per
  questo test avviare direttamente l'API con la configurazione autorizzata.
- **Conferma utente · iscrizione e invio di prova.** Su telefono aprire la
  PWA su un'origine HTTPS raggiungibile, installarla dove richiesto dal
  browser e provare i tre temi, caricamento, animazioni, permesso Web Push,
  invio di prova, apertura dalla notifica e disiscrizione. Provare cambio
  account sullo stesso dispositivo e verificare la consegna al nuovo account.

## 6. Attivare i timer dopo il collaudo

**Conferma utente · attività periodiche con scritture e invii.** Su systemd,
copiare le coppie `.service` e `.timer` di `passo-agents-cron`,
`passo-history-import` e `passo-notifications` da `deploy/homeserver/`
a `/etc/systemd/system/`. Dopo aver verificato ambiente e log API, attivare i timer.

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now passo-agents-cron.timer passo-history-import.timer passo-notifications.timer
systemctl list-timers 'passo-*.timer'
journalctl -u passo-agents-cron.service -u passo-history-import.service -u passo-notifications.service
```

Il cron agenti è giornaliero e può recuperare un'esecuzione persa. Storico
e notifiche girano ogni cinque minuti. Controllare il primo giro e la
deduplicazione delle notifiche. Riabilitare l'autodeploy solo dopo un via
libera esplicito, se previsto dall'host.

## 7. Rollback

**Conferma utente · sospende servizi, modifica dati e può riportare indietro dati.**

### Cosa è stato provato

Il 26/12/2026, su PostgreSQL di prova con Garmin finto: schema e dati creati dal
codice di a58dfed, aggiornamento e uso con il codice attuale, ritorno ad
a58dfed sullo stesso DB, poi di nuovo il codice attuale. Provate solo le API:
non il web di a58dfed, `deploy.sh`, provider reali, Strava, cancellazione
account o programmi in pausa.

- Con il codice vecchio funzionano avvio sullo schema nuovo, lettura di piani,
  sedute, attività, check-in ed export, creazione, spostamento ed eliminazione
  di sedute, attività manuali, check-in e attivazione di una bozza. Tornando al
  codice attuale quei dati ci sono. MCP, Web Push, impostazioni e le altre
  funzioni nuove non esistono nella versione vecchia.
- **L'invio Garmin di a58dfed non va mai lasciato attivo sul DB migrato.** Parte
  anche solo aprendo l'app. Nella prova ha cancellato e ricaricato tutti gli
  allenamenti collegati, ha perso i marcatori, ha cancellato un workout
  modificato a mano dall'utente quando la sua seduta è stata eliminata, e al
  ritorno al codice attuale è rimasto un doppione.
- **`PASSO_GARMIN_READONLY=1` non protegge in a58dfed.** Garmin non viene
  scritto, ma i link nel DB vengono sostituiti con ID finti (da 9000000000).
  Al ritorno sono rimasti doppioni, voci orfane e sedute in errore.
- Senza credenziali Garmin nel DB, il codice vecchio non ha scritto su Garmin e
  non ha alterato gli ID dei link (cambia solo il loro stato). Al ritorno il
  codice attuale ha completato uno spostamento e una rimozione lasciati a metà,
  senza doppioni, e ha conservato le voci dell'utente. È la procedura seguente.

### Passi

1. Bloccare gli ingressi (web e client MCP). Su systemd fermare prima i timer,
   poi i servizi:

   ```bash
   sudo systemctl disable --now passo-autodeploy.timer passo-agents-cron.timer passo-history-import.timer passo-notifications.timer
   sudo systemctl stop passo-web.service passo-api.service
   ```

   In locale fermare `scripts/dev-local.sh` e ogni altro processo API. Nessuna
   API, di nessuna versione, deve restare collegata al DB.
2. Fare un backup come al passo 1 (con un altro nome file) ed eseguire la
   fotografia SQL del passo 2.
3. Mettere da parte le credenziali Garmin, con il ruolo API e
   `psql -X -v ON_ERROR_STOP=1`. Il vincolo impedisce che un utente ricolleghi
   Garmin durante il rollback (il tentativo fallisce con un errore).

   ```sql
   BEGIN;
   LOCK TABLE garmin_credentials IN ACCESS EXCLUSIVE MODE;
   CREATE TABLE garmin_credentials_rollback AS TABLE garmin_credentials;
   ALTER TABLE garmin_credentials_rollback ENABLE ROW LEVEL SECURITY;
   REVOKE ALL ON garmin_credentials_rollback FROM PUBLIC, anon, authenticated;
   DELETE FROM garmin_credentials;
   ALTER TABLE garmin_credentials
     ADD CONSTRAINT passo_rollback_no_garmin CHECK (false) NOT VALID;
   COMMIT;
   ```

   La copia contiene i token cifrati: non esportarla. Controllare che
   `SELECT count(*) FROM garmin_credentials;` dia 0. Se non dà 0, non procedere.
4. Ripuntare `/opt/passo/current` alla release a58dfed, con il suo venv e la sua
   build web, e riavviare `passo-api.service` e poi `passo-web.service`.
   Mantenere la stessa `TOKEN_ENCRYPTION_KEY`. Non riattivare autodeploy,
   storico e notifiche (a58dfed non ha le ultime due route). Non provati con il
   codice vecchio gli agenti: lasciare il loro timer fermo. Avvisare gli utenti:
   Garmin risulta scollegato, l'orologio non riceve modifiche e il calendario
   Garmin in app non si legge. Non eliminare account in questo periodo.
5. Verificare `/health`, lettura del piano e un salvataggio. Il conteggio delle
   credenziali deve restare 0.

Non rimuovere a mano tabelle, colonne o trigger aggiunti. Per un incidente MCP,
bloccare l'accesso alla route o revocare i token coinvolti prima di riaprire.

### Ritorno al codice attuale

1. Fermare API e web. Con il backup fatto, ripristinare le credenziali:

   ```sql
   BEGIN;
   ALTER TABLE garmin_credentials DROP CONSTRAINT passo_rollback_no_garmin;
   INSERT INTO garmin_credentials SELECT * FROM garmin_credentials_rollback
     ON CONFLICT (user_id) DO NOTHING;
   DROP TABLE garmin_credentials_rollback;
   COMMIT;
   ```

2. Il codice vecchio accetta sport fuori elenco (per esempio `strength`, `run`,
   `bike`, `swim`). Il codice attuale li legge come lo sport corrispondente, e
   come `other` quelli che non riconosce, senza riscrivere le righe. Una seduta
   che non si riesce a preparare per Garmin risulta `failed` con il suo
   messaggio e le altre partono. Per vedere le righe interessate:

   ```sql
   SELECT user_id, id, date, sport, title FROM plan_session
   WHERE sport NOT IN ('running', 'cycling', 'swimming', 'strength_training',
                       'calisthenics', 'other');
   ```

3. Avviare il codice attuale come nella sezione 4 (due avvii, in sola lettura),
   poi togliere la sola lettura, controllare lo stato Garmin e il calendario, e
   solo dopo riattivare i timer. Una seduta eliminata il cui workout era stato
   modificato a mano resta su Garmin e risulta `failed`: è voluto.

### Codice e database

Lo switch di codice, incluso il rollback automatico di `deploy.sh`, lascia
DDL e dati al loro stato corrente e **non** esegue il blocco sulle credenziali:
l'invio vecchio ripartirebbe. Per il primo cutover non affidarsi al rollback
automatico. Se serve ripristinare il DB, provare prima il backup su un altro
database e pianificare il recupero dei dati scritti dopo il dump, inclusi nuovi
account e attivazioni. Mantenere la chiave di cifratura originale. Il ripristino
del DB non annulla invii Web Push, modifiche del calendario Garmin o revoche sul
provider: un DB precedente al rilascio non conosce gli allenamenti inviati dopo.
Verificare i link e lo stato remoto prima di riconciliare di nuovo.
