import { DiscordProfileSchema, type DiscordProfile } from './discord.js';
import { TrophyIdSchema } from './trophies.js';
import { z } from 'zod';
import { FriendStateSchema } from './friends.js';
import { ActivityEntrySchema, InProgressEntrySchema } from './home.js';
import { LogStatusSchema, MediaKindSchema, PreferredKindsSchema } from './media.js';

/**
 * Own-profile summary (`GET /api/v1/me/profile`) and public profile
 * (`GET /api/v1/users/:username/profile`, ADR-0006 phase 3). Badges wait for
 * the v1.x social layer; everything else derives from the subject's account
 * and tracking rows, plus (for the public route) the viewer's relationship
 * to them.
 */

export const FavoriteEntrySchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  kind: MediaKindSchema,
  title: z.string(),
  coverUrl: z.string().nullable(),
  /** 1-based rank within the kind block (insertion order for now). */
  rank: z.number().int().positive(),
});
export type FavoriteEntry = z.infer<typeof FavoriteEntrySchema>;

/**
 * Linkable platforms shown on the profile. `base` composes a URL from a bare
 * handle ('website' takes full URLs only).
 */
export const SOCIAL_PLATFORMS = {
  discord: { label: 'Discord', base: null },
  steam: { label: 'Steam', base: 'https://steamcommunity.com/id/' },
  reddit: { label: 'Reddit', base: 'https://www.reddit.com/user/' },
  website: { label: 'Website', base: null },
  x: { label: 'X', base: 'https://x.com/' },
  instagram: { label: 'Instagram', base: 'https://instagram.com/' },
  bluesky: { label: 'Bluesky', base: 'https://bsky.app/profile/' },
  anilist: { label: 'AniList', base: 'https://anilist.co/user/' },
  myanimelist: { label: 'MyAnimeList', base: 'https://myanimelist.net/profile/' },
  letterboxd: { label: 'Letterboxd', base: 'https://letterboxd.com/' },
} as const;
export type SocialPlatform = keyof typeof SOCIAL_PLATFORMS;
export const SOCIAL_PLATFORM_KEYS = Object.keys(SOCIAL_PLATFORMS) as SocialPlatform[];

export const MANUAL_SOCIAL_KEYS = SOCIAL_PLATFORM_KEYS.filter((key) => key !== 'discord');
const socialUrl = z.url({ protocol: /^https$/ }).max(200);
export const SocialLinksSchema = z.partialRecord(z.enum(MANUAL_SOCIAL_KEYS), socialUrl);
export type SocialLinks = z.infer<typeof SocialLinksSchema>;

export const SteamProfileSchema = z.object({
  steamId: z.string().regex(/^\d{17}$/),
  name: z.string(),
  avatarUrl: z.url({ protocol: /^https$/ }),
});
export type SteamProfile = z.infer<typeof SteamProfileSchema>;
export const SteamStatusSchema = z.object({
  enabled: z.boolean(),
  linked: SteamProfileSchema.extend({ visible: z.boolean() }).nullable(),
});
export function visibleSocialPlatforms(
  links: SocialLinks,
  discord?: DiscordProfile,
  steam?: SteamProfile,
) {
  return SOCIAL_PLATFORM_KEYS.filter((key) =>
    key === 'discord' ? discord : key === 'steam' ? steam || links[key] : links[key],
  );
}

export function normalizeSocialLink(platform: SocialPlatform, input: string): string | null {
  const value = input.trim();
  if (!value) return null;
  if (platform === 'discord') return null;
  if (socialUrl.safeParse(value).success) return value;
  const base = SOCIAL_PLATFORMS[platform].base;
  if (!base) return null;
  const handle = value.replace(platform === 'reddit' ? /^(?:@|\/?u\/)/ : /^@/, '');
  if (!/^[a-zA-Z0-9._-]+$/.test(handle) || handle === '.' || handle === '..') return null;
  if (platform === 'steam' && /^\d{17}$/.test(handle))
    return `https://steamcommunity.com/profiles/${handle}`;
  return socialUrl.safeParse(base + handle).data ?? null;
}

