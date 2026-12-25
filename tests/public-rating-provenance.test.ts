import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { getExactExternalReview, getExternalReview } from '../src/data/external-reviews';

describe('public numeric ratings require exact-market evidence', () => {
  it('retains actual externally sourced counts without manufacturing them', () => {
    expect(getExactExternalReview('RS', 'nautubone')).toMatchObject({ score: 4.6, count: 87 });
    expect(getExactExternalReview('BA', 'nautubone')).toMatchObject({ score: 4.6, count: 77 });
    expect(getExactExternalReview('HR', 'nautubone')).toMatchObject({ score: 4.6, count: 84 });
  });
  it('never promotes an unsupported or cross-market count as the local product rating', () => {
    expect(getExactExternalReview('RS', 'hp-nautubone')).toBeUndefined();
    expect(getExactExternalReview('RS', 'unpublished-product')).toBeUndefined();
    // Existing internal lookup remains available; public components exclusively use exact lookup.
    expect(getExternalReview('RS', 'nautubone')).toBeDefined();
    const component = readFileSync(new URL('../src/components/ReviewStars.astro', import.meta.url), 'utf8');
    expect(component).toContain('getExternalReview(geo, slug)');
    expect(component).toContain('sourceMarket !== geo');
    expect(component).toContain('pakovanje može biti različito');
    expect(component).toContain('nije ocena kupaca Moje Zdravice i nije nezavisno proverena');
    expect(component).not.toMatch(/limited\\s*charm|limitedcharm\\.com/i);
  });
});
