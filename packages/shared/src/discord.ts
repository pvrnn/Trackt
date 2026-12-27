import { z } from 'zod';

/** Linking a Discord account to a Trackt account through a one-time `/link` code. */

export const DISCORD_LINK_CODE_TTL_MS = 10 * 60 * 1000;

/** 32 random bytes, base64url. */
export const DiscordLinkCodeSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const DiscordProfileSchema = z.object({
  discordUserId: z.string().regex(/^\d+$/),
  discordUsername: z.string(),
  displayName: z.string().nullable(),
  avatarUrl: z.url(),
});
export type DiscordProfile = z.infer<typeof DiscordProfileSchema>;

export const DiscordConfigSchema = z.object({ enabled: z.boolean() });
export const DiscordVisibilitySchema = z.object({ visible: z.boolean() });

export const DiscordLinkSchema = z.object({
  discordUserId: z.string(),
  discordUsername: z.string(),
  profile: DiscordProfileSchema.optional(),
  visible: z.boolean().optional(),
  canUnlink: z.boolean().optional(),
  linkedAt: z.iso.datetime(),
});
export type DiscordLink = z.infer<typeof DiscordLinkSchema>;

export const DiscordLinkStatusSchema = z.object({ linked: DiscordLinkSchema.nullable() });
export type DiscordLinkStatus = z.infer<typeof DiscordLinkStatusSchema>;

export const DiscordLinkCodeQuerySchema = z.object({ code: DiscordLinkCodeSchema });

/** Who a pending code would link, shown before the user confirms. */
export const DiscordLinkCodePreviewSchema = z.object({
  discordUsername: z.string(),
  expiresAt: z.iso.datetime(),
});
export type DiscordLinkCodePreview = z.infer<typeof DiscordLinkCodePreviewSchema>;

export const LinkDiscordBodySchema = z.object({ code: DiscordLinkCodeSchema });
export type LinkDiscordBody = z.infer<typeof LinkDiscordBodySchema>;

/** Watch parties: a scheduled group viewing of a movie or an episode, run by the Discord bot. */
export const WATCH_PARTY_STATUSES = ['scheduled', 'live', 'ended', 'cancelled'] as const;
export const WatchPartyStatusSchema = z.enum(WATCH_PARTY_STATUSES);
export type WatchPartyStatus = z.infer<typeof WatchPartyStatusSchema>;

export const RSVP_RESPONSES = ['going', 'maybe', 'declined'] as const;
export const RsvpResponseSchema = z.enum(RSVP_RESPONSES);
export type RsvpResponse = z.infer<typeof RsvpResponseSchema>;

export const PartyKindSchema = z.enum(['movie', 'series', 'anime', 'any']);
export const PartyVoteSchema = z.literal([2, 1, -2, 0]);
export const PartyActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('vote'), id: z.uuid(), value: PartyVoteSchema }),
  z.object({ action: z.literal('add'), id: z.uuid() }),
  z.object({ action: z.literal(['finish', 'timer']) }),
]);
export type PartyAction = z.infer<typeof PartyActionSchema>;
export const PartyViewSchema = z.object({
  revision: z.number().int().nonnegative(),
  phase: z.enum(['lobby', 'voting', 'finished', 'launched', 'cancelled']),
  kind: PartyKindSchema,
  scheduledAt: z.iso.datetime(),
  deadline: z.number().nullable(),
  host: z.boolean(),
  participants: z.array(
    z.object({
      name: z.string(),
      avatar: z.string().nullable(),
      linked: z.boolean(),
      host: z.boolean(),
      self: z.boolean(),
    }),
  ),
  voted: z.number(),
  hidden: z.boolean(),
  maxMinutes: z.number().nullable(),
  allowSeen: z.boolean(),
  winner: z.string().nullable(),
  discordUrl: z.string(),
  items: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      slug: z.string(),
      year: z.number().nullable(),
      coverUrl: z.string().nullable(),
      kind: PartyKindSchema,
      minutes: z.number().nullable(),
      genres: z.array(z.string()),
      description: z.string().nullable(),
      manual: z.boolean(),
      commonGenre: z.string().nullable(),
      match: z.number().nullable(),
      mine: PartyVoteSchema,
      totals: z.array(z.number()).nullable(),
    }),
  ),
});
export type GroupPartyView = z.infer<typeof PartyViewSchema>;

export const PartySnapshotSchema = z.union([
  z.object({ phase: z.literal('cancelled'), revision: z.number().int().nonnegative() }),
  PartyViewSchema,
]);
export type PartySnapshot = z.infer<typeof PartySnapshotSchema>;
