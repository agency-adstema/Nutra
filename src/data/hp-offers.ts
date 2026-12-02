/**
 * MonadLead "HP" (small price) ponude — 02.12.2026, cela lista iz partner.monadlead.com
 * (Offers → All, naziv „HP“, zemlje RS/BA/HR), samo proizvodi koji su na sajtu.
 *
 * Kada proizvod ima HP ponudu u toj zemlji, sajt prikazuje HP cenu (jedno pakovanje),
 * a porudžbina ide na HP offer ID. Proizvodi bez HP ponude ostaju na regular ponudi.
 * Offer ID-jevi su javni identifikatori ponuda, ne API ključevi.
 */
import data from './monadlead-hp.json';
import type { OfferGeo } from './offers';

export type HpOffer = {
  geo: OfferGeo;
  slug: string;
  offerId: string;
  offerName: string;
  price: number;
  currency: 'RSD' | 'BAM' | 'EUR';
};

const byKey = new Map<string, HpOffer>();
for (const item of data as Array<{ geo: string; slug: string; offer_id: number; offer_name: string; price: number; currency: string }>) {
  if (!['RS', 'BA', 'HR'].includes(item.geo)) throw new Error(`HP ponuda sa nepoznatom zemljom: ${item.geo}`);
  if (!/^HP\s/.test(item.offer_name)) throw new Error(`HP ponuda bez HP naziva: ${item.offer_name}`);
  if (!Number.isInteger(item.offer_id) || item.offer_id <= 0) throw new Error(`Neispravan HP offer ID: ${item.offer_name}`);
  if (!(item.price > 0)) throw new Error(`HP ponuda bez cene: ${item.offer_name}`);
  const key = `${item.geo}/${item.slug}`;
  if (byKey.has(key)) throw new Error(`Dupla HP ponuda: ${key}`);
  byKey.set(key, {
    geo: item.geo as OfferGeo,
    slug: item.slug,
    offerId: String(item.offer_id),
    offerName: item.offer_name,
    price: item.price,
    currency: item.currency as HpOffer['currency'],
  });
}

/** HP ponuda za tačno tu zemlju i slug kataloga, ili undefined ako je nema. */
export function getHpOffer(geo: string, slug: string): HpOffer | undefined {
  // Stara RS stranica BoneControl koristi slug „bonecontrol“, katalog „bone-control“.
  const normalized = geo === 'RS' && slug === 'bonecontrol' ? 'bone-control' : slug;
  return byKey.get(`${geo}/${normalized}`);
}

export const hpOffers: readonly HpOffer[] = [...byKey.values()];
