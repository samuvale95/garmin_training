#!/bin/bash
# Builds a commit into its own release directory and switches to it only once the build
# has succeeded, so a broken push never takes the running app down.
#
#   /opt/passo/repo/deploy/homeserver/deploy.sh [git-ref]   (default: origin/development)
#
# Layout on the server:
#   /opt/passo/repo            bare-ish clone used only to fetch and export commits
#   /opt/passo/releases/<sha>  one directory per deployed commit (code, .venv, web/.next)
#   /opt/passo/current         symlink to the live release (what the systemd units run)
#   /opt/passo/{api,web}.env   secrets, never in git
set -euo pipefail

BASE=/opt/passo
BRANCH="${PASSO_BRANCH:-development}"
REF="${1:-origin/$BRANCH}"
UV="$HOME/.local/bin/uv"
KEEP=3

exec 9>"$BASE/deploy.lock"
flock -n 9 || { echo "Another deploy is running"; exit 0; }

cd "$BASE/repo"
git fetch -q origin "$BRANCH"
SHA="$(git rev-parse "$REF")"
REL="$BASE/releases/$SHA"
CURRENT="$(readlink -f "$BASE/current" 2>/dev/null || true)"

if [ "$CURRENT" = "$REL" ]; then
  echo "$SHA" > "$BASE/deployed-sha"
  echo "Already live: ${SHA:0:8}"
  exit 0
fi

SWITCHED=0
cleanup() {
  rm -rf "$REL.tmp"
  if [ "$SWITCHED" -eq 0 ] && [ "${REL:-}" != "${CURRENT:-}" ]; then
    rm -rf "$REL"
  fi
}
trap cleanup EXIT

echo "Building ${SHA:0:8} ($(git log -1 --format=%s "$SHA"))"
rm -rf "$REL.tmp"
mkdir -p "$REL.tmp"
git archive "$SHA" | tar -x -C "$REL.tmp"

# Frontend: reuse the live node_modules when the lockfile has not changed.
cd "$REL.tmp/web"
if [ -n "$CURRENT" ] && cmp -s package-lock.json "$CURRENT/web/package-lock.json"; then
  cp -al "$CURRENT/web/node_modules" node_modules
else
  npm ci --no-audit --no-fund --silent
fi
set -a; . "$BASE/web.env"; set +a
GIT_COMMIT="$SHA" npm run build

# Move the release tree to its final path before creating .venv, because pip/uv writes
# absolute interpreter shebangs into .venv/bin/* (e.g. uvicorn -> .../.venv/bin/python).
cd "$BASE"
rm -rf "$REL"
mv "$REL.tmp" "$REL"

# Backend: its own venv at the final path, verified before touching current.
cd "$REL"
"$UV" venv -q --python 3.13 "$REL/.venv"
VIRTUAL_ENV="$REL/.venv" "$UV" pip install -q "$REL"
"$REL/.venv/bin/uvicorn" --version >/dev/null
"$REL/.venv/bin/python" -c "import training_plan.api"

ln -sfn "$REL" "$BASE/current.new" && mv -T "$BASE/current.new" "$BASE/current"
SWITCHED=1
sudo /usr/bin/systemctl restart passo-api passo-web

# Wait for both to answer before calling it done; roll back automatically on failure.
for i in $(seq 1 30); do
  if curl -sf -o /dev/null http://127.0.0.1:8000/health && curl -sf -o /dev/null http://127.0.0.1:3000/login; then
    echo "$SHA" > "$BASE/deployed-sha"
    echo "Live: ${SHA:0:8}"
    break
  fi
  sleep 2
done
if ! [ -f "$BASE/deployed-sha" ] || [ "$(cat "$BASE/deployed-sha")" != "$SHA" ]; then
  echo "Health check failed for ${SHA:0:8}"
  if [ -n "$CURRENT" ] && [ -d "$CURRENT" ]; then
    echo "Rolling back to ${CURRENT##*/}"
    ln -sfn "$CURRENT" "$BASE/current.new" && mv -T "$BASE/current.new" "$BASE/current"
    sudo /usr/bin/systemctl restart passo-api passo-web || true
  fi
  exit 1
fi

# Keep the last few releases for a quick manual rollback (ln -sfn + restart).
cd "$BASE/releases"
ls -1t | grep -v '\.tmp$' | tail -n +$((KEEP + 1)) | while read -r old; do
  [ "$BASE/releases/$old" != "$REL" ] && rm -rf "$old"
done
