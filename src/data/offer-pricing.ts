/**
 * Product-specific prices copied from the exact uploaded spreadsheet (worksheet
 * "Cene") and normalized into src/data/products.json -> pricing.packages.
 * HP (small price) ponude: od 02.12.2026. proizvod koji ima HP ponudu u toj zemlji
 * prikazuje HP cenu (jedno pakovanje) i porudžbina ide na HP offer ID (src/data/hp-offers.ts).
 *
 * Regular "old" amounts are REFERENCE prices from the partner sheet; not
 * independently verified previous sale prices. Never assert verified markdown.
 * Free shipping and 1–2 business days are partner-supplied delivery estimates.
 */
import productsJson from './products.json';
import { getOfferDetails } from './offer-details';
import { getLcDetails } from './limitedcharm-details';
import type { OfferGeo } from './offers';
import { getHpOffer } from './hp-offers';

export type PriceTier = {
  id: '1-komad' | '2-komada' | '3-komada';
  quantity: 1 | 2 | 3;
  label: string;
  newPrice: number;
  referencePrice: number | null;
  savings: number | null;
  discountPercent: number | null;
  unitPrice: number;
};
export type CatalogPrice = {
  geo: OfferGeo;
  type: 'regular' | 'hp';
  currency: 'RSD' | 'BAM' | 'EUR';
  currencyLabel: 'RSD' | 'KM' | '€';
  freeShippingPerSheet: boolean;
  estimatedDeliveryBusinessDays: readonly [number,number] | null;
  paymentOnDelivery: true;
  priceVerifiedWithMerchant: false;
  tiers: PriceTier[];
};

type ProductPriceSource = {
  country: OfferGeo;
  slug: string;
  offer_id: number | null;
  pricing: null | {
    currency: CatalogPrice['currency'];
    packages: Array<{
      id: PriceTier['id'];
      quantity: PriceTier['quantity'];
      oldPrice: number | null;
      price: number;
      savings: number | null;
      discountPercent: number | null;
      unitPrice: number;
    }>;
  };
  delivery: null | {
    free: boolean;
    estimatedBusinessDays: number[];
    cod: boolean;
  };
};
const sources = productsJson as ProductPriceSource[];
const sourceByKey = new Map(sources.map((r) => [r.country + '/' + r.slug, r]));
const currencyLabels: Record<OfferGeo,CatalogPrice['currencyLabel']> = { RS:'RSD', BA:'KM', HR:'€' };

