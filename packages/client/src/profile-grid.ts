import {
  PROFILE_COLUMNS,
  PROFILE_ROWS,
  PROFILE_METRICS,
  visibleSocialPlatforms,
  type DiscordProfile,
  type SteamProfile,
  type SocialLinks,
  PROFILE_WIDTHS,
  PROFILE_FORMATS,
  widgetLimits,
  type ProfileFormat,
  photoSizes,
  profileColumns,
  type ProfileTile,
  type ProfileLayout,
} from '@trackt/shared';

export type GridTile = ProfileTile & { position: NonNullable<ProfileTile['position']> };
export type ProfileGrid = Omit<ProfileLayout, 'tiles'> & { tiles: GridTile[] };
type Widget = Exclude<ProfileTile['kind'], 'image'>;
function widget(
  kind: Widget,
  x: number,
  y: number,
  width: 1 | 2 | 3 | 4 | 5 | 6,
  rows: number,
): GridTile {
  return { kind, width: PROFILE_WIDTHS[width - 1]!, position: { x, y, rows } };
}

const libraryTile = widget('library', 0, 0, 2, 1);
export const defaultLayout: ProfileGrid = {
  tiles: [
    widget('favorites', 3, 0, 2, 2),
    widget('now', 0, 0, 2, 1),
    widget('social', 2, 0, 1, 1),
    widget('taste', 5, 0, 1, 2),
    widget('nebula', 0, 1, 2, 1),
    widget('meanRating', 2, 1, 1, 1),
    widget('trophies', 0, 2, 3, 1),
    widget('friends', 3, 2, 2, 1),
    widget('episodesThisYear', 5, 2, 1, 1),
    widget('timeline', 0, 3, 4, 2),
    widget('recent', 4, 3, 2, 2),
  ],
};
export const profileLibrary = [
  libraryTile,
  widget('pip', 0, 0, 1, 1),
  ...defaultLayout.tiles,
  widget('chaptersThisYear', 0, 0, 1, 1),
  widget('completed', 0, 0, 1, 1),
  widget('titles', 0, 0, 1, 1),
];

export type TileCorner = 'nw' | 'ne' | 'sw' | 'se';

export function photoFormat(width: number, height: number): ProfileFormat {
  const ratio = width / height;
  if (ratio >= 2.5)
    return PROFILE_FORMATS.find(
      (key) =>
        photoSizes[key][1] === 1 &&
        photoSizes[key][0] === Math.min(PROFILE_COLUMNS, Math.round(ratio)),
    )!;
  if (ratio >= 1.7) return width >= 1280 && height >= 640 ? 'largeLandscape' : 'landscape';
  if (ratio >= 1.24) return 'photo';
  if (ratio >= 0.8) return Math.min(width, height) >= 640 ? 'largeSquare' : 'square';
  if (ratio >= 0.6) return 'vertical';
  return ratio < 0.42 ? 'tall' : 'portrait';
}

// Keep the opposite corner fixed, including when a photo snaps to a supported ratio.
export function resizeTile(tile: GridTile, corner: TileCorner, dx: number, dy: number): GridTile {
  const { x, y, rows } = tile.position;
  const col = profileColumns(tile);
  const left = corner.endsWith('w'),
    top = corner.startsWith('n');
  const [maxWidth, maxHeight] = widgetLimits[tile.kind];
  const roomX = Math.min(maxWidth, left ? x + col : PROFILE_COLUMNS - x);
  const roomY = Math.min(maxHeight, top ? y + rows : PROFILE_ROWS - y);
  let width = Math.max(1, Math.min(roomX, col + (left ? -dx : dx)));
  let height = Math.max(1, Math.min(roomY, rows + (top ? -dy : dy)));
  if (tile.kind === 'favorites' && width === 1 && height === 1) {
    if (col >= 2) width = 2;
    else height = 2;
  }
  let next: ProfileTile;
  if (tile.kind === 'image') {
    let format = tile.format;
    let distance = Infinity;
    for (const key of PROFILE_FORMATS) {
      const [w, h] = photoSizes[key];
      if (w > roomX || h > roomY) continue;
      const d = Math.hypot(w - width, h - height);
      if (d < distance) {
        distance = d;
        format = key;
      }
    }
    [width, height] = photoSizes[format];
    next = { ...tile, format };
  } else next = { ...tile, width: PROFILE_WIDTHS[width - 1]! };
  return placeTile(next, left ? x + col - width : x, top ? y + rows - height : y, height);
}

