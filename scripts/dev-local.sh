#!/usr/bin/env bash
# Avvia API (127.0.0.1:8000) e web (127.0.0.1:3000) in locale. Ctrl-C ferma entrambi.
# Attenzione: l'API usa il DB indicato in DATABASE_URL e all'avvio ci scrive (ensure_schema).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

die() { echo "dev-local: $*" >&2; exit 1; }

# Legge NOME=valore senza eseguire il file come shell (le URL con & o $ restano intatte).
load_env() {
  local line key value
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    [[ "$line" =~ ^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]] || continue
    key="${BASH_REMATCH[2]}"
    value="${BASH_REMATCH[3]}"
    if [[ "$value" =~ ^\"(.*)\"$ || "$value" =~ ^\'(.*)\'$ ]]; then value="${BASH_REMATCH[1]}"; fi
    export "$key=$value"
  done < "$1"
}

require() {
  local file="$1" name; shift
  for name in "$@"; do
    [ -n "${!name:-}" ] || die "variabile obbligatoria mancante: $name (in $file)"
  done
}

[ -f .env.local ] || die "manca .env.local: copia .env.local.example e compilalo"
[ -f web/.env.local ] || die "manca web/.env.local: copia web/.env.local.example e compilalo"
[ -x .venv/bin/python ] || die "manca .venv"
[ -x web/node_modules/.bin/next ] || die "dipendenze web mancanti: cd web && npm ci"

# Si controllano solo i valori dei file, non quelli ereditati dalla shell.
unset DATABASE_URL SUPABASE_URL TOKEN_ENCRYPTION_KEY NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY
(load_env web/.env.local; require web/.env.local NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY)
(load_env .env.local; require .env.local DATABASE_URL SUPABASE_URL)

for port in 8000 3000; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then die "porta $port già occupata"; fi
done

pids=()
cleanup() {
  trap - EXIT INT TERM HUP
  local pid
  # Ogni servizio ha il proprio process group: si fermano solo quelli avviati qui.
  for pid in ${pids[@]+"${pids[@]}"}; do kill -TERM -- "-$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
set -m

# API: i segreti di .env.local restano in questa subshell, il web non li riceve.
(
  load_env .env.local
  if [ -z "${TOKEN_ENCRYPTION_KEY:-}" ]; then
    unset TOKEN_ENCRYPTION_KEY
    echo "TOKEN_ENCRYPTION_KEY assente: Garmin e Strava non disponibili, collegamenti salvati intatti" >&2
  fi
  export PASSO_GARMIN_READONLY=1 AGENTS_DISABLED=1
  export PYTHON_DOTENV_DISABLED=1 PASSO_KEEPALIVE_HOURS=off
  export PASSO_WEB_ORIGIN="http://localhost:3000,http://127.0.0.1:3000"
  unset DEV_AUTH_BYPASS_USER_ID DEV_AUTH_BYPASS_EMAIL PASSO_DEV_TEST_USERS
  exec .venv/bin/python -m uvicorn training_plan.api:app --host 127.0.0.1 --port 8000
) &
pids+=($!)

(
  cd web
  export NEXT_PUBLIC_API_BASE_URL="http://127.0.0.1:8000"
  export NEXT_PUBLIC_DEV_AUTH_BYPASS=0 NEXT_PUBLIC_DEV_TEST_LOGIN=0
  exec node_modules/.bin/next dev --webpack -H 127.0.0.1 -p 3000
) &
pids+=($!)

echo "dev-local: web http://localhost:3000 · API http://127.0.0.1:8000 · Ctrl-C per fermare"
# bash 3.2 (macOS) non ha `wait -n`: se uno dei due muore, si ferma anche l'altro.
while kill -0 "${pids[0]}" 2>/dev/null && kill -0 "${pids[1]}" 2>/dev/null; do sleep 1; done
die "un servizio si è fermato (vedi log sopra)"