export const ProfileUserSchema = z.object({
  name: z.string(),
  username: z.string(),
  bio: z.string().nullable(),
  image: z.string().nullable(),
  discord: DiscordProfileSchema.optional(),
  steam: SteamProfileSchema.optional(),
  socialLinks: SocialLinksSchema,
  joinedAt: z.iso.datetime(),
});
export type ProfileUser = z.infer<typeof ProfileUserSchema>;

export const ProfileStatsSchema = z.object({
  episodesThisYear: z.number().int().nonnegative(),
  chaptersThisYear: z.number().int().nonnegative(),
  completed: z.number().int().nonnegative(),
  titlesTracked: z.number().int().nonnegative(),
  /** Mean of the subject's media ratings, null while unrated. */
  meanRating: z.number().nullable(),
  dayStreak: z.number().int().nonnegative(),
});
export type ProfileStats = z.infer<typeof ProfileStatsSchema>;

/** How many in-progress titles the profile's RIGHT NOW row carries. */
export const PROFILE_IN_PROGRESS_LIMIT = 3;

/** What the subject tracks, in aggregate. Counts are of tracked titles, not time. */
export const ProfileTasteSchema = z.object({
  /** Largest first; kinds with nothing tracked are left out. */
  kinds: z.array(z.object({ kind: MediaKindSchema, count: z.number().int().positive() })),
  /** The most-tracked genres, largest first. */
  genres: z.array(z.object({ name: z.string(), count: z.number().int().positive() })),
  ratedCount: z.number().int().nonnegative(),
  perfectTens: z.number().int().nonnegative(),
});
export type ProfileTaste = z.infer<typeof ProfileTasteSchema>;

export const PROFILE_BADGE_LIMIT = 5;
export const PROFILE_METRICS = [
  'episodesThisYear',
  'chaptersThisYear',
  'completed',
  'titles',
  'meanRating',
] as const;
export const PROFILE_WIDGETS = [
  ...PROFILE_METRICS,
  'favorites',
  'taste',
  'now',
  'timeline',
  'nebula',
  'recent',
  'friends',
  'social',
  'library',
  'pip',
  'trophies',
] as const;
export const PROFILE_FORMATS = [
  'square',
  'largeSquare',
  'portrait',
  'tall',
  'vertical',
  'landscape',
  'largeLandscape',
  'photo',
  'shortBanner',
  'wideBanner',
  'panorama',
  'banner',
] as const;
export type ProfileFormat = (typeof PROFILE_FORMATS)[number];
export const PROFILE_IMAGE_LIMIT = 4;
export const PROFILE_IMAGE_LENGTH = 180000;
export const PROFILE_COLUMNS = 6;
export const PROFILE_ROWS = 80;
export const PROFILE_WIDTHS = ['small', 'wide', 'half', 'large', 'five', 'full'] as const;
const position = z
  .object({
    x: z
      .int()
      .min(0)
      .max(PROFILE_COLUMNS - 1),
    y: z
      .int()
      .min(0)
      .max(PROFILE_ROWS - 1),
    rows: z.int().min(1).max(6),
  })
  .optional();

const ProfileTileSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.enum([...PROFILE_WIDGETS, 'metrics']),
    width: z.enum(PROFILE_WIDTHS),
    position,
  }),
  z.object({
    kind: z.literal('image'),
    position,
    format: z.enum(PROFILE_FORMATS),
    src: z
      .string()
      .max(PROFILE_IMAGE_LENGTH)
      .regex(/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/),
    alt: z.string().max(120),
  }),
]);
export type ProfileTile = z.infer<typeof ProfileTileSchema>;
export const photoSizes = {
  square: [1, 1],
  landscape: [2, 1],
  portrait: [1, 2],
  banner: [6, 1],
  largeSquare: [2, 2],
  tall: [1, 3],
  vertical: [2, 3],
  largeLandscape: [4, 2],
  photo: [3, 2],
  shortBanner: [3, 1],
  wideBanner: [4, 1],
  panorama: [5, 1],
} as const satisfies Record<ProfileFormat, readonly [number, number]>;

