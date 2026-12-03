#!/usr/bin/env bash
# Povezuje server porudžbina (nutra-orders) sa Google Sheet-om za evidenciju porudžbina.
# Pokretanje (kao root):  bash setup-leads-sheet.sh 'https://script.google.com/macros/s/…/exec' 'TOKEN'
set -euo pipefail

URL="${1:-}"
TOKEN="${2:-}"
ENV_FILE=/etc/nutra/backend.env

if [[ ! "$URL" =~ ^https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec$ ]]; then
  echo "GREŠKA: prvi argument mora biti Apps Script URL koji se završava sa /exec" >&2
  exit 1
fi
if [[ ! "$TOKEN" =~ ^[A-Za-z0-9_-]{16,128}$ ]]; then
  echo "GREŠKA: drugi argument mora biti token (16–128 slova/brojeva)" >&2
  exit 1
fi
[[ -f "$ENV_FILE" ]] || { echo "GREŠKA: nema $ENV_FILE" >&2; exit 1; }

cp -a "$ENV_FILE" "/root/backend.env-$(date +%Y%m%d-%H%M%S).bak"
sed -i '/^LEADS_SHEET_URL=/d;/^LEADS_SHEET_TOKEN=/d' "$ENV_FILE"
printf 'LEADS_SHEET_URL=%s\nLEADS_SHEET_TOKEN=%s\n' "$URL" "$TOKEN" >> "$ENV_FILE"
chmod 600 "$ENV_FILE"

systemctl restart nutra-orders
sleep 2
systemctl is-active --quiet nutra-orders && echo "OK: nutra-orders radi i šalje porudžbine u Google Sheet." || {
  echo "GREŠKA: nutra-orders se nije pokrenuo — journalctl -u nutra-orders -n 50" >&2; exit 1; }

# Provera da Apps Script prima zahteve (GET ne upisuje ništa)
if curl -fsSL --max-time 15 "$URL" | grep -q '^ok'; then
  echo "OK: Google Sheet web aplikacija odgovara."
  # probni red u tabeli (ne ide u MonadLead)
  NOW=$(TZ=Europe/Belgrade date '+%Y-%m-%d %H:%M:%S')
  BODY=$(printf '{"token":"%s","lead":{"created_at":"%s","status":"TEST","country":"RS","product_name":"Probni red - obriši","first_name":"Test","last_name":"Server","phone":"+381600000000","phone_national":"0600000000"}}' "$TOKEN" "$NOW")
  if curl -fsSL --max-time 20 -H 'Content-Type: text/plain' --data "$BODY" "$URL" | grep -q '^ok'; then
    echo "OK: upisan probni red (status TEST) — pogledaj tabelu."
  else
    echo "UPOZORENJE: probni red nije upisan — proveri token." >&2
  fi
else
  echo "UPOZORENJE: Apps Script URL ne odgovara sa 'ok' — proveri da je Deploy → Web app, pristup 'Anyone'." >&2
fi
