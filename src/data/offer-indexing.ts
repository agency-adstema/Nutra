/**
 * Koje stranice kataloga (/ponude/) Google indeksira.
 * zdravica.rs je sajt za Srbiju: indeksiraju se ponude za RS koje su aktivne u partnerskom nalogu.
 * BA i HR ostaju dostupne posetiocima, ali bez indeksiranja (isti proizvodi, druga tržišta — bez hreflang verzija).
 */
import { offers, getOffer, type Offer, type OfferGeo } from './offers';
import { getOfferDetails } from './offer-details';

export const INDEXED_GEO: OfferGeo = 'RS';

export function isGeoIndexable(geo: OfferGeo): boolean {
  return geo === INDEXED_GEO;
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
};

export function editorialCanonicalForOffer(offer: Offer): string | undefined {
  return isOfferIndexable(offer) && Object.hasOwn(editorialProductPaths, offer.slug)
    ? editorialProductPaths[offer.slug]
    : undefined;
}

export function catalogOfferForEditorialPath(path: string): Offer | undefined {
  const match = Object.entries(editorialProductPaths).find(([, editorialPath]) => editorialPath === path);
  const offer = match ? getOffer(INDEXED_GEO, match[0]) : undefined;
  return offer && isOfferIndexable(offer) ? offer : undefined;
}

export function indexableOffers(): Offer[] {
  return offers.filter((offer) => isOfferIndexable(offer) && !editorialCanonicalForOffer(offer));
}
