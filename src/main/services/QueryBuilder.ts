const MAX_QUERY_WORDS = 8;

const SCREEN_TYPE_ALIASES: Record<string, string[]> = {
  merchant: ['vendor'],
  shop: ['vendor'],
  store: ['vendor'],
  trader: ['vendor']
};

const GENERIC_SCREEN_TOKENS = new Set([
  'dialog',
  'window',
  'screen',
  'fullscreen',
  'windowed',
  'unknown'
]);

function toWords(input: string): string[] {
  return input
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((word) => word.trim())
    .filter(Boolean);
}

function dedupeOrdered(words: string[]): string[] {
  const seen = new Set<string>();
  const output: string[] = [];

  for (const word of words) {
    if (!seen.has(word)) {
      seen.add(word);
      output.push(word);
    }
  }

  return output;
}

function normalizeScreenType(screenType: string): string[] {
  const normalized = screenType.trim().toLowerCase();
  if (!normalized) {
    return [];
  }

  const alias = SCREEN_TYPE_ALIASES[normalized];
  if (alias && alias.length > 0) {
    return dedupeOrdered(alias.map((item) => item.toLowerCase()));
  }

  const words = dedupeOrdered(toWords(normalized));
  return words.filter((word) => !GENERIC_SCREEN_TOKENS.has(word));
}

export function buildQuery(appName: string, entities: string[], screenType: string): string {
  const appWords = dedupeOrdered(toWords(appName));
  const entityWords = dedupeOrdered(entities.flatMap((entity) => toWords(entity)));
  const screenWords = normalizeScreenType(screenType);

  const selected = new Set<string>();

  const takeWords = (words: string[]) => {
    for (const word of words) {
      if (selected.size >= MAX_QUERY_WORDS) {
        break;
      }
      selected.add(word);
    }
  };

  takeWords(entityWords);
  takeWords(appWords);
  takeWords(screenWords);

  const orderedOutput = [
    ...appWords.filter((word) => selected.has(word)),
    ...entityWords.filter((word) => selected.has(word)),
    ...screenWords.filter((word) => selected.has(word))
  ];

  return dedupeOrdered(orderedOutput).join(' ').trim();
}
