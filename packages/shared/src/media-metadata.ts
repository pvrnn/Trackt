type Metadata = Record<string, unknown>;

const legacySeriesFields = {
  showTags: 'tags',
  showMoods: 'moods',
  showSettings: 'settings',
  showUniverseTypes: 'universeTypes',
  showRecommendations: 'recommendations',
  showPublicationFormats: 'publicationFormats',
  showPacing: 'pacing',
};

export function compactCredits(credits: unknown[]) {
  const seen = new Set<string>();
  const result = [];
  for (const credit of credits) {
    if (!credit || typeof credit !== 'object') continue;
    const { role, name, character } = credit as Metadata;
    if (typeof name !== 'string' || !name.trim() || typeof role !== 'string' || !role.trim())
      continue;
    const item = {
      role: role.trim(),
      name: name.trim(),
      ...(typeof character === 'string' && character.trim() ? { character: character.trim() } : {}),
    };
    const key = JSON.stringify(item);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

/** Season-specific values take precedence over inherited series facts. */
export function normalizeMediaMetadata(metadata: Metadata): Metadata {
  const result = { ...metadata };
  for (const [legacy, field] of Object.entries(legacySeriesFields)) {
    if (!(legacy in result)) continue;
    const inherited = result[legacy];
    delete result[legacy];
    if (Array.isArray(inherited)) {
      const current = result[field];
      result[field] = [...new Set([...(Array.isArray(current) ? current : []), ...inherited])];
    } else if (inherited != null) {
      result[field] ??= inherited;
    }
  }
  if (Array.isArray(result.credits)) result.credits = compactCredits(result.credits);
  return result;
}

const genreAliases = new Map([
  ['sci fi', 'science fiction'],
  ['scifi', 'science fiction'],
  ['sport', 'sports'],
  ['sci fi and fantasy', 'science fiction and fantasy'],
  ['scifi and fantasy', 'science fiction and fantasy'],
]);

export function normalizeGenre(value: string): string {
  const key = value
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[\s-]+/g, ' ')
    .trim();
  return genreAliases.get(key) ?? key;
}

export function normalizeGenres(genres: string[]): string[] {
  return [...new Set(genres.map(normalizeGenre).filter(Boolean))];
}