function overlaps(a: GridTile, b: GridTile) {
  const p = a.position,
    q = b.position;
  return (
    p.x < q.x + profileColumns(b) &&
    q.x < p.x + profileColumns(a) &&
    p.y < q.y + q.rows &&
    q.y < p.y + p.rows
  );
}
export function placeTile(tile: ProfileTile, x: number, y: number, rows?: number): GridTile {
  const [maxWidth, maxRows] = widgetLimits[tile.kind];
  if (tile.kind !== 'image' && profileColumns(tile) > maxWidth)
    tile = { ...tile, width: PROFILE_WIDTHS[maxWidth - 1]! };
  const height =
    tile.kind === 'image'
      ? photoSizes[tile.format][1]
      : Math.min(
          maxRows,
          rows ??
            tile.position?.rows ??
            profileLibrary.find((t) => t.kind === tile.kind)?.position.rows ??
            1,
        );
  return {
    ...tile,
    position: {
      x: Math.min(Math.max(0, x), PROFILE_COLUMNS - profileColumns(tile)),
      y: Math.min(Math.max(0, y), PROFILE_ROWS - height),
      rows: height,
    },
  };
}

function vacant(placed: GridTile[], tile: ProfileTile) {
  const candidate = placeTile(tile, 0, 0);
  for (let y = 0; y <= PROFILE_ROWS - candidate.position.rows; y++) {
    for (let x = 0; x <= PROFILE_COLUMNS - profileColumns(tile); x++) {
      const next = placeTile(candidate, x, y);
      if (placed.every((other) => !overlaps(next, other))) return next;
    }
  }
  return null;
}

export function packGrid(tiles: ProfileTile[]) {
  const packed: GridTile[] = [];
  for (const tile of tiles) {
    const next = vacant(packed, tile);
    if (!next) return null;
    packed.push(next);
  }
  return packed;
}
export function profileGrid(layout?: ProfileLayout, graph = true): ProfileGrid {
  if (!layout)
    return graph
      ? defaultLayout
      : {
          tiles: defaultLayout.tiles.flatMap((tile) =>
            tile.kind === 'nebula'
              ? [widget('chaptersThisYear', 0, 1, 1, 1), widget('completed', 1, 1, 1, 1)]
              : [tile],
          ),
        };
  if (layout.tiles.every((tile): tile is GridTile => !!tile.position))
    return {
      ...layout,
      tiles: layout.tiles.map((tile) => placeTile(tile, tile.position.x, tile.position.y)),
    };
  const migrated: ProfileTile[] = [];
  for (const tile of layout.tiles) {
    if (tile.kind === 'metrics') {
      for (const kind of layout.metrics ?? PROFILE_METRICS) {
        if (!layout.tiles.some((other) => other.kind === kind))
          migrated.push({ kind, width: 'small' });
      }
    } else migrated.push(tile);
  }
  return { tiles: packGrid(migrated) ?? defaultLayout.tiles };
}

// Only displace cards touched by the drop. Prefer the vacated slot for a direct swap.
export function dropTile(tiles: GridTile[], index: number, target: GridTile): GridTile[] | null {
  const origin = tiles[index]?.position;
  const result = tiles.slice();
  result[index] = target;
  const fixed = result.filter((other, i) => i === index || !overlaps(other, target));
  for (const [i, tile] of tiles.entries()) {
    if (i === index || !overlaps(tile, target)) continue;
    const swap = origin && placeTile(tile, origin.x, origin.y);
    const next = swap && !fixed.some((other) => overlaps(swap, other)) ? swap : vacant(fixed, tile);
    if (!next) return null;
    result[i] = next;
    fixed.push(next);
  }
  return result;
}

export function fitSocialTile(
  layout: ProfileGrid,
  links: SocialLinks,
  discord?: DiscordProfile,
  steam?: SteamProfile,
): ProfileGrid {
  const index = layout.tiles.findIndex((tile) => tile.kind === 'social');
  if (index < 0) return layout;
  const rows = visibleSocialPlatforms(links, discord, steam).length > 3 ? 2 : 1;
  const tile = layout.tiles[index]!;
  if (tile.position.rows === rows) return layout;
  const tiles = dropTile(
    layout.tiles,
    index,
    placeTile(tile, tile.position.x, tile.position.y, rows),
  );
  return tiles ? { ...layout, tiles } : layout;
}

export function appendTile(tiles: GridTile[], tile: ProfileTile) {
  const next = vacant(tiles, tile);
  return next ? [...tiles, next] : null;
}

// Older layouts predate the private library shortcut. Respect an explicit removal.
export function ownProfileGrid(layout?: ProfileLayout, graph = true): ProfileGrid {
  const grid = profileGrid(layout, graph);
  if (!layout) {
    return {
      tiles: grid.tiles.flatMap((tile) => {
        switch (tile.kind) {
          case 'now':
            return [widget('library', 0, 0, 1, 1), widget('pip', 1, 0, 1, 1)];
          case 'trophies':
            return [widget('now', 0, 2, 2, 1), widget('trophies', 2, 2, 2, 1)];
          case 'friends':
            return [widget('friends', 4, 2, 1, 1)];
          default:
            return [tile];
        }
      }),
    };
  }
  if (layout.libraryHidden || grid.tiles.some((tile) => tile.kind === 'library')) return grid;
  const tiles =
    appendTile(grid.tiles, libraryTile) ??
    appendTile(grid.tiles, { kind: 'library', width: 'small' });
  return tiles ? { ...grid, tiles } : grid;
}
