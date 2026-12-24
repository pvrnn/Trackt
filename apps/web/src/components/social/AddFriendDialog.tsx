import { Link } from '@tanstack/react-router';
import { ArrowUpRight, Check, ChevronRight, Plus, Search, UserPlus, X } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { FriendState, UserSummary } from '@trackt/shared';
import {
  useAcceptFriendRequest,
  useFriends,
  useRemoveFriend,
  useSendFriendRequest,
  useUserSearch,
  useDebounced,
} from '@trackt/client';
import { Avatar } from '../ui/Avatar';
import { WidgetDialog } from '../ui/WidgetDialog';
import { CardRowSkeletons } from '../ui/Skeleton';

function useFriendActions() {
  const { t } = useTranslation();
  const send = useSendFriendRequest();
  const accept = useAcceptFriendRequest();
  const remove = useRemoveFriend();
  const [failed, setFailed] = useState(false);
  const pending = send.isPending || accept.isPending || remove.isPending;
  function run(action: 'accept' | 'remove' | 'send', user: UserSummary) {
    if (pending) return;
    setFailed(false);
    const mutation = { accept, remove, send }[action];
    mutation.mutate(action === 'send' ? user.username : user.id, {
      onError: () => setFailed(true),
    });
  }
  return { run, pending, error: failed ? t('social.errors.save') : null };
}

type Actions = ReturnType<typeof useFriendActions>;