export const widgetLimits = {
  episodesThisYear: [1, 1],
  chaptersThisYear: [1, 1],
  titles: [1, 1],
  completed: [1, 1],
  meanRating: [1, 1],
  social: [1, 2],
  library: [2, 1],
  pip: [2, 2],
  trophies: [3, 2],
  friends: [3, 2],
  taste: [3, 2],
  now: [3, 2],
  favorites: [4, 2],
  timeline: [6, 3],
  recent: [3, 4],
  nebula: [4, 3],
  metrics: [6, 1],
  image: [6, 3],
} as const satisfies Record<ProfileTile['kind'], readonly [number, number]>;
export function profileColumns(tile: ProfileTile) {
  return tile.kind === 'image'
    ? photoSizes[tile.format][0]
    : PROFILE_WIDTHS.indexOf(tile.width) + 1;
}
function validGrid(tiles: ProfileTile[]) {
  // Profiles saved before free placement carry only the order and widths.
  if (tiles.every((tile) => !tile.position)) return true;
  if (tiles.some((tile) => tile.kind === 'metrics')) return false;
  const occupied = new Set<number>();
  for (const tile of tiles) {
    if (!tile.position) return false;
    const { x, y, rows } = tile.position;
    const width = profileColumns(tile);
    if (x + width > PROFILE_COLUMNS || y + rows > PROFILE_ROWS) return false;
    if (tile.kind === 'image' && rows !== photoSizes[tile.format][1]) return false;
    for (let row = y; row < y + rows; row++)
      for (let col = x; col < x + width; col++) {
        const cell = row * PROFILE_COLUMNS + col;
        if (occupied.has(cell)) return false;
        occupied.add(cell);
      }
  }
  return true;
}
export const ProfileLayoutSchema = z
  .object({
    tiles: z
      .array(ProfileTileSchema)
      .min(1)
      .max(PROFILE_WIDGETS.length + PROFILE_IMAGE_LIMIT),
    libraryHidden: z.boolean().optional(),
    metrics: z.array(z.enum(PROFILE_METRICS)).min(1).max(PROFILE_METRICS.length).optional(),
  })
  .refine(({ tiles, metrics }) => {
    const widgets = tiles.filter((tile) => tile.kind !== 'image');
    return (
      validGrid(tiles) &&
      tiles.length - widgets.length <= PROFILE_IMAGE_LIMIT &&
      new Set(widgets.map((tile) => tile.kind)).size === widgets.length &&
      (!metrics || new Set(metrics).size === metrics.length)
    );
  });
export type ProfileLayout = z.infer<typeof ProfileLayoutSchema>;

const ProfileBodyFields = {
  layout: ProfileLayoutSchema.optional(),
  favorites: z.array(FavoriteEntrySchema),
  activity: z.array(ActivityEntrySchema),
  /** Most recently touched first, capped at `PROFILE_IN_PROGRESS_LIMIT`. */
  inProgress: z.array(InProgressEntrySchema),
  /** Uncapped, so the page can say "3 OF 12". */
  inProgressCount: z.number().int().nonnegative(),
  taste: ProfileTasteSchema,
};

export const ProfileSummarySchema = z.object({
  user: ProfileUserSchema.extend({
    preferredKinds: PreferredKindsSchema.nullish(),
    hiddenSocialLinks: SocialLinksSchema.optional(),
  }),
  stats: ProfileStatsSchema.extend({
    friendCount: z.number().int().nonnegative(),
    incomingRequestCount: z.number().int().nonnegative(),
  }),
  /** `favorites` is grouped client-side by kind; ordered by kind then rank. */
  ...ProfileBodyFields,
});
export type ProfileSummary = z.infer<typeof ProfileSummarySchema>;

/**
 * Anonymous-readable (ADR-0006 point 3): nothing here is gated by friend
 * status, `friendState`/`friendCount` are just extra context the viewer sees
 * alongside it. `friendState` is `'none'` for a signed-out visitor.
 */
