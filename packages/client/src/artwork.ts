import type { MediaKind, TrophyId } from '@trackt/shared';
export const kindPaths: Record<MediaKind, string> = {
  movie:
    'M0 1h16v14H0zM2 3v2h2V3zm10 0v2h2V3zM2 7v2h2V7zm10 0v2h2V7zM2 11v2h2v-2zm10 0v2h2v-2zM6 4v8h4V4z',
  series:
    'M4 0h2v2H4zm6 0h2v2h-2zM6 2h4v2h5v1h1v9h-3v2h-2v-2H5v2H3v-2H0V5h1V4h5zM2 6v6h9V6zm11 0v2h1V6z',
  anime: 'M9 0h5v2h-2v2h-2v2h5v2h-2v2h-2v2H9v2H7v2H4v-3h1v-3H1V8h2V6h2V4h2V2h2z',
  manga: 'M0 2h6v1h1v1h2V3h1V2h6v11h-5v1H9v1H7v-1H5v-1H0zm2 2v7h4v1h1V5H5V4zm9 0v1H9v7h1v-1h4V4z',
  webtoon: 'M4 0h8v1h1v14h-1v1H4v-1H3V1h1zM5 2v10h6V2zM7 13h2v1H7z',
  game: 'M2 3h4v1h4V3h4v2h1v3h1v6h-3v-1h-1v-2H4v2H3v1H0V8h1V5h1zm2 2v2H2v1h2v2h1V8h2V7H5V5zm8 1v2h2V6zm-2 2v2h2V8z',
};

const palettes = {
  gold: ['#fff8bc', '#ffcd48', '#f38932', '#a4463b'],
  rose: ['#ffe0ec', '#ff8bbb', '#f1437d', '#972969'],
  ice: ['#d8ffff', '#76dcff', '#4987ed', '#4741b3'],
  mint: ['#deffbb', '#62efbe', '#15af9c', '#20657e'],
  violet: ['#f8deff', '#c69bff', '#8756ee', '#592eb3'],
} as const;

