import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AvatarResponseSchema,
  MEDIA_KINDS,
  PreferredKindsSchema,
  type MediaKind,
  ProfileSummarySchema,
  type ProfileSummary,
  type UpdateProfileBody,
} from '@trackt/shared';
import { toError } from './http.js';
import { http, useIsAuthed, useViewerId } from './runtime.js';

/** Fetch the authenticated own-profile summary. */
export async function fetchProfileSummary(): Promise<ProfileSummary> {
  try {
    return ProfileSummarySchema.parse(await http().get('me/profile').json());
  } catch (error) {
    throw await toError(error, 'profile summary');
  }
}

/** Own-profile query — gated on session. */
export function useProfileSummary() {
  const isAuthed = useIsAuthed();
  return useQuery({ queryKey: ['profile'], queryFn: fetchProfileSummary, enabled: isAuthed });
}

const preferredKindsKey = (viewer: string | null) => ['preferred-kinds', viewer] as const;

export function usePreferredKinds() {
  const viewer = useViewerId();
  return useQuery({
    queryKey: preferredKindsKey(viewer),
    queryFn: async ({ signal }) =>
      PreferredKindsSchema.nullable().parse(
        await http().get('me/preferred-kinds', { signal }).json(),
      ),
    enabled: !!viewer,
    retry: false,
  });
}

export function useUpdateProfile() {
  const client = useQueryClient();
  const viewer = useViewerId();
  return useMutation({
    mutationFn: updateProfile,
    onSuccess: async (_, { preferredKinds }) => {
      if (!preferredKinds) return;
      const queryKey = preferredKindsKey(viewer);
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, preferredKinds);
      void client.invalidateQueries({ queryKey: ['profile'] });
      void client.resetQueries({ queryKey: ['home', 'picks', viewer] });
    },
  });
}

export function toggleMediaKind(selected: readonly MediaKind[], kind: MediaKind) {
  return MEDIA_KINDS.filter((item) =>
    item === kind ? !selected.includes(item) : selected.includes(item),
  );
}

export function useOnboardingInterests() {
  const saved = usePreferredKinds();
  const [draft, setDraft] = useState<MediaKind[]>();
  const mutation = useUpdateProfile();
  const selected = draft ?? saved.data ?? [];
  return {
    selected,
    onChange: (kinds: MediaKind[]) => {
      mutation.reset();
      setDraft(kinds);
    },
    busy: mutation.isPending,
    failed: mutation.isError,
    advance: (next: () => void) => {
      if (!draft?.length || mutation.isSuccess) next();
      else mutation.mutate({ preferredKinds: draft }, { onSuccess: next });
    },
  };
}

/** Update editable profile fields. */
export async function updateProfile(body: UpdateProfileBody): Promise<void> {
  try {
    await http().patch('me/profile', { json: body });
  } catch (error) {
    throw await toError(error, 'profile update');
  }
}

/**
 * What the avatar part is, on each client. Web hands over the `File` an
 * `<input type=file>` produced; React Native has no `File` and hands over the
 * `{ uri, name, type }` shape its `FormData` understands (an
 * `expo-image-picker` asset). The field name and the endpoint stay here — they
 * are the API contract, not a platform detail.
 */
export type AvatarFile = File | { uri: string; name: string; type: string };

/** Upload a new avatar; returns the public image URL. */
export async function uploadAvatar(file: AvatarFile): Promise<string | null> {
  const body = new FormData();
  body.append('file', file as Blob);
  try {
    const json = await http().post('me/avatar', { body }).json();
    return AvatarResponseSchema.parse(json).image;
  } catch (error) {
    throw await toError(error, 'avatar upload');
  }
}

/** Remove the uploaded avatar (back to the default portrait). */
export async function removeAvatar(): Promise<void> {
  try {
    await http().delete('me/avatar');
  } catch (error) {
    throw await toError(error, 'avatar removal');
  }
}

/**
 * Delete the account and everything it owns (`DELETE /api/v1/me`).
 *
 * Irreversible, and the server says so first: it verifies the password against
 * the credential account before touching anything, so a wrong one comes back as
 * a 400 that `toError` turns into the message the field should show. On success
 * every session is revoked, this one included — the caller is signed out
 * whether it clears its own state or not, and should clear it anyway so the
 * next screen is not one that fetches.
 */
export async function deleteAccount(password: string): Promise<void> {
  try {
    await http().delete('me', { json: { password } });
  } catch (error) {
    throw await toError(error, 'account deletion');
  }
}
