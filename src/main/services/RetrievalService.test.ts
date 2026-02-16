import { RetrievalService } from './RetrievalService';

describe('RetrievalService', () => {
  it('returns normalized snippets from DuckDuckGo payload', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        AbstractText: '  <b>Useful</b> context about a topic.  ',
        RelatedTopics: [{ Text: 'Another snippet with details.' }]
      })
    });
    (global as any).fetch = fetchMock;

    const service = new RetrievalService();
    const results = await service.search('test topic');

    expect(results.length).toBeGreaterThanOrEqual(1);
    expect(results[0].source).toBe('duckduckgo');
    expect(results[0].snippet).not.toContain('<b>');
    expect(fetchMock).toHaveBeenCalled();
  });

  it('returns empty array on fetch failure', async () => {
    (global as any).fetch = jest.fn().mockRejectedValue(new Error('network down'));
    const service = new RetrievalService();
    await expect(service.search('anything')).resolves.toEqual([]);
  });

  it('falls back to HTML results when instant answer has no snippets', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          AbstractText: '',
          Answer: '',
          RelatedTopics: []
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          pages: []
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        text: async () =>
          '<a class="result__snippet">Jet in Fallout 4 can be given to Mama Murphy during related dialogue.</a>'
      });

    (global as any).fetch = fetchMock;

    const service = new RetrievalService();
    const results = await service.search('fallout 4 jet no more chems character dialogue');

    expect(results.length).toBeGreaterThan(0);
    expect(results[0].snippet.toLowerCase()).toContain('jet in fallout 4');
  });

  it('uses Wikipedia fallback when instant answer has no snippets', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          AbstractText: '',
          Answer: '',
          RelatedTopics: []
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          pages: [{ key: 'Jet_(Fallout)', title: 'Jet (Fallout)' }]
        })
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          extract: 'Jet is a consumable chem appearing in the Fallout series.'
        })
      });

    (global as any).fetch = fetchMock;

    const service = new RetrievalService();
    const results = await service.search('fallout 4 jet no more chems character dialogue');

    expect(results.length).toBeGreaterThan(0);
    expect(results[0].source).toBe('wikipedia');
    expect(results[0].snippet.toLowerCase()).toContain('jet (fallout)');
  });

  it('falls back to HTML when Wikipedia search is rate-limited', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          AbstractText: '',
          Answer: '',
          RelatedTopics: []
        })
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 429
      })
      .mockResolvedValueOnce({
        ok: true,
        text: async () =>
          '<a class="result__snippet">Jet has unique effects in Fallout 4 dialogue interactions.</a>'
      });

    (global as any).fetch = fetchMock;

    const service = new RetrievalService();
    const results = await service.search('fallout 4 jet dialogue');

    expect(results.length).toBeGreaterThan(0);
    expect(results[0].source).toBe('duckduckgo');
  });
});
