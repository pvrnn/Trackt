/** Group horizontal pixel runs by ink so each colour costs just one SVG path. */
export function pixelArt(rows: string[], palette: Record<string, string>) {
  const width = Math.max(...rows.map((row) => row.length));
  const paths = new Map<string, string>();
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length;) {
      const start = x;
      const ink = row[x++]!;
      while (row[x] === ink) x++;
      if (ink === '.') continue;
      const fill = palette[ink];
      if (!fill) throw new Error('Undefined pixel colour: ' + ink);
      paths.set(fill, (paths.get(fill) ?? '') + `M${start} ${y}h${x - start}v1H${start}z`);
    }
  });
  return { width, height: rows.length, layers: Array.from(paths, ([fill, d]) => ({ fill, d })) };
}