export const PublicProfileSchema = z.object({
  /**
   * The subject's id. The page is addressed by handle, but every friend
   * mutation is keyed by id (`/me/friends/:userId`), so without this the
   * action button would need a second lookup to resolve the one it just read.
   */
  userId: z.uuid(),
  badges: z.array(TrophyIdSchema).optional(),
  trophySummary: z
    .object({ points: z.int().nonnegative(), unlocked: z.int().nonnegative() })
    .optional(),
  user: ProfileUserSchema,
  stats: ProfileStatsSchema,
  ...ProfileBodyFields,
  friendState: FriendStateSchema,
  friendCount: z.number().int().nonnegative(),
});
export type PublicProfile = z.infer<typeof PublicProfileSchema>;

/** Editable profile fields (`PATCH /api/v1/me/profile`). Username is fixed. */
export const UpdateProfileBodySchema = z
  .object({
    layout: ProfileLayoutSchema.refine(({ tiles }) =>
      tiles.every((tile) => {
        const [width, height] = widgetLimits[tile.kind];
        return profileColumns(tile) <= width && (tile.position?.rows ?? 1) <= height;
      }),
    ),
    name: z.string().trim().min(1).max(80),
    bio: z.string().trim().max(280).nullable(),
    /** Full replacement of the links map (sparse — omit a platform to unlink it). */
    socialLinks: SocialLinksSchema,
    hiddenSocialLinks: SocialLinksSchema,
    preferredKinds: PreferredKindsSchema,
    discordVisible: z.boolean(),
    steamVisible: z.boolean(),
  })
  .partial();
export type UpdateProfileBody = z.infer<typeof UpdateProfileBodySchema>;

/**
 * Confirmation for `DELETE /api/v1/me`.
 *
 * The password, not a typed-out username: deletion is irreversible and cascades
 * every log, check-in, rating, list and friendship the account owns, so what it
 * has to establish is that the person holding the unlocked phone is the account
 * holder — which a username, printed on the screen above the field, does not.
 */
export const DeleteAccountBodySchema = z.object({
  password: z.string().min(1),
});
export type DeleteAccountBody = z.infer<typeof DeleteAccountBodySchema>;

/** `DELETE /api/v1/me`'s reply. There is nothing left to describe. */
export const DeleteAccountResponseSchema = z.object({ deleted: z.literal(true) });
export type DeleteAccountResponse = z.infer<typeof DeleteAccountResponseSchema>;

/** Avatar constraints shared by the upload endpoint and the edit form. */
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const AVATAR_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

export const AvatarResponseSchema = z.object({ image: z.string().nullable() });
export type AvatarResponse = z.infer<typeof AvatarResponseSchema>;

/**
 * The profile nebula (`GET /api/v1/users/:username/graph`): the subject's
 * library as titles linked through shared genres. Genres are hubs rather than
 * title-to-title edges, so the payload grows with titles × genres instead of
 * titles², which is what keeps an imported library of hundreds drawable.
 */
export const PROFILE_GRAPH_TITLE_LIMIT = 600;
export const PROFILE_GRAPH_GENRE_LIMIT = 40;

export const ProfileGraphSchema = z.object({
  /** Genres shared by at least two titles, largest first. */
  genres: z.array(z.object({ name: z.string(), count: z.number().int().positive() })),
  titles: z.array(
    z.object({
      id: z.uuid(),
      slug: z.string(),
      kind: MediaKindSchema,
      title: z.string(),
      status: LogStatusSchema,
      /**
       * When the subject started it (else finished it, else logged it), for the
       * nebula's replay. Null on the watchlist: nothing was watched yet.
       */
      since: z.iso.date().nullable(),
      /** Indexes into `genres`. */
      genres: z.array(z.number().int().nonnegative()),
    }),
  ),
  /** Catalog relations (sequel, adaptation…) between two titles of the library, as `titles` indexes. */
  relations: z.array(z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()])),
  /** Titles in the library before the `PROFILE_GRAPH_TITLE_LIMIT` cap. */
  total: z.number().int().nonnegative(),
});
export type ProfileGraph = z.infer<typeof ProfileGraphSchema>;
