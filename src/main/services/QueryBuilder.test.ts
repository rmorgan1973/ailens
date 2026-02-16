import { buildQuery } from './QueryBuilder';

describe('QueryBuilder', () => {
  it('matches fallout example', () => {
    const query = buildQuery('Fallout 4', ['Mama Murphy', 'perk'], 'dialog');
    expect(query).toBe('fallout 4 mama murphy perk');
  });

  it('matches mass effect merchant example with vendor mapping', () => {
    const query = buildQuery('Mass Effect', ['Spectre weapon'], 'merchant');
    expect(query).toBe('mass effect spectre weapon vendor');
  });

  it('deduplicates and enforces 8-word limit', () => {
    const query = buildQuery('Mass Effect', ['mass effect spectre weapon spectre elite vendor'], 'merchant');
    const words = query.split(/\s+/).filter(Boolean);
    expect(words.length).toBeLessThanOrEqual(8);
    expect(new Set(words).size).toBe(words.length);
    expect(query).toBe(query.toLowerCase());
  });
});
