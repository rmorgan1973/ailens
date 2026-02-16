export interface RetrievalResult {
  source: string;
  snippet: string;
}

type RetrievalCandidate = {
  source: string;
  snippet: string;
};

type DuckDuckGoTopic = {
  Text?: string;
  Topics?: DuckDuckGoTopic[];
};

type DuckDuckGoResponse = {
  AbstractText?: string;
  Answer?: string;
  RelatedTopics?: DuckDuckGoTopic[];
};

const SEARCH_TIMEOUT_MS = 3_000;
const MAX_SNIPPETS = 5;
const MIN_SNIPPET_LENGTH = 24;
const MAX_SNIPPET_LENGTH = 220;
const SOURCE_DUCKDUCKGO = 'duckduckgo';
const SOURCE_WIKIPEDIA = 'wikipedia';
const WIKIPEDIA_BACKOFF_MS = 5 * 60 * 1000;
const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'what',
  'where',
  'when',
  'character',
  'dialogue'
]);

function normalizeWhitespace(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

function stripHtml(input: string): string {
  return input
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
}

function cleanSnippet(input: string): string {
  const stripped = stripHtml(input);
  const normalized = normalizeWhitespace(stripped);
  if (!normalized) {
    return '';
  }

  if (normalized.length <= MAX_SNIPPET_LENGTH) {
    return normalized;
  }

  return `${normalized.slice(0, MAX_SNIPPET_LENGTH - 1).trim()}…`;
}

function collectTopicTexts(topics: DuckDuckGoTopic[] | undefined): string[] {
  if (!Array.isArray(topics) || topics.length === 0) {
    return [];
  }

  const results: string[] = [];
  const visit = (topic: DuckDuckGoTopic) => {
    if (typeof topic.Text === 'string' && topic.Text.trim()) {
      results.push(topic.Text);
    }

    if (Array.isArray(topic.Topics)) {
      for (const nested of topic.Topics) {
        visit(nested);
      }
    }
  };

  for (const topic of topics) {
    visit(topic);
  }

  return results;
}

function dedupeSnippets(snippets: string[]): string[] {
  const seen = new Set<string>();
  const output: string[] = [];

  for (const snippet of snippets) {
    const key = snippet.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      output.push(snippet);
    }
  }

  return output;
}

function dedupeCandidates(candidates: RetrievalCandidate[]): RetrievalCandidate[] {
  const seen = new Set<string>();
  const output: RetrievalCandidate[] = [];

  for (const candidate of candidates) {
    const key = candidate.snippet.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      output.push(candidate);
    }
  }

  return output;
}

function toSentenceFragments(input: string): string[] {
  return input
    .split(/(?<=[.!?])\s+/)
    .map((part) => cleanSnippet(part))
    .filter((part) => part.length >= MIN_SNIPPET_LENGTH);
}

function buildSimplifiedQuery(query: string): string {
  const words = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));

  const deduped = Array.from(new Set(words));
  return deduped.slice(0, 5).join(' ').trim();
}

function parseSnippetsFromHtml(html: string): string[] {
  const snippetMatches = html.match(/<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/gi) || [];
  const snippets = snippetMatches
    .map((match) => {
      const content = match
        .replace(/^<a[^>]*>/i, '')
        .replace(/<\/a>$/i, '');
      return cleanSnippet(content);
    })
    .filter((value) => value.length >= MIN_SNIPPET_LENGTH);

  return dedupeSnippets(snippets).slice(0, MAX_SNIPPETS);
}

export class RetrievalService {
  private wikipediaBackoffUntilMs = 0;

