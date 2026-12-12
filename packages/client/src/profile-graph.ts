import { useQuery } from '@tanstack/react-query';
import { ProfileGraphSchema, type MediaKind, type ProfileGraph } from '@trackt/shared';
import { http } from './runtime.js';

/** Under `['profile']`, so `invalidateTracking` refreshes it after a log change. */
export const profileGraphKey = (username: string) => ['profile', 'graph', username] as const;

export function useProfileGraph(username: string, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: profileGraphKey(username),
    enabled,
    queryFn: async ({ signal }): Promise<ProfileGraph | null> => {
      const response = await http().get(`users/${encodeURIComponent(username)}/graph`, {
        throwHttpErrors: false,
        signal,
      });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`profile graph responded ${response.status}`);
      return ProfileGraphSchema.parse(await response.json());
    },
  });
}

export type GraphNode =
  | { id: string; type: 'genre'; label: string; weight: number }
  | {
      id: string;
      type: 'title';
      label: string;
      weight: number;
      kind: MediaKind;
      slug: string;
      planned: boolean;
      /** ISO date the title enters the replay; null never enters before its end. */
      since: string | null;
    };

export interface GraphLink {
  source: string;
  target: string;
  type: 'genre' | 'relation';
}

export interface GraphModel {
  nodes: GraphNode[];
  links: GraphLink[];
  /** Node id → ids it links to, for the hover highlight. */
  neighbours: Map<string, Set<string>>;
}

/**
 * The drawable graph, with `hiddenKinds` filtered out. A genre left with
 * fewer than two titles links nothing and is dropped with its last link.
 */
export function profileGraphModel(
  graph: ProfileGraph,
  hiddenKinds: ReadonlySet<MediaKind> = new Set(),
): GraphModel {
  const shown = graph.titles.map((title) => !hiddenKinds.has(title.kind));
  const genreCounts = graph.genres.map(() => 0);
  graph.titles.forEach((title, index) => {
    if (shown[index]) for (const genre of title.genres) genreCounts[genre]! += 1;
  });
  const keptGenre = genreCounts.map((count) => count >= 2);

  const nodes: GraphNode[] = [];
  const links: GraphLink[] = [];
  graph.genres.forEach((genre, index) => {
    if (keptGenre[index])
      nodes.push({
        id: `g${index}`,
        type: 'genre',
        label: genre.name,
        weight: genreCounts[index]!,
      });
  });
  graph.titles.forEach((title, index) => {
    if (!shown[index]) return;
    const genres = title.genres.filter((genre) => keptGenre[genre]);
    nodes.push({
      id: `t${index}`,
      type: 'title',
      label: title.title,
      weight: genres.length,
      kind: title.kind,
      slug: title.slug,
      planned: title.status === 'planned',
      since: title.since,
    });
    for (const genre of genres)
      links.push({ source: `t${index}`, target: `g${genre}`, type: 'genre' });
  });
  for (const [a, b] of graph.relations) {
    if (shown[a] && shown[b]) links.push({ source: `t${a}`, target: `t${b}`, type: 'relation' });
  }

  const neighbours = new Map<string, Set<string>>(nodes.map((node) => [node.id, new Set()]));
  for (const link of links) {
    neighbours.get(link.source)!.add(link.target);
    neighbours.get(link.target)!.add(link.source);
  }
  return { nodes, links, neighbours };
}
