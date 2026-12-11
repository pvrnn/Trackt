import { describe, expect, it } from 'vitest';
import type { ProfileGraph } from '@trackt/shared';
import { profileGraphModel } from '../src/profile-graph.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const graph: ProfileGraph = {
  genres: [
    { name: 'action', count: 3 },
    { name: 'drama', count: 2 },
  ],
  titles: [
    {
      id: id(1),
      slug: 'a',
      kind: 'anime',
      title: 'A',
      status: 'completed',
      since: '2024-01-02',
      genres: [0, 1],
    },
    {
      id: id(2),
      slug: 'b',
      kind: 'anime',
      title: 'B',
      status: 'planned',
      since: null,
      genres: [0],
    },
    {
      id: id(3),
      slug: 'c',
      kind: 'movie',
      title: 'C',
      status: 'completed',
      since: null,
      genres: [0, 1],
    },
    {
      id: id(4),
      slug: 'd',
      kind: 'manga',
      title: 'D',
      status: 'in_progress',
      since: null,
      genres: [],
    },
  ],
  relations: [[0, 3]],
  total: 4,
};

describe('profileGraphModel', () => {
  it('links titles to genre hubs and related titles to each other', () => {
    const model = profileGraphModel(graph);
    expect(model.nodes.map((node) => node.id)).toEqual(['g0', 'g1', 't0', 't1', 't2', 't3']);
    expect(model.links).toContainEqual({ source: 't0', target: 't3', type: 'relation' });
    expect(model.links.filter((link) => link.type === 'genre')).toHaveLength(5);
    expect(model.neighbours.get('g0')).toEqual(new Set(['t0', 't1', 't2']));
    expect(model.nodes.find((node) => node.id === 't1')).toMatchObject({ planned: true });
    expect(model.nodes.find((node) => node.id === 't0')).toMatchObject({ since: '2024-01-02' });
  });

  it('drops a hidden kind, then any genre it leaves with a single title', () => {
    const model = profileGraphModel(graph, new Set(['movie']));
    expect(model.nodes.map((node) => node.id)).toEqual(['g0', 't0', 't1', 't3']);
    expect(model.nodes.find((node) => node.id === 't0')).toMatchObject({ weight: 1 });
    expect(model.links.some((link) => link.target === 'g1')).toBe(false);
  });

  it('drops a relation when either end is hidden', () => {
    const model = profileGraphModel(graph, new Set(['manga']));
    expect(model.links.some((link) => link.type === 'relation')).toBe(false);
  });
});
