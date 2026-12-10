import { describe, expect, it } from 'vitest';
import { catalogOfferForEditorialPath, editorialCanonicalForOffer, indexableOffers, isGeoIndexable, isOfferIndexable, regionalCatalogAlternates, regionalOfferAlternates } from '../src/data/offer-indexing';
import { getOffer } from '../src/data/offers';

describe('Indeksiranje kataloga', () => {
  it.each([
    ['nautubone', '/zglobovi-i-bolovi/nautubone/'],
    ['bone-control', '/zglobovi-i-bolovi/bonecontrol/'],
    ['parazol', '/paraziti-i-detoks/parazol/'],
    ['testoy', '/prostata-i-musko-zdravlje/testoy/'],
    ['goslim', '/mrsavljenje-i-metabolizam/goslim/'],
    ['u-caps', '/sluh-i-usi/u-caps/'],
    ['prostamid', '/prostata-i-musko-zdravlje/prostamid/'],
    ['hypertea', '/srce-i-pritisak/hypertea/'],
    ['mikoherb', '/koza-kosa-i-nokti/mikoherb/'],
    ['varcolex', '/vene-i-cirkulacija/varcolex/'],
    ['diatea', '/secer-u-krvi/diatea/'],
    ['para-caps', '/paraziti-i-detoks/para-caps/'],
    ['pro-caps', '/prostata-i-musko-zdravlje/pro-caps/'],
  ])('zadržava ponudu %s, ali u sitemap šalje samo uredničku stranicu', (slug, path) => {
    const offer = getOffer('RS', slug)!;
    expect(isOfferIndexable(offer)).toBe(true);
    expect(editorialCanonicalForOffer(offer)).toBe(path);
    expect(catalogOfferForEditorialPath(path)).toEqual(offer);
    expect(indexableOffers()).not.toContain(offer);
  });

  it('indeksira aktivne ponude na svim tržištima bez preusmeravanja BA/HR na srpsku stranicu', () => {
    const rs = getOffer('RS', 'nefro-aktiv')!;
    expect(indexableOffers()).toContain(rs);
    expect(editorialCanonicalForOffer(rs)).toBeUndefined();
    for (const geo of ['BA', 'HR'] as const) {
      const offer = getOffer(geo, 'nautubone')!;
      expect(isGeoIndexable(geo)).toBe(true);
      expect(isOfferIndexable(offer)).toBe(true);
      expect(editorialCanonicalForOffer(offer)).toBeUndefined();
      expect(indexableOffers()).toContain(offer);
    }
  });

  it('povezuje regionalne verzije sa kanonskim URL-ovima i istim povratnim linkovima', () => {
    const expected = [
      { hreflang: 'sr-RS', href: '/zglobovi-i-bolovi/nautubone/' },
      { hreflang: 'sr-BA', href: '/ponude/ba/nautubone/' },
      { hreflang: 'sr-HR', href: '/ponude/hr/nautubone/' },
    ];
    for (const geo of ['RS', 'BA', 'HR'] as const) {
      expect(regionalOfferAlternates(getOffer(geo, 'nautubone')!)).toEqual(expected);
    }
    expect(regionalCatalogAlternates()).toEqual([
      { hreflang: 'sr-RS', href: '/ponude/rs/' },
      { hreflang: 'sr-BA', href: '/ponude/ba/' },
      { hreflang: 'sr-HR', href: '/ponude/hr/' },
    ]);
  });

  it('ne indeksira ponudu bez potvrđene dostupnosti u nalogu', () => {
    const offer = { ...getOffer('HR', 'nautubone')!, slug: 'nepostojeca-ponuda' };
    expect(isOfferIndexable(offer)).toBe(false);
    expect(indexableOffers()).not.toContain(offer);
  });
});
