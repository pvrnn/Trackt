import { z } from 'zod';
import { canonicalSeriesSeasonId } from './canonical-id.js';

export const PrerequisiteQuerySchema = z.object({ ids: z.array(z.uuid()).min(1).max(300) });
export const PrerequisiteGraphSchema = z.record(z.uuid(), z.array(z.uuid()));
export type PrerequisiteGraph = z.infer<typeof PrerequisiteGraphSchema>;

interface Node {
  id: string;
  kind: string;
  season: number | null;
  show: string | null;
  parents: string[];
}

// A self dependency marks incomplete or cyclic data that cannot safely unlock a title.
export async function prerequisiteGraph(ids: string[], load: (ids: string[]) => Promise<Node[]>) {
  const graph: PrerequisiteGraph = {};
  let pending = new Set(ids);
  for (let depth = 0; pending.size && depth < 64; depth++) {
    const nodes = await load([...pending]);
    for (const id of pending) graph[id] = [];
    pending = new Set();
    for (const node of nodes) {
      const parents = new Set(node.parents);
      if (node.season && node.season > 1) {
        if (node.kind === 'series' && node.show) {
          if (node.season > 1000) parents.add(node.id);
          else
            for (let season = 1; season < node.season; season++) {
              parents.add(canonicalSeriesSeasonId(node.show, season));
            }
        } else if (!parents.size) parents.add(node.id);
      }
      graph[node.id] = [...parents];
      for (const parent of parents) if (!(parent in graph)) pending.add(parent);
    }
  }
  for (const id of pending) graph[id] = [id];
  return graph;
}
