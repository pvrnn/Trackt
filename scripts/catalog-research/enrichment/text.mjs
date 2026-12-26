export function cleanText(value) {
  return typeof value === 'string' ? value.normalize('NFKC').replace(/\s+/g, ' ').trim() : '';
}

export function termKey(value) {
  return cleanText(value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function uniqueStrings(values) {
  return [
    ...new Set((values ?? []).filter((value) => typeof value === 'string' && cleanText(value))),
  ].map(cleanText);
}

export function personKey(value) {
  return cleanText(value)
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

export function uniqueNames(values) {
  const names = new Map();
  for (const value of values ?? []) {
    const name = cleanText(value);
    if (!name) continue;
    const key = personKey(name);
    if (!names.has(key)) names.set(key, name);
  }
  return [...names.values()];
}