export function getCatalogPrice(geo: OfferGeo, slug: string): CatalogPrice | undefined {
  const source = sourceByKey.get(geo + '/' + slug);
  const details = getOfferDetails(geo, slug);
  if (!source?.pricing || !source.offer_id || !details?.availableInAccount) return undefined;
  const type = 'regular' as const;
  const tiers = source.pricing.packages.map(p => ({
    id: p.id,
    quantity: p.quantity,
    label: p.quantity === 1 ? (geo === 'HR' ? '1 pakiranje' : '1 pakovanje')
      : `${p.quantity} ${geo === 'HR' ? 'pakiranja' : 'pakovanja'}`,
    newPrice: p.price,
    referencePrice: p.oldPrice,
    savings: p.savings,
    discountPercent: p.discountPercent,
    unitPrice: p.unitPrice,
  }));
  if (!tiers.length || tiers[0].newPrice !== details.priceAmount ||
      source.pricing.currency !== details.currency) {
    throw new Error(`Price mismatch between products.json and offer-details.json: ${geo}/${slug}`);
  }
  // HP ponuda: jedna cena za jedno pakovanje, bez referentnih („starih“) cena.
  // Operater pri pozivu potvrđuje pakovanje i cenu.
  const hp = getHpOffer(geo, slug);
  if (hp) {
    if (hp.currency !== source.pricing.currency) throw new Error(`HP currency mismatch: ${geo}/${slug}`);
    return {
      geo, type: 'hp',
      currency: source.pricing.currency,
      currencyLabel: currencyLabels[geo],
      freeShippingPerSheet: true,
      estimatedDeliveryBusinessDays: source.delivery?.estimatedBusinessDays?.length === 2
        ? [source.delivery.estimatedBusinessDays[0], source.delivery.estimatedBusinessDays[1]]
        : null,
      paymentOnDelivery: true,
      priceVerifiedWithMerchant: false,
      tiers: [{
        id: '1-komad',
        quantity: 1,
        label: geo === 'HR' ? '1 pakiranje' : '1 pakovanje',
        newPrice: hp.price,
        referencePrice: null,
        savings: null,
        discountPercent: null,
        unitPrice: hp.price,
      }],
    };
  }
  // Pakovanja 2 i 3 i stare cene sa Limited Charm stranice istog proizvoda — samo kad je
  // cena jednog pakovanja ista kao u našoj ponudi (isti proizvod, ista cena porudžbine).
  const lc = getLcDetails(geo, slug)?.pricing;
  const lcTiers = lc && lc.tiers[0]?.quantity === 1 && lc.tiers[0].price === tiers[0].newPrice
    ? lc.tiers.filter((t) => t.quantity >= 1 && t.quantity <= 3)
    : null;
  if (lcTiers && lcTiers.length > tiers.length) {
    return {
      geo, type,
      currency: source.pricing.currency,
      currencyLabel: currencyLabels[geo],
      freeShippingPerSheet: true, // vlasnik: dostava je besplatna za sve proizvode
      estimatedDeliveryBusinessDays: source.delivery?.estimatedBusinessDays?.length === 2
        ? [source.delivery.estimatedBusinessDays[0], source.delivery.estimatedBusinessDays[1]]
        : null,
      paymentOnDelivery: true,
      priceVerifiedWithMerchant: false,
      tiers: lcTiers.map((t) => ({
        id: `${t.quantity}-${t.quantity === 1 ? 'komad' : 'komada'}` as PriceTier['id'],
        quantity: t.quantity as PriceTier['quantity'],
        label: t.quantity === 1 ? (geo === 'HR' ? '1 pakiranje' : '1 pakovanje')
          : `${t.quantity} ${geo === 'HR' ? 'pakiranja' : 'pakovanja'}`,
        newPrice: t.price,
        referencePrice: t.oldPrice,
        savings: Math.round((t.oldPrice - t.price) * 100) / 100,
        discountPercent: Math.round((1 - t.price / t.oldPrice) * 100),
        unitPrice: t.price / t.quantity,
      })),
    };
  }
  return {
    geo, type,
    currency: source.pricing.currency,
    currencyLabel: currencyLabels[geo],
    freeShippingPerSheet: true, // vlasnik: dostava je besplatna za sve proizvode
    estimatedDeliveryBusinessDays: source.delivery?.estimatedBusinessDays?.length === 2
      ? [source.delivery.estimatedBusinessDays[0], source.delivery.estimatedBusinessDays[1]]
      : null,
    paymentOnDelivery: true,
    priceVerifiedWithMerchant: false,
    tiers,
  };
}

/** Three legacy RS editorial pages use regular RS price sheet; Nautubone and
 * BoneControl were not individual regular RS rows in the offer sheet. */
export function getEditorialPrice(geo: string, slug: string): CatalogPrice | undefined {
  // Uredničke stranice proizvoda (src/content/products) koriste isti slug kao katalog, osim BoneControl-a.
  if (geo !== 'RS') return undefined;
  return getCatalogPrice('RS', slug === 'bonecontrol' ? 'bone-control' : slug);
}
export function formatCatalogPrice(amount: number, geo: OfferGeo): string {
  const amountText = new Intl.NumberFormat(
    geo === 'RS' ? 'sr-RS' : geo === 'BA' ? 'bs-BA' : 'hr-HR',
    { minimumFractionDigits: geo === 'RS' ? 0 : 2, maximumFractionDigits: geo === 'RS' ? 0 : 2 }
  ).format(amount);
  return geo === 'HR' ? `${amountText} €` : `${amountText} ${currencyLabels[geo]}`;
}

export function popularPackageBadge(geo: OfferGeo, quantity: number, discountPercent?: number | null): string | null {
  if (quantity !== 3) return null;
  if (discountPercent) return `${geo === 'RS' ? 'NAJPOPULARNIJE' : 'Najpopularnije'} · -${discountPercent}%`;
  if (geo === 'RS') return 'NAJPOPULARNIJE · -59%';
  if (geo === 'BA') return 'Najpopularnije · Najbolja cijena';
  return 'Najpopularnije · -67%';
}

export function deliveryTerms(geo: OfferGeo, pricing?: CatalogPrice): string {
  // Only existing worksheet rows have partner-confirmed shipping estimates.
  // Dostava je besplatna za sve proizvode; rok 1–2 dana samo gde ga partner navodi.
  if (pricing && !pricing.estimatedDeliveryBusinessDays) return 'Besplatna dostava · Plaćanje pouzećem';
  return 'Besplatna dostava · Dostava 1–2 radna dana · Plaćanje pouzećem';
}
