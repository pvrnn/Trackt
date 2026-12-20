import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SteamStatusSchema } from '@trackt/shared';
import { z } from 'zod';
import { http, useIsAuthed } from './runtime.js';
export function useSteamLink() {
  const enabled = useIsAuthed();
  return useQuery({
    queryKey: ['steam-link'],
    enabled,
    queryFn: async () => SteamStatusSchema.parse(await http().get('me/steam').json()),
  });
}
export async function connectSteam() {
  return z.object({ url: z.url() }).parse(await http().post('me/steam/connect').json()).url;
}
export function useUnlinkSteam() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await http().delete('me/steam');
    },
    onSuccess: async () => {
      await Promise.all(
        ['steam-link', 'profile', 'public-profile'].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      );
    },
  });
}
