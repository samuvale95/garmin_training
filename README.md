# Passo

Passo organizza gli allenamenti in una PWA Next.js con API FastAPI e PostgreSQL. Il calendario legge le sedute dal database. Garmin riceve le sedute dei programmi attivi attraverso la sincronizzazione, se collegato. Strava importa le attività per confrontarle con il piano.

Riepiloghi, progressi, nutrizione e obiettivi contano le sedute dei programmi attivi. Le attività registrate restano nello storico. Il filtro vale anche per le settimane chiuse nei riepiloghi e nei progressi, quindi mettere in pausa un programma può cambiare serie e badge passati.

## Aggiungere allenamenti

I percorsi web qui descritti sono quelli dell'integrazione database-first in corso di verifica.

- **Chiedi all'AI** da Piano → Programmi. Descrivi una seduta o un programma, indica date, sport e vincoli, poi rivedi e conferma la bozza.
- **Carica un file YAML** da Piano → Programmi. Controlla l'anteprima e l'impatto sul calendario, poi conferma. L'import crea una bozza.
- **Collega Claude, Codex o Gemini**. L'assistente crea e convalida una bozza tramite MCP e restituisce il percorso per aprirla in Passo.
- **Inserisco a mano**. Scegli data, sport, titolo e fasi. Il salvataggio aggiunge direttamente una seduta al calendario.

### Esempio YAML

```yaml
sessions:
  - date: "2027-01-11"
    sport: running
    title: Corsa facile
    steps:
      - type: interval
        duration_type: time
        duration_value: 35
        target_pace: "6:30-6:00"
```

Usa minuti per `time`, chilometri per `distance` e minuti al chilometro per `target_pace`. Vedi [examples/sample_plan.yaml](examples/sample_plan.yaml). La CLI verifica localmente la forma del file; i limiti li controlla Passo alla creazione della bozza.

```bash
PYTHON_DOTENV_DISABLED=1 garmin-training-import sync --file examples/sample_plan.yaml --dry-run
```

Omettendo `--dry-run` e configurando `PASSO_API_URL` e `PASSO_ACCESS_TOKEN` (token di sessione Supabase), la CLI crea una bozza REST. La conferma si fa in Passo.

### MCP per Claude Code, Codex e Gemini CLI

Crea un token personale con scope `read` e `write` nelle impostazioni MCP. Usa l'indirizzo restituito da Passo (in locale `http://127.0.0.1:8000/mcp`) e conserva il token come una credenziale. Gli esempi usano l'indirizzo locale.

**Claude Code** usa il token già presente nella variabile di shell `PASSO_MCP_TOKEN`.

```bash
claude mcp add --transport http passo http://127.0.0.1:8000/mcp --header "Authorization: Bearer ${PASSO_MCP_TOKEN}"
```

Per **Codex**, aggiungi questa sezione a `config.toml` del profilo corrente ed esporta `PASSO_MCP_TOKEN` prima dell’avvio.

```toml
[mcp_servers.passo]
url = "http://127.0.0.1:8000/mcp"
bearer_token_env_var = "PASSO_MCP_TOKEN"
```

Per **Gemini CLI**, integra la configurazione in `settings.json` del profilo corrente e sostituisci il segnaposto con il token.

```json
{
  "mcpServers": {
    "passo": {
      "httpUrl": "http://127.0.0.1:8000/mcp",
      "headers": { "Authorization": "Bearer TOKEN_PASSO" }
    }
  }
}
```

Per esempio, chiedi all'assistente di creare una bozza YAML con `create_yaml_draft`, convalidarla con `validate_draft` e mostrarti `preview_path`. L'attivazione da MCP richiede lo scope separato `activate`, disattivato di default. Sostituzioni e rimozioni si confermano nell'app.

## Avvio locale

> **L'avvio dell'API applica modifiche di schema e migrazioni dati al database indicato da `DATABASE_URL`.** Prima di puntare al DB condiviso, esegui il backup e prova due avvii su un ripristino isolato. [Procedura di rilascio](docs/RILASCIO_DB_FIRST.md)

Richiede Python 3.12+ e Node.js. Esegui i comandi dalla radice del progetto.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -e '.[dev]'
(cd web && npm ci)
```

Copia `.env.local.example` in `.env.local` e `web/.env.local.example` in `web/.env.local`. Configura `DATABASE_URL` e `SUPABASE_URL` per l'API e `NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_ANON_KEY` per il web. Mantieni la chiave `TOKEN_ENCRYPTION_KEY` originale se usi collegamenti salvati.

```bash
bash scripts/dev-local.sh
```

Web su `http://localhost:3000`, API su `http://127.0.0.1:8000`. Lo script forza Garmin in sola lettura e disabilita gli agenti. Ctrl+C ferma entrambi.

## Test

Imposta `DATABASE_URL` e `PASSO_TEST_DATABASE_URL` su due database PostgreSQL locali dedicati e usa una shell senza credenziali dei servizi esterni. Prima della suite inizializza il primo database.

```bash
export PYTHON_DOTENV_DISABLED=1 PASSO_GARMIN_READONLY=1
.venv/bin/python -c 'from training_plan.api.app import _ensure_schema; _ensure_schema()'
.venv/bin/python -m pytest -q
(cd web && npm test)
```

I test di integrazione che usano `PASSO_TEST_DATABASE_URL` richiedono una connessione locale e creano schemi temporanei. Alcuni test usano direttamente `DATABASE_URL`. [Architettura](ARCHITECTURE.md)
