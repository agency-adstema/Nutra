import map from './monadlead-v3-map.json';
import { getOffer, type OfferGeo } from '../data/offers';
import { getCatalogPrice } from '../data/offer-pricing';
import { monadleadV3Held } from '../data/monadlead-v3-held';

export const v3OfferMap = map.offers as Record<OfferGeo, Record<string, { id: number; tier: 'hp' | 'regular' }>>;
export const PILOT_SLUG = 'rs-altea';
const legacyEditorialSlugs = new Set(['nautubone','bonecontrol','parazol','hypertea','varcolex','u-caps','testoy','prostamid','pro-caps','diatea','para-caps','mikoherb','goslim']);
export function v3Catalog(slug: string) {
  const match = /^(rs|ba|hr)-([a-z0-9-]+)$/.exec(slug);
  if (!match && !legacyEditorialSlugs.has(slug)) return;
  const geo = (match?.[1].toUpperCase() ?? 'RS') as OfferGeo;
  const target = match?.[2] ?? (slug === 'bonecontrol' ? 'bone-control' : slug);
  const offer = getOffer(geo, target);
  if (!offer) return;
  const mapped = v3OfferMap[geo][target];
  const price = getCatalogPrice(geo, target);
  // Never send an HP order at the regular price (or vice versa).
  const available = !!mapped && !!price && price.type === mapped.tier && !monadleadV3Held.has(geo + '/' + target);
  return { geo, slug: target, canonicalSlug: geo.toLowerCase() + '-' + target, name: offer.name,
    mapped, available, price, packages: price?.tiers ?? [] };
}
