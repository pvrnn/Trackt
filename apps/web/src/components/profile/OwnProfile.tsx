import { authClient } from '../../lib/auth-client';
import { ArrowRight, Plus, LayoutGrid } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { type Friend } from '@trackt/shared';
import { FeedbackDialog } from '../feedback/FeedbackDialog';
import { AddFriendDialog } from '../social/AddFriendDialog';
import { TrophiesCard } from '../trophies/TrophiesCard';
import { Avatar } from '../ui/Avatar';
import { Input } from '../ui/Input';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Button } from '../ui/Button';
import { GlassCard } from '../ui/GlassCard';
import { Tooltip } from '../ui/Tooltip';
import { useLabels } from '../../lib/labels';
import { ProfileBento } from './ProfileBento';

import { ImportDialog } from './ImportDialog';
import { ImportsCard } from './ImportsCard';

import { ProfileHeader } from './ProfileHeader';
import { FriendRowsSkeleton, ProfileSkeleton } from './ProfileSkeleton';
import { profileCardClass, profileCardTitleClass } from './ProfileSections';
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
import { InlineIcon } from '../ui/InlineIcon';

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
  const { data: friendsOverview, isLoading: friendsLoading } = useFriends();
  const [addingFriend, setAddingFriend] = useState(false);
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
            <button className="cursor-pointer hover:text-fg" onClick={() => setAddingFriend(true)}>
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
          friends={
            <FriendsCard
              friends={friendsOverview?.friends ?? []}
              count={summary.stats.friendCount}
              requests={summary.stats.incomingRequestCount}
              loading={friendsLoading}
              onOpen={() => setAddingFriend(true)}
            />
          }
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
      {addingFriend && <AddFriendDialog onClose={() => setAddingFriend(false)} />}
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

const FRIENDS_SHOWN = 4;

/** Own-profile friends: the first few, the rest on demand, and the request inbox. */
function FriendsCard({
  friends,
  count,
  requests,
  loading,
  onOpen,
}: {
  friends: Friend[];
  count: number;
  requests: number;
  loading: boolean;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? friends : friends.slice(0, FRIENDS_SHOWN);
  const actionClass =
    'inline-flex cursor-pointer items-center gap-1.5 font-label text-xs font-bold tracking-[0.08em] text-pink hover:text-fg';
  return (
    <GlassCard
      as="section"
      id="friends"
      aria-labelledby="friends-heading"
      className={clsx(profileCardClass, 'scroll-mt-24 gap-3')}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="friends-heading" className={profileCardTitleClass}>
          {t('social.title')}
        </h2>
        <span className="rounded-full bg-teal-300/15 px-2 py-0.5 font-label text-xs font-bold text-teal-200">
          {count}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={onOpen}
          className={clsx(
            actionClass,
            'rounded-full border border-white/15 bg-white/5 px-3 py-2 hover:bg-white/10',
          )}
        >
          <InlineIcon icon={Plus} />
          {t('social.addFriend')}
        </button>
      </div>
      {loading && count > 0 ? (
        <FriendRowsSkeleton count={Math.min(count, FRIENDS_SHOWN)} />
      ) : shown.length > 0 ? (
        <ul className="flex grow flex-col gap-2">
          {shown.map((friend) => (
            <li key={friend.id} className="flex grow">
              <Link
                to="/users/$username"
                params={{ username: friend.username }}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl border border-white/6 bg-white/4 px-3 py-2 transition hover:bg-white/9 hover:text-pink"
              >
                <Avatar
                  name={friend.username}
                  src={friend.image}
                  size={44}
                  className="size-[clamp(34px,13cqmin,56px)]! ring-2 ring-white/15"
                />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm font-semibold">{friend.name}</span>
                  <span className="truncate text-xs text-muted">@{friend.username}</span>
                </span>
                <ArrowRight aria-hidden className="size-4 shrink-0 text-teal-200/75" />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">{t('social.friendsEmpty')}</p>
      )}
      {(friends.length > FRIENDS_SHOWN || requests > 0) && (
        <div className="flex flex-wrap items-center gap-3 pt-3.5 shadow-[inset_0_1px_0_var(--color-divider)]">
          {friends.length > FRIENDS_SHOWN && (
            <button
              type="button"
              onClick={() => setExpanded((value) => !value)}
              className={actionClass}
            >
              {expanded
                ? t('profile.friends.showFewer')
                : t('profile.friends.all', { count: friends.length })}
              {!expanded && <InlineIcon icon={ArrowRight} />}
            </button>
          )}
          <span className="flex-1" />
          {requests > 0 && (
            <button
              type="button"
              onClick={onOpen}
              className="cursor-pointer rounded-full border border-gold/50 px-3 py-1.25 font-label text-[11px] font-bold tracking-[0.08em] text-gold transition squircle hover:border-gold"
            >
              {t('profile.friends.requests', { count: requests })}
            </button>
          )}
        </div>
      )}
    </GlassCard>
  );
}
