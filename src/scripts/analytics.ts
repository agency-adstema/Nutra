/**
 * GA4 / GTM — učitava se tek posle saglasnosti. Događaji ne sadrže lične podatke.
 * Događaji: view_item, select_item, video_start, video_complete, begin_checkout,
 *           order_submit, generate_lead, form_error, click_phone
 */
import { hasAnalyticsConsent } from './consent';

type Params = Record<string, unknown>;

declare global {
  interface Window {
    dataLayer: unknown[];
    gtag?: (...args: unknown[]) => void;
    __bk?: { ga4Id?: string; gtmId?: string; env?: string; loaded?: boolean };
  }
}

const FORBIDDEN = /name|phone|tel|email|ime|prezime|telefon/i;

function cleanParams(params: Params): Params {
  const out: Params = {};
  for (const [k, v] of Object.entries(params)) {
    if (FORBIDDEN.test(k) && !/^item_name$|^video_title$|^item_list_name$/.test(k)) continue;
    if (v !== undefined && v !== null && v !== '') out[k] = v;
  }
  return out;
}

export function loadAnalytics(): void {
  const cfg = window.__bk;
  if (!hasAnalyticsConsent() || !cfg || cfg.loaded || (!cfg.ga4Id && !cfg.gtmId)) return;
  cfg.loaded = true;
  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() {
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer.push(arguments);
  };
  window.gtag('consent', 'default', {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: 'granted',
  });

  // This is a health-products site. Prevent the base tag from sending raw paths,
  // query strings, titles or referring URLs. Keep only a non-sensitive external origin.
  let externalReferrer = '';
  try {
    const referrer = new URL(document.referrer);
    if (referrer.origin !== location.origin && /^https?:$/.test(referrer.protocol)) externalReferrer = referrer.origin + '/';
  } catch { /* empty or malformed referrer */ }
  const pagePath = location.pathname === '/' ? '/'
    : /^\/ponude\//.test(location.pathname) ? '/offer/'
    : /^\/vodici\//.test(location.pathname) ? '/guide/'
    : document.querySelector('[data-product-page]') ? '/product/'
    : '/site/';
  const query = new URLSearchParams(location.search);
  const knownSource = /^(google|bing|facebook|instagram|meta|youtube|tiktok|newsletter)$/;
  const knownMedium = /^(organic|cpc|ppc|paid|paid_social|social|email|affiliate|referral)$/;
  const source = (query.get('utm_source') ?? '').toLowerCase();
  const medium = (query.get('utm_medium') ?? '').toLowerCase();
  const campaign = knownSource.test(source) && knownMedium.test(medium)
    ? { campaign_source: source, campaign_medium: medium } : {};
  window.gtag('set', {
    page_location: location.origin + pagePath,
    page_title: 'Moja Zdravica',
    page_referrer: externalReferrer || location.origin + '/',
    ignore_referrer: !externalReferrer,
    ...campaign,
  });
  const s = document.createElement('script');
  s.async = true;
  if (cfg.gtmId) {
    window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
    s.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(cfg.gtmId)}`;
  } else if (cfg.ga4Id) {
    window.gtag('js', new Date());
    window.gtag('config', cfg.ga4Id);
    s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(cfg.ga4Id)}`;
  }
  document.head.appendChild(s);
}

export function track(event: string, params: Params = {}): void {
  const p = cleanParams(params);
  // interni događaj (testovi, debug)
  window.dispatchEvent(new CustomEvent('bk:track', { detail: { event, params: p } }));
  if (window.__bk?.env !== 'production') console.debug('[analytics]', event, p);
  if (!hasAnalyticsConsent()) return;
  const cfg = window.__bk;
  if (cfg && !cfg.loaded) loadAnalytics();
  if (!cfg?.ga4Id && !cfg?.gtmId) return;
  window.dataLayer = window.dataLayer || [];
  if (cfg.gtmId) window.dataLayer.push({ event, ...ga4Params(event, p) });
  else window.gtag?.('event', event, ga4Params(event, p));
}

function ga4Params(event: string, params: Params): Params {
  const geo = typeof params.geo === 'string' && /^(RS|BA|HR|ME|XK)$/.test(params.geo) ? params.geo : undefined;
  if (event === 'form_error') return cleanParams({
    geo, error_type: params.error_type, error_field: params.error_field,
    error_code: params.error_code, http_status: params.http_status,
  });
  if (event === 'generate_lead') return cleanParams({ geo, lead_source: 'order_form' });
  return cleanParams({ geo });
}

export function initGlobalTracking(): void {
  if (hasAnalyticsConsent()) loadAnalytics();
  window.addEventListener('bk:consent', (e) => {
    const granted = (e as CustomEvent).detail?.analytics === true;
    if (granted && !window.__bk?.loaded) loadAnalytics();
    else if (window.__bk?.loaded) window.gtag?.('consent', 'update', {
      analytics_storage: granted ? 'granted' : 'denied',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
    });
  });

  document.addEventListener('click', (e) => {
    const target = e.target as Element | null;
    const card = target?.closest<HTMLElement>('[data-select-item]');
    if (card) {
      track('select_item', {
        item_list_name: card.dataset.list || 'products',
        items: [{ item_id: card.dataset.itemId, item_name: card.dataset.itemName, item_category: card.dataset.itemCategory }],
      });
    }
    const tel = target?.closest<HTMLAnchorElement>('a[href^="tel:"]');
    if (tel) track('click_phone', { link_location: tel.dataset.location || 'page' });
  });
}
