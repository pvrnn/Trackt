import { inArray } from 'drizzle-orm';
import {
  buildProviderMediaRow,
  canViewMedia,
  insertNewProviderMedia,
  media,
  type Db,
} from '@trackt/db';
import { fetchCatalogPickItems, type Picks, type SearchResult } from '@trackt/shared';

// Cache the reserve as catalog cards. Only displayed titles need a real instance slug.
export async function materializePicks(
  db: Db,
  url: string,
  picks: Picks,
  timeoutMs: number,
): Promise<Picks> {
  const cards = [...picks.shelves.flatMap((s) => s.items), ...(picks.preview ?? [])];
  const kinds = new Map(cards.map((x) => [x.id, x.kind]));
  if (!kinds.size) return picks;
  const existing = await db
    .select({
      id: media.id,
      slug: media.slug,
      kind: media.kind,
      moderation: media.moderation,
      deletedAt: media.deletedAt,
    })
    .from(media)
    .where(inArray(media.id, [...kinds.keys()]));
  const found = new Map(existing.map((x) => [x.id, x]));
  const missing = [...kinds.keys()].filter((id) => !found.has(id));
  for (let i = 0; i < missing.length; i += 300) {
    const works = await fetchCatalogPickItems(
      url,
      missing.slice(i, i + 300),
      Math.max(5000, timeoutMs),
    );
    const rows = await insertNewProviderMedia(
      db,
      works.filter((x) => x.kind === kinds.get(x.id)).map(buildProviderMediaRow),
    );
    for (const row of rows) found.set(row.id, row);
  }
  const resolve = (items: SearchResult[]) =>
    items.flatMap((item) => {
      const row = found.get(item.id);
      return row && row.kind === item.kind && canViewMedia(row)
        ? [{ ...item, slug: row.slug }]
        : [];
    });
  return {
    chatEnabled: picks.chatEnabled,
    preview: resolve(picks.preview ?? []),
    shelves: picks.shelves
      .map((s) => ({ ...s, items: resolve(s.items) }))
      .filter((s) => s.items.length),
  };
}