  private async fetchInstantAnswerSnippets(
    query: string,
    signal: AbortSignal
  ): Promise<RetrievalCandidate[]> {
    const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json'
      },
      signal
    });

    if (!response.ok) {
      console.warn(`[RetrievalService] Instant answer failed with HTTP ${response.status}.`);
      return [];
    }

    const payload = (await response.json()) as DuckDuckGoResponse;

    const candidates = [payload.AbstractText || '', payload.Answer || '', ...collectTopicTexts(payload.RelatedTopics)]
      .map((value) => cleanSnippet(value))
      .filter((value) => value.length >= MIN_SNIPPET_LENGTH);

    const dedupedCandidates = dedupeSnippets(candidates);

    const snippets =
      dedupedCandidates.length >= 3
        ? dedupedCandidates.slice(0, MAX_SNIPPETS)
        : dedupeSnippets(
            dedupedCandidates.flatMap((candidate) => toSentenceFragments(candidate))
          ).slice(0, MAX_SNIPPETS);

    return snippets.map((snippet) => ({
      source: SOURCE_DUCKDUCKGO,
      snippet
    }));
  }

  private async fetchHtmlResultSnippets(query: string, signal: AbortSignal): Promise<RetrievalCandidate[]> {
    const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'text/html'
      },
      signal
    });

    if (!response.ok) {
      console.warn(`[RetrievalService] HTML results failed with HTTP ${response.status}.`);
      return [];
    }

    const html = await response.text();
    return parseSnippetsFromHtml(html).map((snippet) => ({
      source: SOURCE_DUCKDUCKGO,
      snippet
    }));
  }

  private async fetchWikipediaSnippets(query: string, signal: AbortSignal): Promise<RetrievalCandidate[]> {
    if (Date.now() < this.wikipediaBackoffUntilMs) {
      const remainingSeconds = Math.max(
        1,
        Math.ceil((this.wikipediaBackoffUntilMs - Date.now()) / 1000)
      );
      console.info(
        `[RetrievalService] Skipping Wikipedia lookup during cooldown (${remainingSeconds}s remaining).`
      );
      return [];
    }

    const searchUrl = `https://en.wikipedia.org/w/rest.php/v1/search/title?q=${encodeURIComponent(query)}&limit=3`;
    const searchResponse = await fetch(searchUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json'
      },
      signal
    });

    if (searchResponse.status === 429) {
      this.wikipediaBackoffUntilMs = Date.now() + WIKIPEDIA_BACKOFF_MS;
      console.warn(
        `[RetrievalService] Wikipedia search rate-limited (HTTP 429). Backing off for ${Math.round(WIKIPEDIA_BACKOFF_MS / 1000)}s.`
      );
      return [];
    }

    if (!searchResponse.ok) {
      console.warn(`[RetrievalService] Wikipedia search failed with HTTP ${searchResponse.status}.`);
      return [];
    }

    const payload = (await searchResponse.json()) as any;
    const pages = Array.isArray(payload?.pages) ? payload.pages : [];
    const candidates: RetrievalCandidate[] = [];

    for (const page of pages.slice(0, 3)) {
      const title = normalizeWhitespace(String(page?.title || ''));
      const key = String(page?.key || '').trim();
      if (!key) {
        continue;
      }

      try {
        const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(key)}`;
        const summaryResponse = await fetch(summaryUrl, {
          method: 'GET',
          headers: {
            Accept: 'application/json'
          },
          signal
        });

        if (!summaryResponse.ok) {
          continue;
        }

        const summaryPayload = (await summaryResponse.json()) as any;
        const extract = cleanSnippet(String(summaryPayload?.extract || ''));
        if (extract.length >= MIN_SNIPPET_LENGTH) {
          candidates.push({
            source: SOURCE_WIKIPEDIA,
            snippet: title ? `${title}: ${extract}` : extract
          });
        }
      } catch {
        continue;
      }
    }

    return dedupeCandidates(candidates).slice(0, MAX_SNIPPETS);
  }

  async search(query: string): Promise<RetrievalResult[]> {
    const normalizedQuery = normalizeWhitespace(query);
    if (!normalizedQuery) {
      console.info('[RetrievalService] Empty search query, skipping lookup.');
      return [];
    }

    console.info(`[RetrievalService] Search query: ${normalizedQuery}`);

    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => {
      controller.abort('timeout');
    }, SEARCH_TIMEOUT_MS);

    try {
      let candidates = await this.fetchInstantAnswerSnippets(normalizedQuery, controller.signal);

      if (candidates.length === 0) {
        const wikipediaCandidates = await this.fetchWikipediaSnippets(normalizedQuery, controller.signal);
        if (wikipediaCandidates.length > 0) {
          console.info('[RetrievalService] Using Wikipedia fallback snippets.');
          candidates = dedupeCandidates([...candidates, ...wikipediaCandidates]).slice(0, MAX_SNIPPETS);
        }
      }

      if (candidates.length === 0) {
        console.info('[RetrievalService] Instant answer returned 0 snippets, trying HTML results fallback.');
        candidates = await this.fetchHtmlResultSnippets(normalizedQuery, controller.signal);
      }

      if (candidates.length === 0) {
        const simplifiedQuery = buildSimplifiedQuery(normalizedQuery);
        if (simplifiedQuery && simplifiedQuery !== normalizedQuery) {
          console.info(`[RetrievalService] Retrying search with simplified query: ${simplifiedQuery}`);
          candidates = await this.fetchInstantAnswerSnippets(simplifiedQuery, controller.signal);
          if (candidates.length === 0) {
            const wikipediaCandidates = await this.fetchWikipediaSnippets(simplifiedQuery, controller.signal);
            if (wikipediaCandidates.length > 0) {
              console.info('[RetrievalService] Using Wikipedia fallback snippets for simplified query.');
              candidates = dedupeCandidates([...candidates, ...wikipediaCandidates]).slice(0, MAX_SNIPPETS);
            }
          }
          if (candidates.length === 0) {
            candidates = await this.fetchHtmlResultSnippets(simplifiedQuery, controller.signal);
          }
        }
      }

      const results = dedupeCandidates(candidates).slice(0, MAX_SNIPPETS);

      console.info(`[RetrievalService] Snippets returned: ${results.length}`);
      return results;
    } catch (error) {
      const isTimeout =
        (error as { name?: string })?.name === 'AbortError' ||
        String((error as { message?: string })?.message || '').toLowerCase().includes('aborted');

      if (isTimeout) {
        console.warn(`[RetrievalService] Search timeout after ${SEARCH_TIMEOUT_MS}ms.`);
        return [];
      }

      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[RetrievalService] Search failed: ${message}`);
      return [];
    } finally {
      clearTimeout(timeoutHandle);
    }
  }
}