// X gets edge shading, + is a highlight, o is an inset and * is a gold accent.
const sprites = {
  cup: [
    'gold',
    '...XXXXXXXXXX/.XXXXXXXXXXXXXX/X..XXXXXXXXXX..X/X..XX+XXXXXXX..X/X..XX+XXoXXXX..X/.X.XXXXoooXXX.X/..XXXXXXoXXXXX/...XXXXXXXXXX/....XXXXXXXX/.....XXXXXX/.......XX/......XXXX/.......XX/.....XXXXXX/....XXXXXXXX',
  ],
  crown: [
    'gold',
    '........XX/.......XXXX/X......XXXX......X/XX....XXXXXX....XX/XXX..XXXXXXXX..XXX/XXXXXXXXXXXXXXXXXX/XXXXXXX+XX+XXXXXXX/.XXXoXXXooXXXoXXX/.XXXXXXooooXXXXXX/.XXXXXXXooXXXXXXX/..XXXXXXXXXXXXXX/..oooooooooooooo/..XXXXXXXXXXXXXX/..XXXXXXXXXXXXXX',
  ],
  opinionated: [
    'gold',
    '.........XX/.........XX/........XXXX/........XXXX/.......XXXXXX/.......XXXXXX/......XXXXXXXX/XXXXXXXXXXXXXXXXXXXX/X++++++++XXXXXXXXXXX/.XXXXXXXXXXXXXXXXXX/..XXXXXXXXXXXXXXXX/...XXXXXXXXXXXXXX/....XXXXXXXXXX**/....XXXXXXXXXXXX/....XXXXXXXXXXXX/...XXXXXXXXXXXXXX/...XXXXXX..XXXXXX/...XXXX......XXXX/..XXX..........XXX/..X..............X',
  ],
  'first-log': [
    'mint',
    '..XXXXXXXXXXXXXXX/.XXXXXXXXXXXXXXXX/XXoXXXXXXXXXXXXXX/XXoXX++++++++++XX/XXoXXXXXXXXXXXXXX/XXoXXXXXX++XXXXXX/XXoXXXXXX++XXXXXX/XXoXXXX++++++XXXX/XXoXXXX++++++XXXX/XXoXXXXXX++XXXXXX/XXoXXXXXX++XXXXXX/XXoXXXXXXXXXXXXXX/XXoXX++++++++++XX/XXoXXXXXXXXXXXXXX/XXooooooooooooooo/Xo++++++++++***++/Xo++++++++++***++/.XXXXXXXXXXX***XX/............*.*',
  ],
  'curtain-call': [
    'rose',
    'XXXXXXXXXXXXXXXXXXXX/XXXXXXXXXXXXXXXXXXXX/XX++XXX++XX++XXX++XX/XXXXXXXXXXXXXXXXXXXX/XXXXXXXXX..XXXXXXXXX/XXXXXXXX....XXXXXXXX/XXXXXXX......XXXXXXX/XXXXXX........XXXXXX/XXXXX....**....XXXXX/*****....**....*****/*****..******..*****/XXXXX....**....XXXXX/XXXXXX...**...XXXXXX/XXXXXX........XXXXXX/XXXXXXX......XXXXXXX/XXoXXXX......XXXXoXX/XXoXXXXX....XXXXXoXX',
  ],
  curator: [
    'violet',
    '......XXXXXXXXXXXXX/......XXXXXXXXXXXXX/...XXXXXXXXXXXXX.oX/...XXXXXXXXXXXXX.oX/...XXXXXXXXXXXXX.oX/XXXXXXXXXXXXX.oX.oX/XXXXXXXXXXXXX.oX.oX/XX+++++++++XX.oX.oX/XX+++++++++XX.oX.oX/XX+++++++++XX.oX.oX/XX+++++++++XX.oX.oX/XXXXXXXXXXXXX.oX.oX/XXoooooooooXX.oXXXX/XXXXXXXXXXXXX.oX/XXooooooXXXXX.oX/XXXXXXXXXXXXX.oX/XXoooooooooXXXXX/XXXXXXXXXXXXX/XXXXXXXXXXXXX',
  ],
  'plus-one': [
    'ice',
    '....XXXXX/...XXXXXXX/..XX++XXXXX/..X+XXXXXXX/..XXXXXXXXX.....**/..XXXXXXXXX.....**/...XXXXXXX......**/....XXXXX....********/.............********/....XXXXX.......**/..XXXXXXXXX.....**/.XXXXXXXXXXX....**/XX++XXXXXXXXX/X+XXXXXXXXXXXX/XXXXXXXXXXXXXX/XXXXXXXXXXXXXX/XXXXXXXXXXXXXX',
  ],
  'heart-on-sleeve': [
    'rose',
    '..XXXXX......XXXXX/.XXXXXXX....XXXXXXX/XXXXXXXXX..XXXXXXXXX/XX+++XXXXXXXXXXXXXXX/X++XXXXXXXXXXXXXXXXX/X+XXXXXXXXXXXXXXXXXX/XXXXXXXXXXXXXXXXXXXX/XXXXXXXXXXXXXXXXXXXX/.XXXXXXXXXXXXXXXXXX/..XXXXXXXXXXXXXXXX/...XXXXXXXXXXXXXX/....XXXXXXXXXXXX/.....XXXXXXXXXX/......XXXXXXXX/.......XXXXXX/........XXXX/.........XX',
  ],
  archivist: [
    'gold',
    'XXXXXXXXXXXXXXXXXX/XXXXXXXXXXXXXXXXXX/XooooooooooooooooX/XoXXXXXXXXXXXXXXoX/XoXXX++++++XXXXXoX/XoXXXooooooXXXXXoX/XoXXXXXXXXXXXXXXoX/XoXXXXXXXXXXXXXXoX/XooooooooooooooooX/XXXXXXXXXXXXXXXXXX/XooooooooooooooooX/XoXXXXXXXXXXXXXXoX/XoXXX++++++XXXXXoX/XoXXXooooooXXXXXoX/XoXXXXXXXXXXXXXXoX/XoXXXXXXXXXXXXXXoX/XooooooooooooooooX/XXXXXXXXXXXXXXXXXX',
  ],
  regular: [
    'mint',
    '...XX........XX/...XX........XX/XXXXXXXXXXXXXXXXXX/XXXooXXXXXXXXooXXX/XXXXXXXXXXXXXXXXXX/oooooooooooooooooo/X++++++++++++++++X/X++++++++++++++++X/X++++++++++++oo++X/X+++++++++++ooo++X/X++++++++++ooo+++X/X+++oo++++ooo++++X/X+++ooo++ooo+++++X/X++++oooooo++++++X/X+++++oooo+++++++X/X++++++oo++++++++X/X++++++++++++++++X/XXXXXXXXXXXXXXXXXX',
  ],
  explorer: [
    'ice',
    '.......****/.......*oo*/.....XXXXXXXXX/...XXXXXXXXXXXXX/..XXXoooooooooXXX/.XXXoooooooooooXXX/.XXoooooooooo++oXX/XXoooooooooo+++ooXX/XXooooooooo++++ooXX/XXoooooooo++++oooXX/XXooooooo**++ooooXX/XXoooooo++**oooooXX/XXooooo++++ooooooXX/.XXooo++++ooooooXX/.XXoo++++oooooooXX/..XXo+++oooooooXX/...XX++oooooooXX/....XXXXXXXXXXX/......XXXXXXX',
  ],
  critic: [
    'rose',
    '.XXXXXXXXXXXXXXXXX/XXXXXXXXXXXXXXXXXXX/XX+++++++++++++++XX/XX+++++++++++++++XX/XX++++oo+++++oo++XX/XX+++oo+++++oo+++XX/XX++ooo++++ooo+++XX/XX++ooo++++ooo+++XX/XX+++++++++++++++XX/XX+++++++++++++++XX/XXXXXXXXXXXXXXXXXXX/.XXXXXXXXXXXXXXXXX/....XXXXX/....XXXX/....XXX/....XX',
  ],
  century: [
    'ice',
    '..XXXXXXXXXXXXXXXXXX/.XXXXXXXXXXXXXXXXXXXX/XXXXXXXXXXXXXXXXXXXXXX/XXooooooooooooooooooXX/XXoo++oo+++++o+++++oXX/XXo+++oo+++++o+++++oXX/XXoo++oo++o++o++o++oXX/XXoo++oo++o++o++o++oXX/XXoo++oo++o++o++o++oXX/XXo++++o+++++o+++++oXX/XXo++++o+++++o+++++oXX/XXooooooooooooooooooXX/XXXXXXXXXXXXXXXXXXXXXX/.XXXXXXXXXXXXXXXXXXXX/..XXXXXXXXXXXXXXXXXX',
  ],
  'day-one': [
    'gold',
    '.........XX/.........XX/...XX..........XX/....XX...XX...XX/.......XXXXXX/......XXXXXXXX/.....XX++XXXXXX/....XX++XXXXXXXX/....XX+XXXXXXXXX/XX..XXXXXXXXXXXX..XX/XX..XXXXXXXXXXXX..XX/....XXXXXXXXXXXX/....XXXXXXXXXXXX/.....XXXXXXXXXX/......XXXXXXXX/.......XXXXXX/....XX...XX...XX/...XX..........XX/.........XX/.........XX',
  ],
  'inner-circle': [
    'violet',
    '........XXXX/.......XXXXXX/.......XXXXXX/..XXX..XXXXXX..XXX/.XXXXX..XXXX..XXXXX/.XXXXX........XXXXX/.XXXXX..XXXX..XXXXX/..XXX..XXXXXX..XXX/......XXXXXXXX/.XXX.XXXXXXXXXX.XXX/XXXX.XXXXXXXXXX.XXXX/XXXX.XXXXXXXXXX.XXXX/XXXX.XXXXXXXXXX.XXXX/XXXX.XXXXXXXXXX.XXXX/.....XXXXXXXXXX',
  ],
  'binge-engine': [
    'gold',
    '........XXXXXXXX/.......XXXXXXXX/......XXXXXXXX/.....XXXXXXXX/....XXXXXXXX/...XXXXXXXX/..XXXXXXXX/.XXXXXXXXXXXXXXX/XXXXXXXXXXXXXXXX/.......XXXXXXXX/.......XXXXXXX/......XXXXXXX/.....XXXXXXX/.....XXXXXX/....XXXXXX/...XXXXXX/...XXXXX/..XXXXX/..XXXX/.XXX/.XX',
  ],
  'long-haul': [
    'mint',
    '........XX/.......XXXX/......XX++XX/.....XXX++XXX/.....XXX++XXX/.....XXX++XXX/.....XXX++XXX/.....XXX++XXX/.....XXX++XXX/.....XXX++XXX/.....XXX++XXX/**...XXX++XXX...**/****.XXX++XXX.****/.*******oo*******/..*****o++o*****/.......****/.......XooX/.......XXXX/.......XooX/.......XXXX/......******/......****',
  ],
  completionist: [
    'gold',
    '........XX/......XXXXXX/...XXXXXXXXXXXX/XXXXXXXXXXXXXXXXXX/XXooooooXXooooooXX/XXoXXXXXXXXXXXXoXX/XXoXXXXXXXXXX++oXX/XXoXXXXXXXXX+++oXX/XXoXXX+XXXX+++XoXX/XXoXX+++XX+++XXoXX/.XXoXX++++++XXoXX/.XXoXXX++++XXXoXX/..XXoXXX++XXXoXX/..XXXoXXXXXXoXXX/...XXXooooooXXX/....XXXXXXXXXX/......XXXXXX/........XX',
  ],
  'thousand-nights': [
    'violet',
    '.......XXXXX/.....XXXXX/...XXXXXX/..XXXXXX.......**/.XX++XX........**/.X++XXX......******/XX+XXX.........**/XXXXXX.........**/XXXXXX/XXXXXXX/XXXXXXX/XXXXXXXX..........X/.XXXXXXXX.......XX/.XXXXXXXXXX...XXXX/..XXXXXXXXXXXXXXX/...XXXXXXXXXXXXX/.....XXXXXXXXX/.......XXXXX',
  ],
  polyglot: [
    'violet',
    '....XXXXXXXXXXXX/...XX++XXXX++XXXX/..XX++XX++XX++XXXX/.XX++XX++++XX++XXXX/XX++XX++++++XX++XXXX/XXXXXXXXXXXXXXXXXXXX/ooooooXXXXXXoooooooo/.XXXXoXXXXXXoXXXXXX/..XXXXoXXXXoXXXXXX/...XXXoXXXXoXXXXX/....XXXoXXoXXXXX/.....XXoXXoXXXX/......XXooXXXX/.......XXXXXX/........XXXX/.........XX',
  ],
  'living-archive': [
    'rose',
    '.........XX/.......XXXXXX/.....XXXXXXXXXX/...XXXXXX**XXXXXX/.XXXXXXX****XXXXXXX/XXXXXXXXX**XXXXXXXXX/XXXXXXXXXXXXXXXXXXXX/.oooooooooooooooooo/..XXX..XXXXXX..XXX/..XXX..XXooXX..XXX/..XXX..XXooXX..XXX/..XXX..XXooXX..XXX/..XXX..XXooXX..XXX/..XXX..XXooXX..XXX/.XXXXXXXXXXXXXXXXXX/.XXXXXXXXXXXXXXXXXX/XXXXXXXXXXXXXXXXXXXX/XXXXXXXXXXXXXXXXXXXX',
  ],
  'box-office': [
    'rose',
    '..............XXXX/..........XX+++XXX/......XX+++XXXX++X/..XX+++XXXX+++/+++XXXX+++/XXX+++/XX/XXX+++XXX+++XXX+++/XX+++XXX+++XXX+++X/X+++XXX+++XXX+++XX/XXXXXXXXXXXXXXXXXX/XXooooooooooooooXX/XXooooo++oooooooXX/XXooooo++++oooooXX/XXooooo++++++oooXX/XXooooo++++oooooXX/XXooooo++oooooooXX/XXooooooooooooooXX/XXXXXXXXXXXXXXXXXX/XXXXXXXXXXXXXXXXXX',
  ],
  finale: [
    'ice',
    '.....XX......XX/......XX....XX/.......XX..XX/........XXXX/.XXXXXXXXXXXXXXXXXX/XXXXXXXXXXXXXXXXXXXX/XXoooooooooooooXXXXX/XXo+++++++++++oXXoXX/XXo+++++++++++oXXXXX/XXo+++++++++++oXXoXX/XXo+++++++++++oXXXXX/XXo+++++++++++oXXXXX/XXo+++++++++++oXoooX/XXoooooooooooooXXXXX/XXXXXXXXXXXXXXXXXXXX/.XXXXXXXXXXXXXXXXXX/...XX..........XX/..XX............XX',
  ],
  opening: [
    'gold',
    '..............XXXX/..........XXXXXXXX/......XXXXXXXXXXXX/.....XXXXXXXXXXXXX/.....XXXXXXXXXXXXX/.....XXXX.....XXXX/.....XXX.......XXX/.....XXX.......XXX/.....XXX.......XXX/.....XXX.......XXX/.....XXX....XXXXXX/.....XXX...XXXXXXX/.....XXX..XXXXXXXX/..XXXXXX..XXXXXXXX/.XXXXXXX...XXXXXX/XXXXXXXX....XXXX/XXXXXXXX/.XXXXXX/..XXXX',
  ],
  ink: [
    'violet',
    '...............XXXX/............XXXXXXX/..........XXXXXXXXX/.........XXXXXX++XX/........XXXXXX++XXX/.......XXXXXX++XXX/......XXXXXX++XXXX/.....XXXXXX++XXXX/....XXXXXX++XXXX/....XXXXX++XXX/....XXXX++XX/...XXXX++XX/...XXX++XX/...XX++XX/...X++XX/...++XX/..++X/.XX/XX',
  ],
  scroll: [
    'mint',
    '.XXXXXXXXXX/XXXXXXXXXXXX/XX+++oo+++XX/XX++++++++XX/XX++++++++XX/XX++++++++XX/XX++++++++XX/XX+++oo+++XX/XX+++oo+++XX/XX+++oo+++XX/XX+oooooo+XX/XX++oooo++XX/XX+++oo+++XX/XX++++++++XX/XX++++++++XX/XX++++++++XX/XXXXXXXXXXXX/XXXXX++XXXXX/XXXXXXXXXXXX/.XXXXXXXXXX',
  ],
  credits: [
    'mint',
    '...XXXX......XXXX/..XXXXXXXXXXXXXXXX/.XXXXXXXXXXXXXXXXXX/.XXXXXXXXXXXXXXXXXX/.XXXooXXXXXXXX**XXX/XXXXooXXXXXXXX**XXXX/XXooooooXXX++XXXXXXX/XXooooooXXX++XXXXXXX/XXXXooXXXXXXXXXXXXXX/XXXXooXXXXXXXXXXXXXX/XXXXXXX......XXXXXXX/XXXXXX........XXXXXX/.XXXX..........XXXX/.XXX............XXX',
  ],
  vault: [
    'gold',
    '....XXXXXXXXXXXX/..XXXXXXXXXXXXXXXX/.XXXXXXXXXXXXXXXXXX/.XXooXXXXXXXXXXooXX/XXXooXXXXXXXXXXooXXX/XXXooXXXXXXXXXXooXXX/XXXXXXXXXXXXXXXXXXXX/XXXXXXXooooooXXXXXXX/oooooooX++++Xooooooo/XXXXXXX++oo++XXXXXXX/XXXooXX++oo++XXooXXX/XXXooXXooooooXXooXXX/XXXooXXXXXXXXXXooXXX/XXXooXXXXXXXXXXooXXX/XXXXXXXXXXXXXXXXXXXX/XXXXXXXXXXXXXXXXXXXX',
  ],
  mixtape: [
    'rose',
    'XXXXXXXXXXXXXXXXXXXX/XXXXXXXXXXXXXXXXXXXX/XX++++++++++++++++XX/XX++++++++++++++++XX/XX++oooooooooooo++XX/XX+ooo++oooo++ooo+XX/XX+oo++++oo++++oo+XX/XX+ooo++oooo++ooo+XX/XX++oooooooooooo++XX/XX++++++++++++++++XX/XXXXXXXXXXXXXXXXXXXX/XXXXXooooooooooXXXXX/XXXXooooooooooooXXXX/XXXooo++oooo++oooXXX/XXXooooooooooooooXXX',
  ],
  jury: [
    'gold',
    '........XX/.......XXXX/.......XXXX/..XXXXXXXXXXXXXX/.XXXXXXXXXXXXXXXX/...X....XX....X/..X.X...XX...X.X/.X...X..XX..X...X/X.....X.XX.X.....X/XXXXXXX.XX.XXXXXXX/.XXXXX..XX..XXXXX/..XXX...XX...XXX/........XX/........XX/.......XXXX/.....XXXXXXXX/....XXXXXXXXXX',
  ],
  party: [
    'ice',
    '...XX..........XX/....XX........XX/.....XX......XX/....XXXXXXXXXXXX/...XXXXXXXXXXXXXX/..XXXXXXXXXXXXXXXX/.XXXXXXXXXXXXXXXXXX/XXXXXXXXXXXXXXXXXXXX/XXXXoooXXXXXXoooXXXX/XXXXoooXXXXXXoooXXXX/XXXXXXXXXXXXXXXXXXXX/XX.XXXXXXXXXXXXXX.XX/XX.XX..........XX.XX/XX.XX..........XX.XX/.....XXXX..XXXX',
  ],
  portal: [
    'violet',
    '......XXXXXX/....XXXXXXXXXX/...XXXooooooXXX/..XXXoo++++ooXXX/.XXXo++XXXX++oXXX/.XXo++XXXXXX++oXX/XXoo+XXooooXX+ooXX/XXo+XXooXXooXX+oXX/XXo+XXoXXXXoXX+oXX/XXo+XXoXXXXoXX+oXX/XXo+XXooXXooXX+oXX/XXoo+XXooooXX+ooXX/.XXo++XXXXXX++oXX/.XXXo++XXXX++oXXX/..XXXoo++++ooXXX/...XXXooooooXXX/....XXXXXXXXXX/......XXXXXX',
  ],
} satisfies Record<TrophyId | 'cup' | 'crown', [keyof typeof palettes, string]> &
  Record<string, [keyof typeof palettes, string]>;

