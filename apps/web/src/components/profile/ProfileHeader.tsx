import { SocialLogo } from './SocialCard';
import { ArrowUpRight } from 'lucide-react';

import clsx from 'clsx';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  SOCIAL_PLATFORM_KEYS,
  SOCIAL_PLATFORMS,
  type ProfileStats,
  type ProfileUser,
} from '@trackt/shared';
import { useFormat } from '../../lib/format';
import { Avatar } from '../ui/Avatar';
import { InlineIcon } from '../ui/InlineIcon';

/**
 * Identity block, shared by the own and the public profile
 * (ADR-0006 phase 4). The two pages differ only in what sits in the two
 * slots (the own page edits, the public page befriends) so they're passed
 * in rather than switched on an `isOwn` flag the header would have to
 * interpret.
 *
 * `stats` is the base `ProfileStats`: the own-profile extras
 * (`friendCount`/`incomingRequestCount`) reach the header through
 * `friendsMeta`, since only that page can act on them.
 */
export function ProfileHeader({
  user,
  showLinks,
  stats,
  friendsMeta,
  action,
}: {
  user: ProfileUser;
  showLinks: boolean;
  stats: ProfileStats;
  /** The FRIENDS entry in the meta row: a button here, plain text there. */
  friendsMeta: ReactNode;
  /** Controls before SHARE: EDIT PROFILE, or the friend-state action. */
  action: ReactNode;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const joinedAt = new Date(user.joinedAt)
    .toLocaleDateString(format.locale, { month: 'short', year: 'numeric' })
    .toUpperCase();
  return (
    <header className="flex flex-col gap-7">
      <div className="flex flex-wrap items-center gap-4">
        <Avatar
          name={user.username}
          src={user.image}
          size={120}
          className="size-18! font-display text-[44px] sm:size-21!"
        />
        <div className="flex min-w-[min(100%,200px)] flex-1 flex-col gap-2 wrap-anywhere">
          <h1 className="font-heading text-[42px] leading-none uppercase">{user.name}</h1>
          {user.bio && <p className="max-w-[62ch] text-base/normal text-muted">{user.bio}</p>}
          <div className="flex flex-wrap items-center gap-x-4.5 gap-y-2 font-label text-xs font-semibold tracking-[0.08em] text-dim uppercase">
            <span>@{user.username}</span>
            <span>{t('profile.header.joined', { date: joinedAt })}</span>
            {friendsMeta}
            {stats.dayStreak > 0 && (
              <span className="inline-flex items-center gap-1.5 text-pink">
                <span aria-hidden className="size-1.5 rounded-full bg-current" />
                {t('profile.header.streak', { count: stats.dayStreak })}
              </span>
            )}
            {showLinks &&
              SOCIAL_PLATFORM_KEYS.filter((key) => user.socialLinks[key]).map((key) =>
                key === 'discord' ? (
                  <span key={key} className="max-w-full truncate normal-case select-all">
                    <SocialLogo platform="discord" /> Discord · {user.socialLinks.discord}
                  </span>
                ) : (
                  <a
                    key={key}
                    href={user.socialLinks[key]}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-full border border-glass-border bg-glass px-3 py-1 transition squircle hover:border-pink hover:text-pink"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <span className="flex text-base">
                        <SocialLogo platform={key} />
                      </span>
                      {SOCIAL_PLATFORMS[key].label}
                    </span>
                    <InlineIcon icon={ArrowUpRight} />
                  </a>
                ),
              )}
          </div>
        </div>
        <div className="flex flex-wrap items-start gap-2.5">
          {action}
          <ShareButton username={user.username} />
        </div>
      </div>
    </header>
  );
}

/** Copies the public profile URL, the one a visitor can actually open. */
function ShareButton({ username }: { username: string }) {
  const { t } = useTranslation();
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    if (state === 'idle') return;
    const timer = setTimeout(() => setState('idle'), 2000);
    return () => clearTimeout(timer);
  }, [state]);

  const share = async () => {
    const url = `${window.location.origin}/users/${encodeURIComponent(username)}`;
    try {
      await navigator.clipboard.writeText(url);
      setState('copied');
    } catch {
      setState('failed');
    }
  };

  return (
    <button
      type="button"
      onClick={() => void share()}
      aria-live="polite"
      className={clsx(
        'inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-glass-border-strong bg-glass px-5 py-3 text-[13px] font-bold tracking-btn transition squircle hover:border-pink',
        state === 'copied' ? 'text-pink' : state === 'failed' ? 'text-red-400' : 'text-fg',
      )}
    >
      {state === 'copied'
        ? t('profile.header.shareCopied')
        : state === 'failed'
          ? t('profile.header.shareFailed')
          : [<InlineIcon key="i" icon={ArrowUpRight} />, t('profile.header.share')]}
    </button>
  );
}
