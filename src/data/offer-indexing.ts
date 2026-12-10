/**
 * Koje stranice kataloga (/ponude/) Google indeksira.
 * Indeksiraju se aktivne ponude za Srbiju, BiH i Hrvatsku.
 * Srpske uredničke stranice ostaju glavne samo za odgovarajuće RS ponude.
 */
import { catalogGeoOrder, geoUrl, offerUrl, offers, getOffer, type Offer, type OfferGeo } from './offers';
import { getOfferDetails } from './offer-details';

export const INDEXED_GEOS: readonly OfferGeo[] = catalogGeoOrder;
const EDITORIAL_GEO: OfferGeo = 'RS';

// The shared storefront copy is currently Serbian Latin in all three markets.
// Region tags distinguish the market without claiming a translated interface.
const regionLanguage: Record<OfferGeo, string> = { RS: 'sr-RS', BA: 'sr-BA', HR: 'sr-HR' };

export function isGeoIndexable(geo: OfferGeo): boolean {
  return INDEXED_GEOS.includes(geo);
}

export function isOfferIndexable(offer: Offer): boolean {
  return isGeoIndexable(offer.geo) && getOfferDetails(offer.geo, offer.slug)?.availableInAccount === true;
}

// These exact RS offers also have a full editorial product page. Keep the
// purchase URL available, but consolidate search signals on the editorial URL.
const editorialProductPaths: Readonly<Partial<Record<string, string>>> = {
  nautubone: '/zglobovi-i-bolovi/nautubone/',
  'bone-control': '/zglobovi-i-bolovi/bonecontrol/',
  parazol: '/paraziti-i-detoks/parazol/',
  testoy: '/prostata-i-musko-zdravlje/testoy/',
  goslim: '/mrsavljenje-i-metabolizam/goslim/',
  'u-caps': '/sluh-i-usi/u-caps/',
  prostamid: '/prostata-i-musko-zdravlje/prostamid/',
  hypertea: '/srce-i-pritisak/hypertea/',
  mikoherb: '/koza-kosa-i-nokti/mikoherb/',
  varcolex: '/vene-i-cirkulacija/varcolex/',
  diatea: '/secer-u-krvi/diatea/',
  'para-caps': '/paraziti-i-detoks/para-caps/',
  'pro-caps': '/prostata-i-musko-zdravlje/pro-caps/',
};

export function editorialCanonicalForOffer(offer: Offer): string | undefined {
  return offer.geo === EDITORIAL_GEO && isOfferIndexable(offer) && Object.hasOwn(editorialProductPaths, offer.slug)
    ? editorialProductPaths[offer.slug]
    : undefined;
}

export function catalogOfferForEditorialPath(path: string): Offer | undefined {
  const match = Object.entries(editorialProductPaths).find(([, editorialPath]) => editorialPath === path);
  const offer = match ? getOffer(EDITORIAL_GEO, match[0]) : undefined;
  return offer && isOfferIndexable(offer) ? offer : undefined;
}

export function indexableOffers(): Offer[] {
  return offers.filter((offer) => isOfferIndexable(offer) && !editorialCanonicalForOffer(offer));
}

export function regionalCatalogAlternates(): Array<{ hreflang: string; href: string }> {
  return INDEXED_GEOS.map((geo) => ({ hreflang: regionLanguage[geo], href: geoUrl(geo) }));
}

export function regionalOfferAlternates(offer: Offer): Array<{ hreflang: string; href: string }> {
  const alternates = INDEXED_GEOS.flatMap((geo) => {
    const localOffer = getOffer(geo, offer.slug);
    if (!localOffer || !isOfferIndexable(localOffer)) return [];
    return [{ hreflang: regionLanguage[geo], href: editorialCanonicalForOffer(localOffer) ?? offerUrl(localOffer) }];
  });
  // A single URL has no regional counterpart to link to.
  return alternates.length > 1 ? alternates : [];
}
