import { describe, expect, it } from 'vitest';
import { ProfileLayoutSchema } from '@trackt/shared';
import {
  defaultLayout,
  dropTile,
  placeTile,
  profileGrid,
  appendTile,
  packGrid,
} from '../src/profile-grid.js';

describe('profile board', () => {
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
    const resized = placeTile({ kind: 'favorites', width: 'half' }, 2, 0, 3);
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
