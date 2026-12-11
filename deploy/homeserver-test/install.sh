#!/bin/bash
# One-time setup of the Passo TEST instance on the home server. Run with sudo:
#   sudo bash /tmp/passo-test-install/install.sh
# Local Postgres (db passo_test, peer auth for samu), two systemd units on 8001/3001,
# Funnel https://<host>:10000 (web at /, API at /api). The live app is not touched.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"

apt-get install -y postgresql
systemctl enable --now postgresql
sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='samu'" | grep -q 1 || sudo -u postgres createuser samu
sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='passo_test'" | grep -q 1 || sudo -u postgres createdb -O samu passo_test

install -d -o samu -g samu /opt/passo-test /opt/passo-test/releases
install -m 644 "$HERE/passo-test-api.service" "$HERE/passo-test-web.service" /etc/systemd/system/
install -m 440 "$HERE/passo-test.sudoers" /etc/sudoers.d/passo-test
visudo -cf /etc/sudoers.d/passo-test
systemctl daemon-reload
systemctl enable passo-test-api passo-test-web

tailscale funnel --bg --https=10000 http://127.0.0.1:3001
tailscale funnel --bg --https=10000 --set-path=/api http://127.0.0.1:8001
echo "Done. Postgres ok, units enabled, Funnel :10000 configured."
