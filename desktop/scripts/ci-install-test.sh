#!/usr/bin/env bash
# CI: läuft als root in einem frischen Debian/Ubuntu-Container (x64 oder arm64).
# Installiert ApeX wie ein Nutzer ("cat install.sh | bash"), startet die App headless und prüft den Smoke-Ablauf.
# Aufruf: bash ci-install-test.sh [--appimage]
set -euo pipefail
FLAG="${1:-}"
PORT="${SMOKE_PORT:-18765}"
export DEBIAN_FRONTEND=noninteractive

echo "== Container: $(uname -m), $(grep PRETTY_NAME /etc/os-release) =="
apt-get update -qq
apt-get install -y -qq --no-install-recommends sudo curl ca-certificates xvfb xauth procps file >/dev/null
useradd -m -s /bin/bash pi
echo 'pi ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/pi

echo "== Installieren (Nutzer pi, Befehl wie bei curl | bash) =="
su pi -c "cat /install.sh | APEX_LOCAL_DIR=/art APEX_ORIGIN=http://127.0.0.1:1 bash -s -- $FLAG"
echo "== Zweiter Lauf (muss ohne Fehler gehen) =="
su pi -c "cat /install.sh | APEX_LOCAL_DIR=/art APEX_ORIGIN=http://127.0.0.1:1 bash -s -- $FLAG" | tail -3

if [ -z "$FLAG" ]; then
  dpkg -s apex | grep -E '^(Package|Version|Architecture):'
  test -x /usr/bin/apex
  for d in "/opt/ApeX Bot" /opt/ApeX; do [ -e "$d/apex" ] && file -L "$d/apex" | cut -c1-110; done
else
  test -x /home/pi/.local/share/apex/ApeX.AppImage
fi
test -x /home/pi/.local/bin/apex
test -f /home/pi/.local/share/applications/ApeX.desktop
echo "Starter: $(su pi -c "export PATH=\$HOME/.local/bin:\$PATH; command -v apex")"

echo "== Start (normal, 20 s, darf nicht abstürzen) =="
set +e
su pi -c "export PATH=\$HOME/.local/bin:\$PATH APEX_SERVER=http://127.0.0.1:$PORT; timeout 20 xvfb-run -a apex" >/tmp/start.log 2>&1
code=$?
set -e
tail -5 /tmp/start.log || true
if [ "$code" -ne 124 ]; then echo "❌ App ist früh beendet (Exit $code)"; cat /tmp/start.log; exit 1; fi
echo "✅ App lief 20 s ohne Absturz"

echo "== Smoke-Ablauf mit der installierten App (Code+QR, Chat, Not-Aus, Vorschau) =="
set +e
su pi -c "export PATH=\$HOME/.local/bin:\$PATH; APEX_SMOKE=1 APEX_SERVER=http://127.0.0.1:$PORT APEX_SMOKE_OUT=/out timeout 240 xvfb-run -a apex --smoke" >/tmp/smoke.log 2>&1
set -e
[ -f /out/result.json ] || { tail -60 /tmp/smoke.log; exit 1; }
cat /out/result.json
grep -q '"ok": true' /out/result.json
for k in start pairCode qr chat stop preview; do grep -q "\"$k\": true" /out/result.json || { echo "❌ Smoke: $k"; exit 1; }; done
echo "✅ Smoke ok"

echo "== Entfernen =="
su pi -c "cat /install.sh | bash -s -- --uninstall" | tail -3
test ! -e /home/pi/.local/bin/apex
if [ -z "$FLAG" ] && [ "$(dpkg-query -W -f='${db:Status-Status}' apex 2>/dev/null)" = installed ]; then echo "❌ apex noch installiert"; exit 1; fi
echo "✅ Alles bestanden"