function Respond({ user, actions }: { user: UserSummary; actions: Actions }) {
  const { t } = useTranslation();
  return (
    <div className="flex shrink-0 gap-1">
      {(['accept', 'decline'] as const).map((choice) => {
        const approve = choice === 'accept';
        const Icon = approve ? Check : X;
        const label = t(approve ? 'social.accept' : 'social.decline');
        return (
          <button
            key={choice}
            type="button"
            disabled={actions.pending}
            aria-label={label + ' @' + user.username}
            title={label}
            onClick={() => actions.run(approve ? 'accept' : 'remove', user)}
            className={
              'flex min-h-8 min-w-8 cursor-pointer items-center justify-center gap-1 rounded-full text-xs font-semibold disabled:opacity-50 @min-[380px]:px-2.5 ' +
              (approve
                ? 'bg-teal-300/15 text-teal-200 hover:bg-teal-300/25'
                : 'bg-white/6 text-muted hover:bg-red-400/15 hover:text-red-300')
            }
          >
            <Icon size={16} aria-hidden />
            <span className="hidden @min-[380px]:block">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

function Identity({ user }: { user: UserSummary }) {
  return (
    <Link
      to="/users/$username"
      params={{ username: user.username }}
      className="flex min-w-0 flex-1 items-center gap-2.5 hover:text-pink"
    >
      <Avatar name={user.username} src={user.image} size={36} />
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-semibold">{user.name}</span>
        <span className="truncate text-xs text-muted">@{user.username}</span>
      </span>
    </Link>
  );
}

function PersonRow({
  user,
  state,
  actions,
}: {
  user: UserSummary;
  state: FriendState;
  actions: Actions;
}) {
  const { t } = useTranslation();
  if (state === 'self') return null;
  return (
    <li className="flex items-center gap-2 py-2">
      <Identity user={user} />
      {state === 'incoming' ? (
        <Respond user={user} actions={actions} />
      ) : state === 'outgoing' ? (
        <button
          type="button"
          disabled={actions.pending}
          aria-label={t('social.cancelRequest', { username: user.username })}
          onClick={() => actions.run('remove', user)}
          className="flex cursor-pointer items-center gap-1 rounded-full bg-white/6 px-2.5 py-2 text-xs text-muted hover:text-fg disabled:opacity-50"
        >
          {t('social.pendingCancel')} <X size={14} aria-hidden />
        </button>
      ) : state === 'none' ? (
        <button
          type="button"
          disabled={actions.pending}
          onClick={() => actions.run('send', user)}
          aria-label={t('social.action.add') + ' @' + user.username}
          className="flex cursor-pointer items-center gap-1 rounded-full bg-pink/12 px-3 py-2 text-xs font-semibold text-pink-ink hover:bg-pink/20 disabled:opacity-50"
        >
          <Plus size={14} aria-hidden />
          {t('social.action.add')}
        </button>
      ) : (
        <ChevronRight className="shrink-0 text-dim" size={16} aria-hidden />
      )}
    </li>
  );
}

const heading = 'font-label text-[11px] font-bold tracking-label text-muted uppercase';

function People({
  title,
  people,
  state,
  actions,
}: {
  title: string;
  people: UserSummary[];
  state: FriendState;
  actions: Actions;
}) {
  if (!people.length) return null;
  return (
    <section>
      <h3 className={heading}>{title}</h3>
      <ul className="divide-y divide-white/8">
        {people.map((user) => (
          <PersonRow key={user.id} user={user} state={state} actions={actions} />
        ))}
      </ul>
    </section>
  );
}

export function AddFriendDialog({
  onClose,
  showFriends = false,
  initialSearch = true,
}: {
  onClose: () => void;
  showFriends?: boolean;
  initialSearch?: boolean;
}) {
  const { t } = useTranslation();
  const { data, isError, isLoading } = useFriends();
  const actions = useFriendActions();
  const [searching, setSearching] = useState(initialSearch);
  const [query, setQuery] = useState('');
  const inputId = useId();
  const debounced = useDebounced(query).trim();
  const { data: results, isFetching, isError: searchFailed } = useUserSearch(debounced);
  const matches = results?.filter((user) => user.friendState !== 'self');
  const filtering = query.trim().length >= 2;
  const error = isError ? t('social.errors.load') : actions.error;

  return (
    <WidgetDialog title={t('social.title')} size="small" onClose={onClose}>
      <div className="@container flex flex-col gap-4">
        {searching ? (
          <div className="flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-3 focus-within:border-pink/60">
            <Search size={17} aria-hidden className="shrink-0 text-muted" />
            <input
              id={inputId}
              type="text"
              autoFocus
              autoComplete="off"
              aria-label={t('social.findPeople')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('social.searchPlaceholder')}
              className="min-w-0 flex-1 bg-transparent py-3 text-base outline-none placeholder:text-muted sm:text-sm"
            />
            {(showFriends || query) && (
              <button
                type="button"
                className="cursor-pointer p-1 text-muted hover:text-fg"
                aria-label={t('social.closeSearch')}
                onClick={() => {
                  setQuery('');
                  if (showFriends) setSearching(false);
                }}
              >
                <X size={16} aria-hidden />
              </button>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setSearching(true)}
            aria-expanded={false}
            aria-controls={inputId}
            className="flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-pink/12 py-3 font-label text-xs font-bold tracking-label text-pink-ink hover:bg-pink/20"
          >
            <UserPlus size={16} aria-hidden />
            {t('social.addFriend')}
          </button>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-300">
            {error}
          </p>
        )}
        {filtering ? (
          isFetching || query.trim() !== debounced ? (
            <ul aria-busy="true">
              <CardRowSkeletons count={2} avatar />
            </ul>
          ) : searchFailed ? (
            <p role="alert" className="text-sm text-red-300">
              {t('social.errors.searchUnavailable')}
            </p>
          ) : matches?.length ? (
            <ul className="divide-y divide-white/8">
              {matches.map((user) => (
                <PersonRow key={user.id} user={user} state={user.friendState} actions={actions} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">{t('social.noMatches', { query: debounced })}</p>
          )
        ) : isLoading ? (
          <ul aria-busy="true">
            <CardRowSkeletons count={2} avatar />
          </ul>
        ) : (
          data && (
            <>
              <People
                title={t('social.requests', { count: data.incoming.length })}
                people={data.incoming}
                state="incoming"
                actions={actions}
              />
              <People
                title={t('social.sentRequests', { count: data.outgoing.length })}
                people={data.outgoing}
                state="outgoing"
                actions={actions}
              />
              {showFriends && (
                <People
                  title={t('social.title') + ' · ' + data.friends.length}
                  people={data.friends}
                  state="friends"
                  actions={actions}
                />
              )}
              {showFriends &&
                !data.friends.length &&
                !data.incoming.length &&
                !data.outgoing.length && (
                  <p className="text-sm text-muted">{t('social.friendsEmpty')}</p>
                )}
            </>
          )
        )}
      </div>
    </WidgetDialog>
  );
}

export function FriendsWidget({
  count,
  onOpen,
}: {
  count: number;
  onOpen: (view: 'list' | 'search') => void;
}) {
  const { t } = useTranslation();
  const { data, isError } = useFriends();
  const actions = useFriendActions();
  const friends = data?.friends ?? [];
  const incoming = data?.incoming ?? [];
  const outgoing = data?.outgoing ?? [];
  const request = incoming[0];
  const total = data?.friends.length ?? count;
  return (
    <section
      id="friends"
      className="flex size-full flex-col gap-[4cqmin] bg-[radial-gradient(ellipse_at_top_right,#23968c66,transparent_80%),radial-gradient(ellipse_at_bottom_left,#7765ff25,transparent_70%)] p-[clamp(9px,7cqmin,20px)]"
    >
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={() => onOpen('list')}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left bento-title hover:text-pink"
        >
          <span className="truncate">
            {t('social.title')} · {total}
          </span>
          <ArrowUpRight size={14} aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => onOpen('search')}
          aria-label={t('social.addFriend')}
          title={t('social.addFriend')}
          className="flex min-h-8 min-w-8 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-white/10 text-xs font-semibold text-teal-100 transition hover:bg-white/20 @min-[270px]:px-3"
        >
          <UserPlus size={16} aria-hidden />
          <span className="hidden @min-[270px]:block">{t('social.addFriend')}</span>
        </button>
      </div>
      <div className="flex scrollbar-thin min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
        {(actions.error || isError) && (
          <p role="alert" className="text-xs text-red-300">
            {actions.error ?? t('social.errors.load')}
          </p>
        )}
        {request && (
          <div>
            <button
              type="button"
              onClick={() => onOpen('list')}
              className="flex cursor-pointer items-center gap-1 text-left text-[11px] font-bold text-gold hover:underline"
            >
              {t('social.requests', { count: incoming.length })}
              <ArrowUpRight size={12} aria-hidden />
            </button>
            <div className="flex flex-col items-center gap-1 pt-1 @min-[250px]:flex-row [@container(height<178px)]:flex-row">
              <span className="flex w-full min-w-0 flex-1 items-center gap-2">
                <Avatar
                  name={request.username}
                  src={request.image}
                  size={32}
                  className="size-6! [@container(height<178px)]:hidden"
                />
                <span className="truncate text-xs font-semibold">@{request.username}</span>
              </span>
              <Respond user={request} actions={actions} />
            </div>
          </div>
        )}
        {outgoing.length > 0 && (
          <button
            type="button"
            onClick={() => onOpen('list')}
            className="cursor-pointer text-left text-[11px] font-bold text-teal-200"
          >
            {t('social.sentRequests', { count: outgoing.length })}
          </button>
        )}
        {(friends.length > 0 || (!request && !outgoing.length)) && (
          <button
            type="button"
            onClick={() => onOpen('list')}
            aria-label={t('social.title')}
            className={
              (request ? 'hidden [@container(height>350px)]:flex' : 'flex') +
              ' grow cursor-pointer flex-col justify-evenly gap-2 text-left hover:text-pink'
            }
          >
            {friends.length ? (
              <>
                <span className="flex justify-center -space-x-2 @min-[270px]:hidden">
                  {friends.slice(0, 3).map((user) => (
                    <Avatar
                      key={user.id}
                      name={user.username}
                      src={user.image}
                      size={40}
                      className="size-[min(26cqw,42px)]! ring-2 ring-[#243339]"
                    />
                  ))}
                </span>
                <span className="hidden justify-evenly gap-2 @min-[270px]:flex [@container(height>270px)]:flex-col">
                  {friends.slice(0, 4).map((user) => (
                    <span
                      key={user.id}
                      className="flex min-w-0 flex-col items-center gap-1.5 [@container(height>270px)]:flex-row"
                    >
                      <Avatar name={user.username} src={user.image} size={36} />
                      <span className="max-w-full truncate text-xs font-semibold">{user.name}</span>
                    </span>
                  ))}
                </span>
                <span className="truncate text-center text-xs text-muted @min-[270px]:hidden">
                  {friends
                    .slice(0, 3)
                    .map((user) => user.name)
                    .join(' · ')}
                </span>
              </>
            ) : (
              <span className="text-xs text-muted">{t('social.friendsEmpty')}</span>
            )}
          </button>
        )}
      </div>
    </section>
  );
}
