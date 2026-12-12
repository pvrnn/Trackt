/**
 * AURA PRISM tokens, ported for React Native (ADR-0008 §5). The second copy of
 * the values in `apps/web/src/styles.css`; `test/theme/tokens.test.ts` parses
 * that file and fails when the two drift, which is why the keys mirror the CSS
 * custom-property names (`--color-on-prism` → `onPrism`).
 */

export const color = {
  ink: '#0e0c10',
  fg: '#f0edf4',
  muted: '#b8b1c4',
  dim: '#948da1',
  faint: '#6a6478',
  pink: '#d96bb0',
  /** Pink lifted for small text and line icons, where #d96bb0 reads too dark. */
  pinkInk: '#e58cc4',
  gold: '#d9a441',
  onPrism: '#14101a',
  kindMovie: '#8b5cf6',
  kindGame: '#3fbf8f',
  kindSeries: '#4a6ee8',
  kindAnime: '#d9a441',
  kindManga: '#e8874a',
  kindWebtoon: '#d96bb0',
} as const;

/**
 * Native-only inks (`Mobile System.dc.html` §08). Text on ink uses only
 * `muted` and `dim`; `faint` is for marks and disabled fills, never words or
 * chevrons. `pinkInk` is pink lifted for text and line icons, where #d96bb0
 * reads too dark at 10–11px.
 */
export const nativeInk = {
  pinkInk: color.pinkInk,
} as const;

/**
 * The ink colours as ready-made text styles, so a screen does not restate
 * `{ color: color.dim }` in its own StyleSheet to say what the palette already
 * says. Used as `[type.eyebrow, text.dim]`.
 */
export const text = {
  fg: { color: color.fg },
  muted: { color: color.muted },
  dim: { color: color.dim },
  faint: { color: color.faint },
  pink: { color: color.pink },
  gold: { color: color.gold },
  onPrism: { color: color.onPrism },
  pinkInk: { color: nativeInk.pinkInk },
} as const;

/** The translucent surfaces — `rgba()`, so outside the drift guard. */
export const surface = {
  glass: 'rgba(255,255,255,0.05)',
  glassWell: 'rgba(255,255,255,0.07)',
  glassBorder: 'rgba(255,255,255,0.10)',
  glassBorderStrong: 'rgba(255,255,255,0.15)',
  divider: 'rgba(255,255,255,0.09)',
  pinkSelected: 'rgba(217,107,176,0.18)',
  pinkRow: 'rgba(217,107,176,0.12)',
  /** The ring the progress card wears (`Mobile Media.dc.html`): pink at 40%. */
  pinkBorder: 'rgba(217,107,176,0.40)',
  /** The stronger pink hairline on a row that is up next: 50%. */
  pinkBorderStrong: 'rgba(217,107,176,0.50)',
  /**
   * The tint a floating control puts over hero art. Ink, not white, and weak
   * enough that the artwork still reads through it.
   */
  scrimGlass: 'rgba(14,12,16,0.32)',
} as const;

/** The opaque surfaces `Mobile System.dc.html` fixes for native only, with no web counterpart. */
export const nativeSurface = {
  /** §05: sheets are solid, "so content behind never fights the text". */
  sheet: '#191520',
  /** The same solid fill on the up-next rows, which sit over the aura. */
  row: '#191520',
  /** §04: the track the left-swipe secondary actions ride on. */
  track: '#12101a',
  /** §05: backdrop behind a sheet, blurred 6px. */
  scrim: 'rgba(8,6,12,0.72)',
} as const;

/** The one signature gradient: primary action, wordmark, hero stats only. */
export const PRISM = [color.gold, color.pink, color.kindMovie] as const;

/** The three aura radials, as fractions of the layer, so `<AuraBackground>` can scale them. */
export const AURA = [
  { color: color.kindMovie, cx: 0.1, cy: -0.1, rx: 1.05, ry: 0.68, opacity: 0.35 },
  { color: color.pink, cx: 1, cy: 0.15, rx: 0.93, ry: 0.62, opacity: 0.28 },
  { color: color.gold, cx: 0.3, cy: 1.15, rx: 0.99, ry: 0.74, opacity: 0.3 },
] as const;

/**
 * Radii. Pills are `999`, not a percentage — RN has no `border-radius: 999px`
 * clamp quirk.
 *
 * **A pill's horizontal padding has to clear its own cap:** the ends are
 * semicircles of half the height, so a label padded by less than that sits
 * inside the curve. A leading icon is the exception and wants less, carrying
 * its own whitespace where a letter ends flush.
 */
export const radius = {
  pill: 999,
  card: 16,
  cardSm: 14,
  cover: 12,
  thumb: 6,
} as const;

/**
 * iOS continuous corners, web's `corner-shape: superellipse(1.3)` here; Android
 * ignores it. Spread into every rounded surface except a `radius.pill`: iOS
 * squashes a capsule's ends, and flares them where it clips a gradient. A
 * corner inside another stays concentric: inner radius = outer − border − inset.
 */
export const smooth = { borderCurve: 'continuous' } as const;

/** The 4px scale the web layout falls on, named rather than inlined. */
export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 40,
} as const;

/** The phone canvas (`Mobile System.dc.html` §01). 44 is a floor, "no exceptions". */
export const layout = {
  gutter: 20,
  sectionGap: 28,
  blockGap: 12,
  touchTarget: 44,
  /** Bar only; the home indicator is whatever `useSafeAreaInsets().bottom` says. */
  tabBarHeight: 64,
} as const;

/**
 * The button ladder (§08): three heights and no others — the one primary
 * action, a secondary or state button, an action inside a row.
 */
export const control = {
  primary: 54,
  secondary: 46,
  inRow: 44,
  /** The visible disc of a close or back button, centred in a 44pt target. */
  disc: 32,
} as const;

/**
 * The width of every ring, rule and divider: one point, what the mockups draw
 * (`inset 0 0 0 1px`). **Not `StyleSheet.hairlineWidth`**, which is 0.33pt at
 * 3x and reads as no edge at all against a 5%-white surface.
 */
export const stroke = 1;

/** The 20pt page gutter as a style, the way every screen actually spells it. */
export const gutter = { paddingHorizontal: layout.gutter } as const;
