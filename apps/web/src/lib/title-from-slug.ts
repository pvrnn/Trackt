/** "attack-on-titan" → "Attack On Titan": a serviceable SSR title until the query resolves. */
export function titleFromSlug(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}
