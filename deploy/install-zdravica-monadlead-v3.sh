#!/usr/bin/env bash
# Zdravica's two exact web order proxies only. Does not touch Vida, other vhosts,
# Athena or Google credentials. Run only after approved Altea test.
set -Eeuo pipefail
umask 077
cd -- "$(dirname -- "$0")"
die(){ echo "STOP: $*" >&2; exit 1; }
[[ ${1:-} == --apply && $EUID -eq 0 ]] || die 'root + --apply required'
sha256sum -c SHA256SUMS
node -e 'if(+process.versions.node.split(".")[0]<22)process.exit(1); require("node:sqlite")' >/dev/null 2>&1 || die 'Node 22 SQLite required'
[[ $(awk '/^MemAvailable:/{print $2}' /proc/meminfo) -ge 225280 ]] || die 'RAM trenutno nema 220 MiB dostupno'
[[ $(awk '/^SwapFree:/{print $2}' /proc/meminfo) -ge 204800 ]] || die 'Swap trenutno nema 200 MiB slobodno'
[[ $(df -Pk / | awk 'NR==2 {print $4}') -ge 1048576 ]] || die 'Disk nema 1 GiB slobodno'
S=zdravica-monadlead-v3.service
APP=/opt/zdravica-monadlead-v3
ENV=/etc/nutra/monadlead-v3.env
PILOT=/root/zdravica-monadlead-v3-pilot
OLD=/etc/nutra/backend.env
Z=/etc/nginx/snippets/order-api-zdravica.rs.conf
L=/etc/nginx/snippets/order-api-lamena.io.conf
SITE=/var/www/nutra-preview
UNIT=/etc/systemd/system/$S
[[ -s $PILOT/api-key && ! -L $PILOT/api-key && $(stat -c '%u:%a' "$PILOT/api-key") == 0:600 ]] || die 'Pilot key file not available safely'
[[ -f $OLD && ! -L $OLD && $(stat -c '%u:%a' "$OLD") == 0:600 ]] || die 'Unexpected legacy env file'
[[ ! -e $APP && ! -e $ENV && ! -e $UNIT && ! -e /var/lib/zdravica-monadlead-v3 && ! -e /var/lib/private/zdravica-monadlead-v3 ]] || die 'Existing v3 installation; do not overwrite'
[[ -z $(ss -H -ltn 'sport = :4377') ]] || die 'Port 4377 busy'
systemctl is-active --quiet nutra-orders.service || die 'Legacy order service not active'
[[ -f $Z && -f $L && $(realpath -e "$Z") == "$Z" && $(realpath -e "$L") == "$L" ]] || die 'Unexpected snippet path'
[[ -d $SITE && ! -L $SITE && $(realpath -e "$SITE") == "$SITE" ]] || die 'Unexpected Zdravica root'
B=$(mktemp -d /var/backups/zdravica-v3.XXXXXXXX)
echo "Backup: $B"
nginx -T >"$B/nginx-before" 2>"$B/nginx-warnings"
[[ $(grep -cF 'proxy_pass http://127.0.0.1:4376/api/order/;' "$B/nginx-before") == 2 ]] || die 'Unexpected number of legacy order proxy routes'
[[ $(grep -cE '^[[:space:]]*include /etc/nginx/snippets/order-api-zdravica[.]rs[.]conf;' "$B/nginx-before") == 1 && $(grep -cE '^[[:space:]]*include /etc/nginx/snippets/order-api-lamena[.]io[.]conf;' "$B/nginx-before") == 1 ]] || die 'Unexpected snippet includes'
grep -qF 'location = /api/order/ {' "$Z" || die 'Zdravica exact location mismatch'
grep -qF 'location = /nutra/api/order/ {' "$L" || die 'Legacy Zdravica exact location mismatch'
for f in "$Z" "$L"; do
  [[ $(grep -cF 'proxy_pass http://127.0.0.1:4376/api/order/;' "$f") == 1 ]] || die 'Unexpected upstream'
  grep -qF 'proxy_set_header X-Real-IP $remote_addr;' "$f" || die 'Trusted real IP missing'
  cp -a "$f" "$B/"
