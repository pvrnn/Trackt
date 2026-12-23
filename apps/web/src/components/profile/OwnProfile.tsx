import { authClient } from '../../lib/auth-client';
import { LayoutGrid } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FeedbackDialog } from '../feedback/FeedbackDialog';
import { AddFriendDialog, FriendsWidget } from '../social/AddFriendDialog';
import { TrophiesCard } from '../trophies/TrophiesCard';
import { Input } from '../ui/Input';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Button } from '../ui/Button';
import { Tooltip } from '../ui/Tooltip';
import { useLabels } from '../../lib/labels';
import { ProfileBento } from './ProfileBento';

import { ImportDialog } from './ImportDialog';
import { ImportsCard } from './ImportsCard';

import { ProfileHeader } from './ProfileHeader';
import { ProfileSkeleton } from './ProfileSkeleton';
import {
  ownProfileGrid,
  type ProfileGrid,
  useFlag,
  deleteAccount,
  discordLinkKey,
  useDiscordLink,
  useFriends,
  useProfileSummary,
} from '@trackt/client';

/**
 * The viewer's own profile, rendered by `/users/$username` when the handle is
 * theirs. It reads `/me/*` rather than the public profile, so it carries the
 * edit, friends, import and feedback controls a visitor never sees.
 */
export function OwnProfile({ onSessionChange }: { onSessionChange: () => void }) {
  const graph = useFlag('profile.graph');
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const labels = useLabels();
  const { data: summary, isError: loadError } = useProfileSummary();
  const { data: friendsOverview } = useFriends();
  const [friendsView, setFriendsView] = useState<'list' | 'search' | null>(null);
  const [sendingFeedback, setSendingFeedback] = useState(false);
  /** `false` when closed; otherwise the source to open on, or null for the list. */
  const [importing, setImporting] = useState<string | null | false>(false);

  const [draft, setDraft] = useState<ProfileGrid | null>(null);
  const saveLayout = useMutation({
    mutationFn: ({
      layout,
      persist,
    }: {
      layout: ProfileGrid;
      persist: (layout: ProfileGrid) => Promise<void>;
    }) => persist(layout),
    onSuccess: async () => {
      await Promise.all(
        [['profile'], ['public-profile'], ['steam-link'], discordLinkKey].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      );
      onSessionChange();
      setDraft(null);
    },
  });
  const imports = <ImportsCard onImport={(source) => setImporting(source ?? null)} />;

  return loadError ? (
    <main className="mx-auto max-w-[1360px] px-4 pt-12 sm:px-10">
      <p role="alert" className="text-[15px] text-red-400">
        {t('profile.loadError')}
      </p>
    </main>
  ) : !summary ? (
    <ProfileSkeleton own />
  ) : (
    <>
      <main className="mx-auto flex max-w-[1360px] flex-col gap-6 px-4 pt-5 pb-20 sm:px-10">
        <ProfileHeader
          showLinks={summary.layout?.tiles.every((tile) => tile.kind !== 'social') ?? false}
          user={summary.user}
          stats={summary.stats}
          friendsMeta={
            <button className="cursor-pointer hover:text-fg" onClick={() => setFriendsView('list')}>
              <span className="text-fg">{summary.stats.friendCount}</span>{' '}
              {t('social.friendLabel', { count: summary.stats.friendCount })}
            </button>
          }
          action={
            <Button
              disabled={!!draft}
              onClick={() => {
                saveLayout.reset();
                setDraft(ownProfileGrid(summary.layout, graph));
              }}
            >
              <LayoutGrid size={16} />
              {t('profile.action.editProfile')}
            </Button>
          }
        />
        <ProfileBento
          profile={summary}
          friendList={friendsOverview?.friends ?? []}
          friends={<FriendsWidget count={summary.stats.friendCount} onOpen={setFriendsView} />}
          trophies={<TrophiesCard />}
          editor={
            draft
              ? {
                  draft,
                  setDraft,
                  user: summary.user,
                  cancel: () => setDraft(null),
                  save: (layout, persist) => saveLayout.mutate({ layout, persist }),
                  busy: saveLayout.isPending,
                }
              : undefined
          }
        />
        <aside className="flex flex-col gap-4">
          {imports}
          <div className="flex items-center justify-between px-1.5 py-1">
            <span className="font-label text-[11px] font-semibold tracking-[0.08em] text-dim">
              {t('profile.visibility.title')}
            </span>
            <Tooltip label={t('profile.visibility.tooltip')}>
              <span
                tabIndex={0}
                className="cursor-help font-label text-xs font-semibold text-dim/60"
              >
                {labels.visibility('public')}
              </span>
            </Tooltip>
          </div>
          <div className="flex flex-wrap gap-2.5 px-1.5">
            <button
              type="button"
              onClick={() => setSendingFeedback(true)}
              className="cursor-pointer rounded-full border border-glass-border bg-glass px-4 py-2 font-label text-[11px] font-bold tracking-[0.08em] text-muted transition squircle hover:border-pink hover:text-pink"
            >
              {t('profile.action.feedback')}
            </button>
            <DeleteAccountButton username={summary.user.username} />
          </div>
        </aside>
      </main>
      {friendsView && (
        <AddFriendDialog
          showFriends
          initialSearch={friendsView === 'search'}
          onClose={() => setFriendsView(null)}
        />
      )}
      {sendingFeedback && <FeedbackDialog onClose={() => setSendingFeedback(false)} />}
      {importing !== false && (
        <ImportDialog initialSource={importing} onClose={() => setImporting(false)} />
      )}
    </>
  );
}

function DeleteAccountButton({ username }: { username: string }) {
  const { t } = useTranslation();
  const { data, isError } = useDiscordLink();
  const discordOnly = data?.linked?.canUnlink === false;
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const deletion = useMutation({
    mutationFn: async () => {
      if (!discordOnly) return deleteAccount(password);
      const { data: result, error } = await authClient.deleteUser({});
      if (error || !result?.success) throw new Error('Account deletion failed');
    },
    onSuccess: () => window.location.replace('/login'),
  });
  const busy = deletion.isPending || deletion.isSuccess;
  function cancel() {
    if (busy) return;
    deletion.reset();
    setPassword('');
    setOpen(false);
  }
  return (
    <>
      <button
        type="button"
        className="cursor-pointer rounded-full px-3 py-2 text-xs font-semibold text-red-300 transition hover:bg-red-400/10 hover:text-red-200"
        onClick={() => setOpen(true)}
      >
        {t('profile.deleteAccount.title')}
      </button>
      {open && (
        <ConfirmDialog
          title={t('profile.deleteAccount.title')}
          confirmLabel={t('profile.deleteAccount.confirm')}
          busy={busy}
          confirmDisabled={!data || (!discordOnly && !password)}
          onCancel={cancel}
          onConfirm={() => deletion.mutate()}
          fields={
            <>
              {data && !discordOnly && (
                <Input
                  label={t('auth.fields.password')}
                  name="current-password"
                  type="password"
                  autoComplete="current-password"
                  disabled={busy}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              )}
              {(isError || deletion.isError) && (
                <p role="alert" className="text-sm text-red-300">
                  {t(
                    isError
                      ? 'profile.deleteAccount.unavailable'
                      : discordOnly
                        ? 'profile.deleteAccount.discord'
                        : 'profile.deleteAccount.failed',
                  )}
                </p>
              )}
            </>
          }
        >
          {t('profile.deleteAccount.warning', { username })}
        </ConfirmDialog>
      )}
    </>
  );
}
