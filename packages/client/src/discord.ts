import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DiscordConfigSchema,
  DiscordLinkCodePreviewSchema,
  DiscordLinkStatusSchema,
  type DiscordLinkCodePreview,
  type DiscordLinkStatus,
} from '@trackt/shared';
import { toError } from './http.js';
import { http, useIsAuthed } from './runtime.js';

/** Discord account linking: the redeem half of the bot's `/link` handshake. */

export const discordLinkKey = ['discord-link'] as const;

export function useDiscordEnabled() {
  const { data } = useQuery({
    queryKey: ['discord-config'],
    retry: false,
    staleTime: 0,
    queryFn: async () => DiscordConfigSchema.parse(await http().get('discord/config').json()),
  });
  return data?.enabled ?? false;
}

export function useDiscordVisibility() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (visible: boolean) =>
      DiscordLinkStatusSchema.parse(await http().patch('me/discord', { json: { visible } }).json()),
    onSuccess: async (status) => {
      client.setQueryData(discordLinkKey, status);
      await Promise.all(
        ['profile', 'public-profile'].map((key) => client.invalidateQueries({ queryKey: [key] })),
      );
    },
  });
}

export function useDiscordLink() {
  const isAuthed = useIsAuthed();
  return useQuery({
    queryKey: discordLinkKey,
    enabled: isAuthed,
    queryFn: async (): Promise<DiscordLinkStatus> => {
      try {
        return DiscordLinkStatusSchema.parse(await http().get('me/discord').json());
      } catch (error) {
        throw await toError(error, 'discord link');
      }
    },
  });
}

/** Who a `/link` code belongs to; `null` once it is used up or expired. */
export function useDiscordLinkCode(code: string | undefined) {
  const isAuthed = useIsAuthed();
  return useQuery({
    queryKey: ['discord-link-code', code],
    enabled: isAuthed && !!code,
    retry: false,
    queryFn: async (): Promise<DiscordLinkCodePreview | null> => {
      const response = await http().get('me/discord/link-code', {
        searchParams: { code: code ?? '' },
        throwHttpErrors: false,
      });
      if (response.status === 404 || response.status === 400) return null;
      if (!response.ok) throw new Error(`discord link code responded ${response.status}`);
      return DiscordLinkCodePreviewSchema.parse(await response.json());
    },
  });
}

export const discordApi = {
  link: async (code: string): Promise<DiscordLinkStatus> => {
    try {
      return DiscordLinkStatusSchema.parse(
        await http().post('me/discord/link', { json: { code } }).json(),
      );
    } catch (error) {
      throw await toError(error, 'link discord');
    }
  },
  unlink: async () => {
    try {
      await http().delete('me/discord');
    } catch (error) {
      throw await toError(error, 'unlink discord');
    }
  },
};

export function useLinkDiscord() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => discordApi.link(code),
    onSuccess: (status) => queryClient.setQueryData(discordLinkKey, status),
  });
}

export function useUnlinkDiscord() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => discordApi.unlink(),
    onSuccess: () => queryClient.setQueryData(discordLinkKey, { linked: null }),
  });
}
