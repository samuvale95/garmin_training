#!/bin/bash
# Deploy a local commit (default HEAD) to the Passo TEST instance, from the Mac:
#   deploy/homeserver-test/deploy.sh [git-ref]
# No push needed: the commit is shipped with git archive over ssh.
set -euo pipefail
HOST="${PASSO_HOST:-samu@192.168.0.177}"
REF="${1:-HEAD}"
cd "$(git rev-parse --show-toplevel)"
SHA="$(git rev-parse "$REF")"
echo "Shipping ${SHA:0:8} ($(git log -1 --format=%s "$SHA"))"
ssh "$HOST" "rm -rf /opt/passo-test/releases/$SHA.tmp && mkdir -p /opt/passo-test/releases/$SHA.tmp"
git archive "$SHA" | ssh "$HOST" "tar -x -C /opt/passo-test/releases/$SHA.tmp"
ssh "$HOST" "bash /opt/passo-test/releases/$SHA.tmp/deploy/homeserver-test/build.sh $SHA"
