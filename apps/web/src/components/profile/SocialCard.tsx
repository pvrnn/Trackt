import { ArrowUpRight, AtSign, Globe } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  SOCIAL_PLATFORMS,
  visibleSocialPlatforms,
  type DiscordProfile,
  type SteamProfile,
  type SocialLinks,
  type SocialPlatform,
} from '@trackt/shared';

const icons = {
  steam: 'steam.svg',
  anilist: 'anilist.png',
  myanimelist: 'myanimelist.svg',
  instagram: 'instagram.webp',
  letterboxd: 'letterboxd.png',
  reddit: 'reddit.png',
  discord: 'discord.png',
  x: 'x.png',
  bluesky: 'bluesky.png',
} as const;

const rowContainer =
  'min-w-0 [container-type:size] [&>a]:rounded-thumb [&>a]:squircle first:[&>a]:rounded-t-(--link-radius) last:[&>a]:rounded-b-(--link-radius)';
const logoSize = 'text-[clamp(18px,48cqmin,40px)]';
const handleSize = 'text-[clamp(13px,28cqmin,24px)]';
const arrowSize = 'size-[clamp(12px,24cqmin,20px)]';

export function SocialLogo({ platform }: { platform: SocialPlatform }) {
  if (platform === 'website') return <Globe aria-hidden className="size-[1em] shrink-0" />;
  return (
    <img
      alt=""
      src={`/social/${icons[platform]}`}
      className="size-[1em] shrink-0 rounded-[22%] object-contain"
    />
  );
}

export function DiscordBadge({
  profile,
  large = false,
}: {
  profile: DiscordProfile;
  large?: boolean;
}) {
  return (
    <a
      href={'https://discord.com/users/' + profile.discordUserId}
      target="_blank"
      rel="noopener noreferrer"
      className={
        'inline-flex h-full max-w-full items-center gap-2 border border-white/10 bg-white/5 px-2.5 py-1.5 normal-case transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-pink focus-visible:ring-inset ' +
        (large ? 'w-full' : 'rounded-cover squircle')
      }
    >
      <span className="relative shrink-0">
        <img
          src={profile.avatarUrl}
          alt=""
          className={large ? 'size-[clamp(24px,52cqmin,44px)] rounded-full' : 'size-8 rounded-full'}
        />
        <span
          className={
            large
              ? 'absolute -right-1 -bottom-1 flex rounded-full bg-ink p-0.5 text-[clamp(10px,20cqmin,16px)]'
              : 'absolute -right-1 -bottom-1 flex rounded-full bg-ink p-0.5 text-sm'
          }
        >
          <SocialLogo platform="discord" />
        </span>
      </span>
      <span
        className={
          large
            ? 'min-w-0 text-[clamp(13px,24cqmin,20px)] tracking-normal'
            : 'min-w-0 text-xs tracking-normal'
        }
      >
        <span className="sr-only">Discord · </span>
        {profile.displayName && (
          <span className="block truncate font-bold text-fg">{profile.displayName}</span>
        )}
        <span
          className={
            large
              ? 'block truncate text-[clamp(11px,16cqmin,14px)] text-muted'
              : 'block truncate text-muted'
          }
        >
          @{profile.discordUsername}
        </span>
      </span>
      {large && <ArrowUpRight aria-hidden className={arrowSize + ' ml-auto shrink-0 text-muted'} />}
    </a>
  );
}

export function SocialCard({
  links,
  discord,
  steam,
}: {
  links: SocialLinks;
  discord?: DiscordProfile | undefined;
  steam?: SteamProfile | undefined;
}) {
  const { t } = useTranslation();
  const platforms = visibleSocialPlatforms(links, discord, steam);
  return (
    <section className="flex h-full min-h-0 flex-col bg-[radial-gradient(ellipse_at_top_right,#6157cb66,transparent_80%),radial-gradient(ellipse_at_bottom_left,#296d8144,transparent_70%)] p-[8px] [--link-radius:calc(var(--tile-radius,var(--radius-card))_-_8px)]">
      <h2 className="sr-only">{t('profile.edit.socialLinks')}</h2>
      {!platforms.length ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 text-sm text-muted">
          <AtSign className="size-8 text-violet-300" />
          {t('profile.bento.empty')}
        </div>
      ) : (
        <ul className="grid scrollbar-thin min-h-0 flex-1 auto-rows-[minmax(32px,1fr)] grid-cols-1 gap-1.5 overflow-y-auto">
          {platforms.map((key) => {
            if (key === 'discord') {
              if (!discord) return null;
              return (
                <li key={key} className={rowContainer}>
                  <DiscordBadge profile={discord} large />
                </li>
              );
            }
            if (key === 'steam' && steam)
              return (
                <li key={key} className={rowContainer}>
                  <SteamBadge profile={steam} />
                </li>
              );
            const value = links[key]!;
            const label = SOCIAL_PLATFORMS[key].label;
            const url = new URL(value);
            const handle =
              key === 'website'
                ? url.hostname
                : url.pathname.split('/').filter(Boolean).at(-1) || url.hostname;
            const content = (
              <>
                <span className={'flex ' + logoSize}>
                  <SocialLogo platform={key} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="sr-only">{label} · </span>
                  <span className={'block truncate font-bold text-fg ' + handleSize}>{handle}</span>
                </span>
              </>
            );
            const style =
              'flex h-full min-h-8 items-center gap-2 border border-white/5 bg-white/5 px-2.5 py-1';
            return (
              <li key={key} className={rowContainer}>
                <a
                  href={url.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={
                    style +
                    ' transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-pink focus-visible:ring-inset'
                  }
                  title={value}
                >
                  {content}
                  <ArrowUpRight aria-hidden className={arrowSize + ' shrink-0 text-muted'} />
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function SteamBadge({ profile }: { profile: SteamProfile }) {
  return (
    <a
      href={'https://steamcommunity.com/profiles/' + profile.steamId}
      target="_blank"
      rel="noopener noreferrer"
      className="flex h-full min-w-0 items-center gap-2 rounded-cover border border-white/10 bg-white/5 px-2 py-1 squircle hover:bg-white/10"
    >
      <span className="relative shrink-0">
        <img src={profile.avatarUrl} alt="" className="size-8 rounded-full" />
        <span className="absolute -right-1 -bottom-1 rounded-full bg-ink text-sm">
          <SocialLogo platform="steam" />
        </span>
      </span>
      <span className="truncate text-sm font-bold">{profile.name}</span>
    </a>
  );
}
