#!/bin/bash
# Server side of the TEST deploy: builds /opt/passo-test/releases/<sha>.tmp (already
# extracted by deploy.sh on the Mac), switches `current`, restarts, health-checks.
set -euo pipefail
BASE=/opt/passo-test
SHA="$1"
REL="$BASE/releases/$SHA"
UV="$HOME/.local/bin/uv"
CURRENT="$(readlink -f "$BASE/current" 2>/dev/null || true)"

cd "$REL.tmp/web"
if [ -n "$CURRENT" ] && cmp -s package-lock.json "$CURRENT/web/package-lock.json"; then
  cp -al "$CURRENT/web/node_modules" node_modules
else
  npm ci --no-audit --no-fund --silent
fi
set -a; . "$BASE/web.env"; set +a
GIT_COMMIT="$SHA" npm run build

cd "$BASE"; rm -rf "$REL"; mv "$REL.tmp" "$REL"; cd "$REL"
"$UV" venv -q --python 3.13 "$REL/.venv"
VIRTUAL_ENV="$REL/.venv" "$UV" pip install -q "$REL"
"$REL/.venv/bin/python" -c "import training_plan.api"

ln -sfn "$REL" "$BASE/current.new" && mv -T "$BASE/current.new" "$BASE/current"
sudo /usr/bin/systemctl restart passo-test-api passo-test-web
for i in $(seq 1 40); do
  if curl -sf -o /dev/null http://127.0.0.1:8001/health && curl -sf -o /dev/null http://127.0.0.1:3001/login; then
    echo "TEST live: ${SHA:0:8}"; echo "$SHA" > "$BASE/deployed-sha"; break
  fi
  sleep 2
done
[ "$(cat "$BASE/deployed-sha" 2>/dev/null)" = "$SHA" ] || { echo "Health check failed"; exit 1; }
cd "$BASE/releases" && ls -1t | grep -v '\.tmp$' | tail -n +4 | while read -r old; do [ "$BASE/releases/$old" != "$REL" ] && rm -rf "$old"; done
