/**
 * Arhiva porudžbina u Google Sheet (preko Google Apps Script web aplikacije).
 *
 * Posle slanja u MonadLead, server šalje kopiju porudžbine (ime, prezime, telefon,
 * proizvod, status) na LEADS_SHEET_URL, sa tajnim tokenom LEADS_SHEET_TOKEN u telu.
 * Ništa od ovoga ne ide u frontend ni u GA4. Ako Sheet ne odgovori, porudžbina
 * kupca se NE ruši — samo se zapiše upozorenje u log.
 */

export interface LeadArchiveRecord {
  created_at: string;
  status: 'poslato' | 'greska' | 'duplikat';
  error_kind?: string;
  monadlead_order_id?: string;
  country: string;
  product_slug: string;
  product_name: string;
  offer_id: string;
  package: string;
  price?: number;
  currency: string;
  first_name: string;
  last_name: string;
  phone: string;
  phone_national: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  page?: string;
}

/** Vreme u Beogradu, čitljivo u tabeli: „2026-12-03 21:49:05“. */
export function belgradeTimestamp(ms: number): string {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Belgrade',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  }).format(new Date(ms));
  return parts.replace('T', ' ');
}

export async function archiveLead(
  record: LeadArchiveRecord,
  opts: { url: string; token: string; fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 10_000);
  try {
    const res = await (opts.fetchImpl ?? fetch)(opts.url, {
      method: 'POST',
      // text/plain: Apps Script ga prima bez preflight-a i bez posebnih zaglavlja
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token: opts.token, lead: record }),
      redirect: 'follow',
      signal: ctrl.signal,
    });
    const text = (await res.text().catch(() => '')).trim();
    return res.ok && /^ok\b/i.test(text);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