done
# Same provider and offer as confirmed pilot, but final minimal payload;
# use separate DB and same test ID if this specific run is retried.
D="$PILOT/minimal-state"
[[ ! -L $D ]] || die 'Unexpected test state'
(
  export MONADLEAD_V3_API_KEY="$(cat "$PILOT/api-key")" ORDER_HASH_SALT="$(cat "$PILOT/order-salt")" MONADLEAD_V3_STATE_DIR="$D"
  unset MONADLEAD_V3_MODE
  echo 'FINAL TEST: Altea RS 864, test_mode=yes, no URL or traffic attribution.'
  node --no-warnings ./monadlead-v3.mjs --pilot
)
echo 'Minimum payload test accepted.'
# Stage config, but preserve legacy runtime key outside the new service.
python3 - "$OLD" "$PILOT/api-key" "$ENV" <<'PY'
import os,re,secrets,sys,pathlib
old,key,target=map(pathlib.Path,sys.argv[1:])
key=key.read_text().strip()
if len(key)<10 or re.search(r'\s|["\\\']',key): raise SystemExit('STOP: key format')
lines=old.read_text().splitlines()
preserve=[]
for k in ('LEADS_SHEET_URL','LEADS_SHEET_TOKEN','TURNSTILE_SECRET_KEY'):
    matches=[l for l in lines if l.startswith(k+'=')]
    if len(matches)>1:raise SystemExit('STOP: duplicate legacy configuration name')
    if matches:preserve+=matches
for k in ('LEADS_SHEET_URL','LEADS_SHEET_TOKEN'):
    if not any(l.startswith(k+'=') and l.split('=',1)[1].strip() for l in preserve):raise SystemExit('STOP: existing Sheets config missing')
