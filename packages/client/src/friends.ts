import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FriendsOverviewSchema,
  PublicProfileSchema,
  UserSearchResultSchema,
  type FriendsOverview,
  type PublicProfile,
  type UserSearchResult,
} from '@trackt/shared';
import { toError } from './http.js';
import { notificationsKey } from './notifications.js';
import { http, useIsAuthed } from './runtime.js';

/**
 * Mutual friends data layer (ADR-0006). Mirrors `lists.ts`: mutations
 * invalidate rather than patch the cache, since `friendState` is derived
 * server-side from whichever side of the pair the viewer is on.
 */

export const friendsKey = ['friends'] as const;

/** The viewer's own friends/incoming/outgoing — session-gated. */
export function useFriends() {
  const isAuthed = useIsAuthed();
  return useQuery({
    queryKey: friendsKey,
    enabled: isAuthed,
    queryFn: async (): Promise<FriendsOverview> => {
      try {
        return FriendsOverviewSchema.parse(await http().get('me/friends').json());
      } catch (error) {
        throw await toError(error, 'friends overview');
      }
    },
  });
}

/**
 * Handle/name search for sending a request. `enabled: q.length >= 2` and
 * `keepPreviousData` follow `search.ts`'s contract — debounce lives in
 * the component, not here.
 */
export function useUserSearch(q: string) {
  const trimmed = q.trim();
  return useQuery({
    queryKey: ['user-search', trimmed],
    enabled: trimmed.length >= 2,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }): Promise<UserSearchResult[]> => {
      try {
        const json = await http()
          .get('users/search', { searchParams: { q: trimmed }, signal })
          .json();
        return UserSearchResultSchema.array().parse(json);
      } catch (error) {
        throw await toError(error, 'user search');
      }
    },
  });
}

export const publicProfileKey = (username: string) => ['public-profile', username] as const;

/**
 * Someone else's profile (`GET /v1/users/:username/profile`). Deliberately
 * ungated by session — the endpoint is anonymous-readable (ADR-0006 point 3),
 * so a signed-out visitor gets the same body with `friendState: 'none'`.
 * 404 comes back as `null` (the `useList` idiom) so an unknown handle renders
 * "no such user" instead of an error banner.
 */
export function usePublicProfile(username: string) {
  return useQuery({
    queryKey: publicProfileKey(username),
    queryFn: async (): Promise<PublicProfile | null> => {
      const response = await http().get(`users/${encodeURIComponent(username)}/profile`, {
        throwHttpErrors: false,
      });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`public profile responded ${response.status}`);
      return PublicProfileSchema.parse(await response.json());
    },
  });
}

export const friendsApi = {
  sendRequest: async (username: string) => {
    try {
      await http().post('me/friends/requests', { json: { username } });
    } catch (error) {
      throw await toError(error, 'send friend request');
    }
  },
  accept: async (userId: string) => {
    try {
      await http().post(`me/friends/requests/${userId}/accept`);
    } catch (error) {
      throw await toError(error, 'accept friend request');
    }
  },
  remove: async (userId: string) => {
    try {
      await http().delete(`me/friends/${userId}`);
    } catch (error) {
      throw await toError(error, 'remove friend');
    }
  },
};

/**
 * Friend mutations touch the friends list, both profile summaries, the open
 * search results, and the bell. `user-search` is load-bearing —
 * every result row carries its own `friendState`, so without it the row you
 * just acted on keeps rendering the button you already pressed until the
 * query goes stale on its own.
 *
 * Returns the settle promise so callers can `await` it from `onSuccess`:
 * that holds the mutation in its pending state until the refetch lands, and
 * the button goes `＋ ADD → … → PENDING` instead of flashing back through
 * `＋ ADD` in the gap between the request resolving and the new data
 * arriving.
 */
export function useFriendsInvalidator() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: friendsKey }),
      queryClient.invalidateQueries({ queryKey: ['home'] }),
      queryClient.invalidateQueries({ queryKey: ['profile'] }),
      queryClient.invalidateQueries({ queryKey: ['public-profile'] }),
      queryClient.invalidateQueries({ queryKey: ['user-search'] }),
      queryClient.invalidateQueries({ queryKey: ['trophies'] }),
      queryClient.invalidateQueries({ queryKey: notificationsKey }),
    ]);
}

export function useSendFriendRequest() {
  const invalidate = useFriendsInvalidator();
  return useMutation({
    mutationFn: (username: string) => friendsApi.sendRequest(username),
    onSuccess: () => invalidate(),
  });
}

export function useAcceptFriendRequest() {
  const invalidate = useFriendsInvalidator();
  return useMutation({
    mutationFn: (userId: string) => friendsApi.accept(userId),
    onSuccess: () => invalidate(),
  });
}

export function useRemoveFriend() {
  const invalidate = useFriendsInvalidator();
  return useMutation({
    mutationFn: (userId: string) => friendsApi.remove(userId),
    onSuccess: () => invalidate(),
  });
}
