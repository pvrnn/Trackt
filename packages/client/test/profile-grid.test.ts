import { describe, expect, it } from 'vitest';
import {
  ProfileLayoutSchema,
  profileColumns,
  photoSizes,
  UpdateProfileBodySchema,
} from '@trackt/shared';
import {
  defaultLayout,
  dropTile,
  resizeTile,
  photoFormat,
  placeTile,
  profileGrid,
  appendTile,
  packGrid,
} from '../src/profile-grid.js';

describe('profile board', () => {
  it('round-trips an optional social links widget through the saved layout', () => {
    const tiles = appendTile(defaultLayout.tiles, { kind: 'social', width: 'wide' });
    const saved = UpdateProfileBodySchema.parse({ layout: { tiles } });
    expect(profileGrid(saved.layout).tiles).toEqual(tiles);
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
