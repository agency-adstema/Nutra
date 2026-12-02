import { describe, expect, it } from 'vitest';
import { catalogOfferForEditorialPath, editorialCanonicalForOffer, indexableOffers, isOfferIndexable } from '../src/data/offer-indexing';
import { getOffer } from '../src/data/offers';

describe('Indeksiranje kataloga', () => {
  it.each([
    ['nautubone', '/zglobovi-i-bolovi/nautubone/'],
    ['bone-control', '/zglobovi-i-bolovi/bonecontrol/'],
    ['parazol', '/paraziti-i-detoks/parazol/'],
  ])('zadržava ponudu %s, ali u sitemap šalje samo uredničku stranicu', (slug, path) => {
    const offer = getOffer('RS', slug)!;
    expect(isOfferIndexable(offer)).toBe(true);
    expect(editorialCanonicalForOffer(offer)).toBe(path);
    expect(catalogOfferForEditorialPath(path)).toEqual(offer);
    expect(indexableOffers()).not.toContain(offer);
  });

  it('ostavlja samostalne srpske ponude indeksabilne, bez izmene pravila za BA i HR', () => {
    const rs = getOffer('RS', 'testoy')!;
    expect(indexableOffers()).toContain(rs);
    expect(editorialCanonicalForOffer(rs)).toBeUndefined();
    for (const geo of ['BA', 'HR'] as const) {
      const offer = getOffer(geo, 'nautubone')!;
      expect(isOfferIndexable(offer)).toBe(false);
      expect(editorialCanonicalForOffer(offer)).toBeUndefined();
      expect(indexableOffers()).not.toContain(offer);
    }
  });
});
