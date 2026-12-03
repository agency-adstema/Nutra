import { describe, expect, it } from 'vitest';
import { createOrderHandler, type ProductOrderConfig } from '../src/lib/order/handler';
import { MemoryStore } from '../src/lib/order/store';
import { belgradeTimestamp } from '../src/lib/order/lead-archive';

const SITE = 'https://zdravica.rs';
const NOW = 1_800_000_000_000;
const SHEET = 'https://script.google.com/macros/s/TEST/exec';

const product: ProductOrderConfig = {
  slug: 'rs-nautubone',
  name: 'Nautubone',
  market: 'RS',
  offerId: '1189',
  orderEnabled: true,
  currency: 'RSD',
  packages: [{ id: '1-komad', label: '1 pakovanje', quantity: 1, price: 2000 }],
};

function setup(opts: { env?: Record<string, string>; crmStatus?: number; sheetReply?: string } = {}) {
  const sheetCalls: Array<Record<string, any>> = [];
  const logs: Array<{ level: string; event: string; data?: unknown }> = [];
  const tasks: Promise<unknown>[] = [];
  const env: Record<string, string> = {
    ORDER_MODE: 'live',
    MONADLEAD_API_KEY: 'SECRET-KEY',
    LEADS_SHEET_URL: SHEET,
    LEADS_SHEET_TOKEN: 'sheet-token-123',
    ...opts.env,
  };
  const fetchImpl = (async (url: string, init: RequestInit) => {
    if (url === SHEET) {
      sheetCalls.push(JSON.parse(String(init.body)));
      return new Response(opts.sheetReply ?? 'ok', { status: 200 });
    }
    return opts.crmStatus && opts.crmStatus !== 200
      ? new Response(JSON.stringify({ detail: 'server' }), { status: opts.crmStatus })
      : new Response(JSON.stringify({ order_id: 'ML-77' }), { status: 200 });
  }) as unknown as typeof fetch;
  const handler = createOrderHandler({
    env: (k) => env[k],
    getProduct: async (slug) => (slug === product.slug ? product : undefined),
    siteUrl: SITE,
    requireConsent: true,
    store: new MemoryStore(() => NOW),
    fetchImpl,
    now: () => NOW,
    log: (level, event, data) => logs.push({ level, event, data }),
    onBackgroundTask: (p) => tasks.push(p),
  });
  return { handler, sheetCalls, logs, tasks };
}

let seq = 0;
function req(extra: Record<string, unknown> = {}) {
  seq += 1;
  return new Request(`${SITE}/api/order/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: SITE, Referer: `${SITE}/ponude/rs/nautubone/`, 'x-forwarded-for': '203.0.113.9' },
    body: JSON.stringify({
      productSlug: 'rs-nautubone', firstName: 'Jelena', lastName: 'Petrović', phone: '064 555 1234',
      packageId: '1-komad', consent: true, website: '', startedAt: NOW - 10_000,
      idempotencyKey: `lead-archive-${seq}-abcdef`,
      attribution: { utm_source: 'facebook', utm_medium: 'cpc', utm_campaign: 'zglobovi', landing_page: `${SITE}/ponude/rs/nautubone/` },
      ...extra,
    }),
  });
}

describe('arhiva porudžbina u Google Sheet', () => {
  it('posle uspešne porudžbine šalje kopiju sa imenom, telefonom i proizvodom', async () => {
    const { handler, sheetCalls, tasks, logs } = setup();
    const res = await handler(req());
    expect(res.status).toBe(200);
    await Promise.all(tasks);
    expect(sheetCalls).toHaveLength(1);
    expect(sheetCalls[0].token).toBe('sheet-token-123');
    expect(sheetCalls[0].lead).toMatchObject({
      status: 'poslato',
      monadlead_order_id: 'ML-77',
      country: 'RS',
      product_slug: 'rs-nautubone',
      product_name: 'Nautubone',
      offer_id: '1189',
      package: '1 pakovanje',
      price: 2000,
      currency: 'RSD',
      first_name: 'Jelena',
      last_name: 'Petrović',
      phone: '+381645551234',
      phone_national: '0645551234',
      utm_source: 'facebook',
      utm_campaign: 'zglobovi',
      page: `${SITE}/ponude/rs/nautubone/`,
    });
    expect(sheetCalls[0].lead.created_at).toBe(belgradeTimestamp(NOW));
    // log ostaje bez ličnih podataka
    expect(JSON.stringify(logs)).not.toContain('Jelena');
  });

  it('i neuspela porudžbina ide u tabelu, sa statusom greška', async () => {
    const { handler, sheetCalls, tasks } = setup({ crmStatus: 500 });
    const res = await handler(req());
    expect(res.status).toBe(502);
    await Promise.all(tasks);
    expect(sheetCalls[0].lead).toMatchObject({ status: 'greska', error_kind: 'server', first_name: 'Jelena' });
  });

  it('ako Sheet ne radi, kupac i dalje dobija potvrdu, a u logu je upozorenje', async () => {
    const { handler, tasks, logs } = setup({ sheetReply: 'forbidden' });
    const res = await handler(req());
    expect(res.status).toBe(200);
    await Promise.all(tasks);
    expect(logs.some((l) => l.event === 'lead_archive_failed')).toBe(true);
  });

  it('bez LEADS_SHEET_URL ništa se ne šalje; u test režimu takođe ne', async () => {
    const a = setup({ env: { LEADS_SHEET_URL: '' } });
    await a.handler(req());
    expect(a.sheetCalls).toHaveLength(0);
    const b = setup({ env: { ORDER_MODE: 'test' } });
    await b.handler(req());
    expect(b.sheetCalls).toHaveLength(0);
  });
});
