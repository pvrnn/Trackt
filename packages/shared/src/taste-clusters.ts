interface Point {
  id: string;
  vector: readonly number[];
}

export function vectorAffinity(
  v: readonly number[],
  pos: readonly number[],
  neg?: readonly number[],
) {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i]! * (pos[i]! - 0.25 * (neg?.[i] ?? 0));
  return n;
}

function center(points: Point[]) {
  const sum = new Array<number>(points[0]!.vector.length).fill(0);
  for (const { vector } of points)
    for (let i = 0; i < sum.length; i++) sum[i] = sum[i]! + vector[i]!;
  const norm = Math.hypot(...sum);
  return norm ? sum.map((x) => x / norm) : points[0]!.vector;
}

export function tasteClusters(points: Point[]) {
  if (!points.length) return [];
  const sorted = points.slice().sort((a, b) => a.id.localeCompare(b.id));
  const k = Math.min(6, Math.max(1, Math.floor(Math.sqrt(sorted.length / 2))));
  let centers = [center(sorted)];
  // Start with the most central sample, then pick the most distant remaining direction.
  if (k > 1) {
    const first = sorted.reduce((a, b) =>
      vectorAffinity(b.vector, centers[0]!) > vectorAffinity(a.vector, centers[0]!) ? b : a,
    );
    centers = [first.vector];
    while (centers.length < k) {
      let next,
        best = 1 - 1e-8;
      for (const x of sorted) {
        const score = Math.max(...centers.map((c) => vectorAffinity(x.vector, c)));
        if (score < best) {
          best = score;
          next = x;
        }
      }
      if (!next) break;
      centers.push(next.vector);
    }
  }
  let previous: string | undefined;
  let groups: Point[][] = [];
  for (let round = 0; round < 25; round++) {
    groups = centers.map(() => []);
    const assignment = sorted
      .map((point) => {
        const scores = centers.map((c) => vectorAffinity(point.vector, c));
        const i = scores.indexOf(Math.max(...scores));
        groups[i]!.push(point);
        return i;
      })
      .join(',');
    groups = groups.filter((g) => g.length);
    centers = groups.map(center);
    if (assignment === previous) break;
    previous = assignment;
  }
  return groups
    .map((group, i) => ({
      vector: centers[i]!,
      size: group.length,
      examples: group
        .sort(
          (a, b) => vectorAffinity(b.vector, centers[i]!) - vectorAffinity(a.vector, centers[i]!),
        )
        .slice(0, 3)
        .map((p) => p.id),
    }))
    .sort((a, b) => b.size - a.size);
}
