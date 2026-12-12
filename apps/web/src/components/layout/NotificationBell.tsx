import * as Popover from '@radix-ui/react-popover';
import { Link } from '@tanstack/react-router';
import clsx from 'clsx';
import { ArrowRight, Bell } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  coverGradient,
  emphasizeTitle,
  groupNotifications,
  notificationAge,
  notificationType,
  unreadIds,
  useAcceptFriendRequest,
  useMarkNotificationsRead,
  useNotifications,
  useRemoveFriend,
  type NotificationAge,
} from '@trackt/client';
import type { Notification } from '@trackt/shared';
import { useFormat } from '../../lib/format';
import { Avatar } from '../ui/Avatar';
import { BrandTile, sourceBrand } from '../ui/BrandLogo';
import { InlineIcon } from '../ui/InlineIcon';

const actionLabel = 'font-label text-[11px] font-bold tracking-[0.08em]';
const linkClass = clsx(
  actionLabel,
  'inline-flex h-8 items-center gap-1.5 text-pink-ink hover:text-fg',
);

/**
 * The bell and its panel (docs/design, every web nav). Three kinds and no
 * more: news on what you track, friends, imports. The count is the only pink
 * in the nav.
 */
export function NotificationBell({ username }: { username: string }) {
  const { t } = useTranslation();
  const { data } = useNotifications();
  const unread = data?.unread ?? 0;
  const [open, setOpen] = useState(false);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        aria-label={t('notifications.bell', { count: unread })}
        className="relative inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#cfc9d8] transition outline-none hover:bg-white/8 focus-visible:ring-2 focus-visible:ring-pink data-[state=open]:bg-white/8"
      >
        <Bell aria-hidden className="size-[22px]" strokeWidth={1.7} />
        {unread > 0 && (
          <span
            aria-hidden
            className="absolute top-0.5 right-px inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-pink px-[5px] font-label text-[10px] font-bold text-on-prism shadow-[0_0_0_2px_var(--color-ink)]"
          >
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={16}
          collisionPadding={16}
          aria-label={t('notifications.title')}
          className="pop z-30 flex max-h-[min(620px,calc(100vh-100px))] w-[420px] max-w-[calc(100vw-32px)] flex-col rounded-[18px] bg-[#17131d] text-left shadow-[inset_0_0_0_1px_rgb(255_255_255/0.13),0_30px_70px_-20px_rgb(0_0_0/0.95)]"
        >
          <NotificationPanel username={username} onNavigate={() => setOpen(false)} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function NotificationPanel({ username, onNavigate }: { username: string; onNavigate: () => void }) {
  const { t } = useTranslation();
  const { data, isError } = useNotifications();
  const markRead = useMarkNotificationsRead();
  const groups = groupNotifications(data?.notifications ?? [], new Date());
  const unread = unreadIds(data);

  return (
    <>
      <div className="flex items-center justify-between gap-3 pt-[18px] pr-[18px] pb-1.5 pl-[22px]">
        <h2 className="font-display text-2xl leading-none uppercase">{t('notifications.title')}</h2>
        {unread.length > 0 && (
          <button
            type="button"
            onClick={() => markRead.mutate(unread)}
            className={clsx(actionLabel, 'h-8 cursor-pointer text-pink-ink hover:text-fg')}
          >
            {t('notifications.markAll')}
          </button>
        )}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2.5">
        {groups.map(({ group, items }) => (
          <section key={group} aria-label={t(`notifications.group.${group}`)}>
            <h3 className="pt-3.5 pr-1.5 pb-1 pl-[22px] font-label text-[10px] font-bold tracking-[0.12em] text-dim">
              {t(`notifications.group.${group}`)}
            </h3>
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
              {items.map((item) => (
                <NotificationRow
                  key={item.id}
                  item={item}
                  username={username}
                  onRead={() => {
                    if (!item.read) markRead.mutate([item.id]);
                  }}
                  onNavigate={onNavigate}
                />
              ))}
            </ul>
          </section>
        ))}
        {groups.length === 0 && data && (
          <p className="px-5 py-10 text-center text-sm text-dim">{t('notifications.empty')}</p>
        )}
        {isError && !data && (
          <p className="px-5 py-10 text-center text-sm text-dim">
            {t('notifications.unavailable')}
          </p>
        )}
      </div>
    </>
  );
}

function useAgeLabel() {
  const { t } = useTranslation();
  const format = useFormat();
  return (age: NotificationAge) => {
    switch (age.unit) {
      case 'now':
        return t('notifications.age.now');
      case 'minutes':
        return t('notifications.age.minutes', { count: age.count });
      case 'hours':
        return t('notifications.age.hours', { count: age.count });
      case 'yesterday':
        return t('notifications.age.yesterday');
      case 'weekday':
        return new Intl.DateTimeFormat(format.locale, { weekday: 'short' })
          .format(age.date)
          .replace('.', '')
          .toLocaleUpperCase(format.locale);
      case 'date':
        return format.newsDate(age.date.toISOString());
    }
  };
}

const TYPE_COLOR = { news: 'text-gold', friend: 'text-pink-ink', import: 'text-pink-ink' } as const;

function NotificationRow({
  item,
  username,
  onRead,
  onNavigate,
}: {
  item: Notification;
  username: string;
  onRead: () => void;
  onNavigate: () => void;
}) {
  const { t } = useTranslation();
  const ageLabel = useAgeLabel();
  const type = notificationType(item);
  const follow = () => {
    onRead();
    onNavigate();
  };

  return (
    // The row reads on a click anywhere; its actions read it too, for the keyboard.
    <li
      onClick={onRead}
      className={clsx(
        'relative flex items-start gap-3 rounded-[14px] py-3.5 pr-4 pl-[22px] transition hover:bg-white/5 motion-reduce:transition-none',
        !item.read && 'bg-pink/7',
      )}
    >
      {!item.read && (
        <span
          aria-hidden
          className="absolute top-[30px] left-2 size-[7px] rounded-full bg-pink shadow-[0_0_8px_rgb(217_107_176/0.7)]"
        />
      )}
      <span aria-hidden className="flex w-10 shrink-0 justify-center">
        <NotificationIcon item={item} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-[5px]">
        <p className="m-0 text-sm leading-[1.45] text-pretty text-[#cfc9d8] [&_b]:font-semibold [&_b]:text-fg">
          {!item.read && <span className="sr-only">{t('notifications.unreadMark')} </span>}
          <NotificationText item={item} />
        </p>
        <p className="m-0 font-label text-[10px] font-bold tracking-[0.08em] text-dim">
          <span className={TYPE_COLOR[type]}>{t(`notifications.type.${type}`)}</span> ·{' '}
          {ageLabel(notificationAge(item.at, new Date()))}
        </p>
        <NotificationActions item={item} username={username} onRead={onRead} follow={follow} />
      </div>
    </li>
  );
}

function NotificationIcon({ item }: { item: Notification }) {
  switch (item.kind) {
    case 'friend_request':
    case 'friend_accepted':
      return <Avatar name={item.user.username} src={item.user.image} size={40} />;
    case 'import_done':
    case 'import_failed': {
      const brand = sourceBrand(item.source);
      return brand ? (
        <BrandTile brand={brand} className="size-10 rounded-[11px]" />
      ) : (
        <span className="size-10 rounded-[11px] bg-white/8" />
      );
    }
    case 'news': {
      const cover = item.article.coverUrl ?? item.media.coverUrl;
      return (
        <span
          className="h-[50px] w-[34px] rounded-thumb bg-cover bg-center shadow-[inset_0_0_0_1px_rgb(255_255_255/0.16)]"
          style={
            cover
              ? { backgroundImage: `url(${cover})` }
              : { background: coverGradient(item.media.kind, item.media.title) }
          }
        />
      );
    }
  }
}

function NotificationText({ item }: { item: Notification }) {
  const { t } = useTranslation();
  switch (item.kind) {
    case 'friend_request':
      return (
        <>
          <b>{item.user.name}</b>
          {t('notifications.friendRequest.text')}
          {item.titlesInCommon > 0 &&
            t('notifications.friendRequest.common', { count: item.titlesInCommon })}
        </>
      );
    case 'friend_accepted':
      return (
        <>
          <b>{item.user.name}</b>
          {t('notifications.friendAccepted.text')}
        </>
      );
    case 'import_done':
      return (
        <>
          {t('notifications.import.pre')}
          <b>{t('notifications.import.name', { source: item.sourceLabel })}</b>
          {t('notifications.import.done', { matched: item.matched, total: item.total })}
          {item.waiting > 0 && t('notifications.import.waiting', { count: item.waiting })}
        </>
      );
    case 'import_failed':
      return (
        <>
          {t('notifications.import.pre')}
          <b>{t('notifications.import.name', { source: item.sourceLabel })}</b>
          {t('notifications.import.failed')}
        </>
      );
    case 'news': {
      const { pre, strong, post } = emphasizeTitle(item.article.title, item.media.title);
      return (
        <>
          {pre}
          <b>{strong}</b>
          {post}
        </>
      );
    }
  }
}

function ArrowLink({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <InlineIcon icon={ArrowRight} />
    </>
  );
}

function NotificationActions({
  item,
  username,
  onRead,
  follow,
}: {
  item: Notification;
  username: string;
  onRead: () => void;
  follow: () => void;
}) {
  const { t } = useTranslation();
  const accept = useAcceptFriendRequest();
  const ignore = useRemoveFriend();

  const row = (children: ReactNode) => (
    <div className="mt-[5px] flex flex-wrap items-center gap-x-3.5 gap-y-1.5">{children}</div>
  );

  switch (item.kind) {
    case 'friend_request': {
      if (item.accepted || accept.isSuccess) {
        return row(
          <span className={clsx(actionLabel, 'text-kind-game')}>
            {t('notifications.friendRequest.accepted')}
          </span>,
        );
      }
      if (ignore.isPending || ignore.isSuccess) {
        return row(
          <span className={clsx(actionLabel, 'text-dim')}>
            {t('notifications.friendRequest.ignored')}
          </span>,
        );
      }
      const busy = accept.isPending;
      return row(
        <>
          <button
            type="button"
            disabled={busy}
            onClick={(event) => {
              event.stopPropagation();
              onRead();
              accept.mutate(item.user.id);
            }}
            className={clsx(
              actionLabel,
              'inline-flex h-8 cursor-pointer items-center justify-center rounded-lg bg-fg px-3.5 text-on-prism transition hover:brightness-90 disabled:cursor-default disabled:opacity-60',
            )}
          >
            {t('notifications.friendRequest.accept')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={(event) => {
              event.stopPropagation();
              onRead();
              ignore.mutate(item.user.id);
            }}
            className={clsx(actionLabel, 'h-8 cursor-pointer px-0.5 text-muted hover:text-fg')}
          >
            {t('notifications.friendRequest.ignore')}
          </button>
        </>,
      );
    }
    case 'friend_accepted':
      return row(
        <Link
          to="/users/$username"
          params={{ username: item.user.username }}
          onClick={follow}
          className={linkClass}
        >
          <ArrowLink>{t('notifications.friendAccepted.profile')}</ArrowLink>
        </Link>,
      );
    case 'import_done':
      return row(
        item.waiting > 0 ? (
          <Link to="/import/matches" onClick={follow} className={linkClass}>
            <ArrowLink>{t('notifications.import.resolve')}</ArrowLink>
          </Link>
        ) : (
          <Link
            to="/users/$username/history"
            params={{ username }}
            onClick={follow}
            className={linkClass}
          >
            <ArrowLink>{t('notifications.import.history')}</ArrowLink>
          </Link>
        ),
      );
    case 'import_failed':
      return row(
        <Link to="/users/$username" params={{ username }} onClick={follow} className={linkClass}>
          <ArrowLink>{t('notifications.import.why')}</ArrowLink>
        </Link>,
      );
    case 'news':
      return row(
        <Link
          to="/news/$slug"
          params={{ slug: item.article.slug }}
          onClick={follow}
          className={linkClass}
        >
          <ArrowLink>{t('notifications.news.read')}</ArrowLink>
        </Link>,
      );
  }
}
