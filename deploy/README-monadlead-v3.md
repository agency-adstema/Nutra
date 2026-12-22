# MonadLead v3 — Zdravica migration, 2026-12-22

Scope: Zdravica RS/BA/HR and its legacy /nutra/api/order/ proxy only.
Vida, BaoLeaf, Athena and other services are unchanged. Of 162 published offers,
155 have exact new IDs and price tiers; seven are held; five removed records
remain excluded.

New v3 endpoint: https://v3.monadlead.com/api/v1/public/leads, X-Api-Key runtime
secret. Data minimization: offer_id, country_code, name, phone (E.164), quantity,
opaque partner_click_id. Do not send base_url/referrer/UTM/sub IDs/traffic source,
visitor IP or User-Agent in provider JSON. The API may record its network
connection IP and default HTTP user-agent. Existing local attribution and
Google Sheets remain independent of provider tracking.

Confirmed Altea RS pilot test lead #707 (offer 864). The rollout script checks
the finalized minimal payload again in test_mode=yes on the same offer, then
starts a private new service and checks invalid/held requests without any real
test orders. The old service and configuration are retained for rollback. The
new API is the only public Zdravica order route; no fallback to the old API.
Do not rerun the legacy install-order-api.sh on this host.

Build locally with the pinned lockfile:
  npm ci
  npm test
  npx --no-install rolldown ./src/server/monadlead-v3-entry.ts -p node -f esm -o monadlead-v3.mjs

See scoped deployment script and backups for host cutover. It uses existing
new key from private pilot directory and preserves existing Sheets credentials,
never prints secrets or copies legacy API credentials. Node service listens only
127.0.0.1:4377 and uses private SQLite state. Persisted queued/retry records
recover with the same partner ID after disconnect/restart, bounded to 4
attempts total; exhausted uncertain records require reconciliation, never
resend with a new ID. Only a confirmed ok:true + valid provider ID returns
created. Inspect queue/uncertain counts without viewing customer details.
Manual bulk admin is a separate workflow; do not use old-platform bulk imports
until separately migrated. Authenticated postbacks and status reconciliation
are separate from the website lead-ingestion cutover.