function draw([color, pattern]: (typeof sprites)[keyof typeof sprites]) {
  const rows = pattern.split('/');
  const width = Math.max(...rows.map((row) => row.length));
  const size = Math.max(width, rows.length) + 2;
  const colors = [...palettes[color], '#24142e', '#ffca57'];
  const paths = colors.map(() => '');
  const solid = (x: number, y: number) => rows[y]?.[x] && rows[y]?.[x] !== '.';
  function shade(x: number, y: number) {
    const pixel = rows[y]?.[x];
    if (!solid(x, y))
      return solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1) ? 4 : -1;
    if (pixel === 'o') return 4;
    if (pixel === '*') return 5;
    if (pixel === '+' || !solid(x, y - 1)) return 0;
    if (!solid(x, y + 1)) return 3;
    return !solid(x + 1, y) || y > rows.length * 0.55 ? 2 : 1;
  }
  for (let y = -1; y <= rows.length; y++) {
    for (let x = -1; x <= width;) {
      const start = x;
      const tone = shade(x++, y);
      while (x <= width && shade(x, y) === tone) x++;
      if (tone >= 0) paths[tone] += `M${start} ${y}h${x - start}v1H${start}z`;
    }
  }
  return {
    viewBox: `${(width - size) / 2} ${(rows.length - size) / 2} ${size} ${size}`,
    layers: paths.flatMap((d, i) => (d ? [{ d, fill: colors[i]! }] : [])),
  };
}

export type BadgeId = keyof typeof sprites;
export const badgeArtwork = Object.fromEntries(
  Object.entries(sprites).map(([id, sprite]) => [id, draw(sprite)]),
) as Record<BadgeId, ReturnType<typeof draw>>;