text='MONADLEAD_V3_API_KEY='+key+'\nORDER_HASH_SALT='+secrets.token_hex(32)+'\n'+'\n'.join(preserve)+'\n'
fd=os.open(target,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
with os.fdopen(fd,'w') as f:f.write(text)
PY
install -d -o root -g root -m 755 "$APP"
install -o root -g root -m 644 monadlead-v3.mjs "$APP/monadlead-v3.mjs"
install -m 644 zdravica-monadlead-v3.service "$UNIT"
systemctl daemon-reload
systemctl start "$S"
try_health(){ curl -fsS --max-time 3 http://127.0.0.1:4377/healthz | grep -qF '"version":"monadlead-v3"'; }
for n in $(seq 1 10); do if try_health; then break; fi; sleep 1; done
if ! try_health; then systemctl stop "$S" || true; die "New service health failed; old configuration untouched; backup $B"; fi
# Use invalid requests that cannot send to MonadLead, plus seven held offers.
python3 - <<'PY'
import json,time,urllib.request,urllib.error
url='http://127.0.0.1:4377/api/order/'
for slug in ('rs-pure-argan-oil','ba-quick-fit','hr-deep-inhale','hr-dia-drops','hr-hyper-drops','hr-pro-drops','hr-power-pulse-xxl'):
    try:
        urllib.request.urlopen(urllib.request.Request(url,method='POST',data=json.dumps({'startedAt':int(time.time()*1000)-5000,'productSlug':slug}).encode(),headers={'Content-Type':'application/json','Origin':'https://zdravica.rs'}),timeout=4)
        raise SystemExit('STOP: held request not blocked')
    except urllib.error.HTTPError as e:
        if e.code!=409 or json.load(e).get('code')!='unavailable':raise SystemExit('STOP: held request not blocked')
print('Seven held offers blocked on new API, zero real orders sent.')
PY
# Prepare reversible seven-page patch against the actual live HTML, not a local
# build; the GitHub source contains the identical guard for future releases.
exec 9>/var/lock/nutra-preview-update.lock
flock -w 30 9 || die 'Static updater busy'
python3 - "$SITE" "$B" <<'PY'
import pathlib,sys,re,shutil
site,backup=map(pathlib.Path,sys.argv[1:])
paths=['rs/pure-argan-oil','ba/quick-fit','hr/deep-inhale','hr/dia-drops','hr/hyper-drops','hr/pro-drops','hr/power-pulse-xxl']
for path in paths:
    f=site/'ponude'/path/'index.html'
    if f.resolve()!=f or not f.is_file():raise SystemExit('STOP: held page path unexpected '+path)
    s=f.read_text()
    matches=list(re.finditer(r'<form\b[^>]*\bdata-order-form(?:\s|=|>)[\s\S]*?</form>',s))
    if len(matches)!=1:
        if not matches and ('Trenutno nije dostupno.' in s or 'Poručivanje nije moguće.' in s):continue
        raise SystemExit('STOP: held page form not unique '+path)
    # Back up before any writes; patch only the form element.
    out=backup/'pages'/path/'index.html'
    out.parent.mkdir(parents=True,exist_ok=True)
    shutil.copy2(f,out)
    m=matches[0]
    new=s[:m.start()]+'<p class="p-6 text-center text-muted">Trenutno nije dostupno.</p>'+s[m.end():]
    staged=backup/'next'/path/'index.html'
    staged.parent.mkdir(parents=True,exist_ok=True);staged.write_text(new)
print('Held page previews ready.')
PY
# Rollback only if no public order could have reached the new API. If orders
# have appeared, preserve its database and stop for reconciliation instead of
# risking a duplicate on the previous provider.
changed=0
rollback(){
  rc=$?
  trap - ERR
  if [[ $changed == 1 ]]; then
    count=$(python3 - <<'PY'
import sqlite3
try:
    d=sqlite3.connect('file:/var/lib/private/zdravica-monadlead-v3/orders.sqlite?mode=ro',uri=True)
    print(d.execute('select count(*) from leads').fetchone()[0])
except Exception:print('unknown')
PY
)
    if [[ $count == 0 ]]; then
      cp -a "$B/$(basename "$Z")" "$Z"; cp -a "$B/$(basename "$L")" "$L"
      if [[ -d $B/pages ]]; then cp -a "$B/pages/." "$SITE/ponude/"; fi
      nginx -t && systemctl reload nginx || true
      systemctl disable --now "$S" >/dev/null 2>&1 || true
      echo "ROLLED BACK: old API restored. Backup $B"
    else
      echo "STOP: public orders present or state unknown; no automatic old-provider fallback. New DB and backup preserved at $B"
    fi
  else
    systemctl stop "$S" || true
    echo "Production routes unchanged. Backup $B"
  fi
  exit "$rc"
}
trap rollback ERR
changed=1
for f in "$Z" "$L"; do
  sed -i 's#proxy_pass http://127.0.0.1:4376/api/order/;#proxy_pass http://127.0.0.1:4377/api/order/;#' "$f"
done
nginx -t
# Patch seven held pages atomically with original mode.
python3 - "$SITE" "$B" <<'PY'
import pathlib,sys,os
site,backup=map(pathlib.Path,sys.argv[1:])
if (backup/'next').exists():
    for src in (backup/'next').rglob('index.html'):
        dest=site/'ponude'/src.relative_to(backup/'next')
        tmp=dest.with_name('index.html.monadlead-v3-tmp')
        tmp.write_bytes(src.read_bytes());tmp.chmod(0o644);os.replace(tmp,dest)
PY
systemctl reload nginx
systemctl enable "$S" >/dev/null
# Origin TLS and public result, no real customer data. Verify both scoped paths.
for x in 'zdravica.rs/api/order/' 'lamena.io/nutra/api/order/'; do
  host=${x%%/*}
  for mode in origin public; do
    opts=()
    if [[ $mode == origin ]]; then opts=(--resolve "$host:443:127.0.0.1"); fi
    code=$(curl -sS --max-time 12 "${opts[@]}" -D "$B/probe-headers" -o "$B/probe-body" -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data '{}' "https://$x")
    [[ $code == 400 ]]
    grep -qi '^X-Zdravica-Order-API: monadlead-v3' "$B/probe-headers"
    python3 -c 'import json,sys; assert json.load(open(sys.argv[1]))["code"]=="too_fast"' "$B/probe-body"
    echo "OK $mode $x -> 400 / v3 (validation only)"
  done
done
nginx -T >"$B/nginx-after" 2>"$B/nginx-after-warnings"
! grep -qF 'proxy_pass http://127.0.0.1:4376/api/order/;' "$B/nginx-after"
[[ $(grep -cF 'proxy_pass http://127.0.0.1:4377/api/order/;' "$B/nginx-after") == 2 ]]
systemctl is-active --quiet "$S"
[[ $(ss -H -ltn 'sport = :4377' | awk '{print $4}') == 127.0.0.1:4377 ]]
trap - ERR
# Leave legacy process available briefly for requests already in flight and
# rollback; no Nginx route points to it anymore. Do not stop other services.
echo 'ZDRAVICA MONADLEAD V3 OK: 155 mapped offers; 7 blocked; both web routes on v3.'
echo 'Old API has no Zdravica web route; Vida, Athena and other services unchanged.'
systemctl show "$S" -p MainPID -p MemoryCurrent -p ActiveState -p UnitFileState
free -m
echo "Backup: $B"
