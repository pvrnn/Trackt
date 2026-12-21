import { describe, expect, it } from 'vitest';
import {
  ProfileLayoutSchema,
  profileColumns,
  photoSizes,
  UpdateProfileBodySchema,
} from '@trackt/shared';
import {
  defaultLayout,
  ownProfileGrid,
  dropTile,
  resizeTile,
  photoFormat,
  placeTile,
  profileGrid,
  appendTile,
  packGrid,
  fitSocialTile,
} from '../src/profile-grid.js';

describe('profile board', () => {
  it.each([true, false])(
    'keeps social and the private library at the top of new boards (graph %s)',
    (graph) => {
      const own = ownProfileGrid(undefined, graph);
      const visitor = profileGrid(undefined, graph);
      expect(visitor.tiles.some((tile) => tile.kind === 'library')).toBe(false);
      for (const layout of [own, visitor]) {
        expect(UpdateProfileBodySchema.safeParse({ layout }).success).toBe(true);
        expect(layout.tiles.find((tile) => tile.kind === 'social')?.position).toMatchObject({
          x: 2,
          y: 0,
        });
      }
      expect(own.tiles.find((tile) => tile.kind === 'pip')?.position).toMatchObject({ x: 1, y: 0 });
      expect(own.tiles.find((tile) => tile.kind === 'library')?.position).toMatchObject({
        x: 0,
        y: 0,
      });
    },
  );

  it.each([true, false])(
    'adds the private library without moving existing widgets (graph %s)',
    (graph) => {
      const older = profileGrid(undefined, graph);
      const own = ownProfileGrid(older, graph);
      expect(own.tiles.slice(0, -1)).toEqual(older.tiles);
      const tile = own.tiles.at(-1)!;
      expect(tile.kind).toBe('library');
      expect(profileColumns(tile)).toBe(2);
      expect(profileColumns(resizeTile(tile, 'se', 4, 4))).toBe(2);
      const saved = UpdateProfileBodySchema.parse({ layout: own }).layout;
      expect(ownProfileGrid(saved, graph).tiles).toEqual(own.tiles);
      expect(ownProfileGrid({ ...older, libraryHidden: true }, graph).tiles).toEqual(older.tiles);
    },
  );

  it('keeps Pip optional on customised boards and saves its resized position', () => {
    const original = ownProfileGrid();
    const without = original.tiles.filter((tile) => tile.kind !== 'pip');
    expect(ownProfileGrid({ tiles: without }).tiles).toEqual(without);
    const tiles = appendTile(without, { kind: 'pip', width: 'wide' })!;
    const expanded = resizeTile(tiles.at(-1)!, 'se', 3, 3);
    expect(profileColumns(expanded)).toBe(2);
    expect(expanded.position.rows).toBe(2);
    tiles[tiles.length - 1] = expanded;
    const saved = UpdateProfileBodySchema.parse({ layout: { tiles } }).layout;
    expect(ownProfileGrid(saved).tiles).toEqual(tiles);
  });

  it('round-trips an optional social links widget through the saved layout', () => {
    const tiles = appendTile(
      defaultLayout.tiles.filter((tile) => tile.kind !== 'social'),
      { kind: 'social', width: 'wide' },
    );
    const saved = UpdateProfileBodySchema.parse({ layout: { tiles } });
    expect(profileGrid(saved.layout).tiles).toEqual(tiles);
    const social = profileGrid(saved.layout).tiles.find((tile) => tile.kind === 'social')!;
    expect(profileColumns(social)).toBe(1);
    expect(social.position.rows).toBe(1);
  });
  it('fits the social tile to its visible links, including a connected Discord profile', () => {
    const layout = ownProfileGrid();
    const three = {
      steam: 'https://steamcommunity.com/id/paul',
      reddit: 'https://www.reddit.com/user/paul',
      bluesky: 'https://bsky.app/profile/paul',
    };
    const four = { ...three, x: 'https://x.com/paul' };
    expect(fitSocialTile(layout, three)).toBe(layout);
    const grown = fitSocialTile(layout, four);
    const social = grown.tiles.find((tile) => tile.kind === 'social')!;
    expect(profileColumns(social)).toBe(1);
    expect(social.position.rows).toBe(2);
    expect(UpdateProfileBodySchema.safeParse({ layout: grown }).success).toBe(true);
    expect(
      fitSocialTile(grown, three).tiles.find((tile) => tile.kind === 'social')!.position.rows,
    ).toBe(1);
    const withDiscord = fitSocialTile(layout, three, {
      discordUserId: '123',
      discordUsername: 'paul',
      displayName: 'Paul',
      avatarUrl: 'https://example.com/avatar.png',
    });
    expect(withDiscord.tiles.find((tile) => tile.kind === 'social')!.position.rows).toBe(2);
  });
  it.each([
    ['nw', -1, -1, 2, 1],
    ['ne', 1, -1, 3, 1],
    ['sw', -1, 1, 2, 2],
    ['se', 1, 1, 3, 2],
  ] as const)('resizes from %s while anchoring the opposite corner', (corner, dx, dy, x, y) => {
    const tile = placeTile({ kind: 'friends', width: 'small' }, 3, 2, 1);
    const result = resizeTile(tile, corner, dx, dy);
    expect(result.position).toEqual({ x, y, rows: 2 });
    expect(profileColumns(result)).toBe(2);
  });
  it('keeps at least two cells for favourites while preserving the opposite corner', () => {
    const square = placeTile({ kind: 'favorites', width: 'wide' }, 3, 1, 2);
    const horizontal = resizeTile(square, 'nw', 1, 1);
    expect(horizontal).toMatchObject({ width: 'wide', position: { x: 3, y: 2, rows: 1 } });
    const vertical = resizeTile(square, 'se', -1, 0);
    expect(vertical).toMatchObject({ width: 'small', position: { x: 3, y: 1, rows: 2 } });
    expect(resizeTile(vertical, 'nw', 0, 1)).toEqual(vertical);
  });
  it('expands inward at the right boundary without exceeding widget limits', () => {
    const tile = placeTile({ kind: 'trophies', width: 'small' }, 5, 4, 1);
    const resized = resizeTile(tile, 'nw', -8, -4);
    expect(resized.position).toEqual({ x: 3, y: 3, rows: 2 });
    expect(profileColumns(resized)).toBe(3);
    expect(resizeTile(tile, 'se', 5, 0)).toEqual(tile);
  });
  it('normalizes previously saved oversize stats without losing the rest of the board', () => {
    const layout = {
      tiles: [
        { kind: 'meanRating', width: 'wide', position: { x: 1, y: 2, rows: 3 } },
        { kind: 'friends', width: 'small', position: { x: 5, y: 1, rows: 1 } },
      ],
    } as const;
    const grid = profileGrid(ProfileLayoutSchema.parse(layout));
    expect(UpdateProfileBodySchema.safeParse({ layout }).success).toBe(false);
    expect(resizeTile(grid.tiles[0]!, 'se', 2, 2)).toMatchObject({
      width: 'small',
      position: { x: 1, y: 2, rows: 1 },
    });
    expect(grid.tiles[1]).toEqual(layout.tiles[1]);
  });
  it.each([
    [512, 512, 1, 1],
    [1024, 1024, 2, 2],
    [800, 450, 2, 1],
    [1920, 1080, 4, 2],
    [640, 1100, 1, 2],
    [1200, 1800, 2, 3],
    [1500, 500, 3, 1],
    [1600, 400, 4, 1],
    [2000, 200, 6, 1],
  ])('sizes a %i by %i upload from its source dimensions', (w, h, cols, rows) => {
    expect(photoSizes[photoFormat(w, h)]).toEqual([cols, rows]);
  });
  it('resizes a square image from the left without moving its right edge', () => {
    const tile = placeTile(
      { kind: 'image', src: 'data:image/jpeg;base64,/9j/AAAA', alt: '', format: 'square' },
      5,
      1,
    );
    const result = resizeTile(tile, 'sw', -1, 1);
    expect(result).toMatchObject({ format: 'largeSquare', position: { x: 4, y: 1, rows: 2 } });
    expect(UpdateProfileBodySchema.safeParse({ layout: { tiles: [result] } }).success).toBe(true);
  });

  it('fills the space with independent metrics when Nebula is disabled', () => {
    const board = profileGrid(undefined, false);
    expect(board.tiles.map((tile) => tile.kind)).not.toContain('nebula');
    expect(board.tiles.map((tile) => tile.kind)).toContain('chaptersThisYear');
    expect(ProfileLayoutSchema.safeParse(board).success).toBe(true);
  });
  it('exchanges equal cards without moving neighbours', () => {
    const { tiles } = defaultLayout;
    const a = tiles.findIndex((tile) => tile.kind === 'episodesThisYear');
    const b = tiles.findIndex((tile) => tile.kind === 'meanRating');
    const { x, y } = tiles[b]!.position;
    const moved = dropTile(tiles, a, placeTile(tiles[a]!, x, y))!;
    expect(moved[a]!.position).toEqual(tiles[b]!.position);
    expect(moved[b]!.position).toEqual(tiles[a]!.position);
    expect(moved.filter((_, i) => i !== a && i !== b)).toEqual(
      tiles.filter((_, i) => i !== a && i !== b),
    );
  });
  it('keeps the chosen position through a resize that displaces several cards and a JSON round trip', () => {
    const { tiles } = defaultLayout;
    const resized = placeTile({ kind: 'favorites', width: 'half' }, 2, 0, 2);
    const moved = dropTile(tiles, 0, resized)!;
    expect(moved.map((t) => t.kind)).toEqual(tiles.map((t) => t.kind));
    const saved = ProfileLayoutSchema.parse(JSON.parse(JSON.stringify({ tiles: moved })));
    expect(profileGrid(saved).tiles[0]).toEqual(resized);
    expect(ProfileLayoutSchema.safeParse({ tiles: packGrid([...moved].reverse()) }).success).toBe(
      true,
    );
  });
  it('keeps gaps for manual placement and fills them when adding a matching block', () => {
    const one = placeTile({ kind: 'now', width: 'wide' }, 1, 0, 1);
    const added = appendTile([one], { kind: 'titles', width: 'small' })!;
    expect(added[0]).toEqual(one);
    expect(added[1]!.position).toEqual({ x: 0, y: 0, rows: 1 });
  });
  it('converts an old statistics strip to just its chosen individual widgets', () => {
    const layout = profileGrid({
      metrics: ['meanRating', 'completed'],
      tiles: [
        { kind: 'metrics', width: 'full' },
        { kind: 'friends', width: 'small' },
      ],
    });
    expect(layout.tiles.map((tile) => tile.kind)).toEqual(['meanRating', 'completed', 'friends']);
    expect(ProfileLayoutSchema.safeParse(layout).success).toBe(true);
  });
});
