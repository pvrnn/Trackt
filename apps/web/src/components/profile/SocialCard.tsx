import { ArrowUpRight, AtSign, Globe } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  SOCIAL_PLATFORM_KEYS,
  SOCIAL_PLATFORMS,
  type SocialLinks,
  type SocialPlatform,
} from '@trackt/shared';

// Brand artwork from Simple Icons 13.21.0 (https://simpleicons.org).
const colours = {
  discord: '#8995ff',
  instagram: '#fa78ad',
  x: '#ededff',
  steam: '#68c6ff',
  letterboxd: '#57df93',
  myanimelist: '#88aaff',
  anilist: '#66dfff',
  reddit: '#ff9265',
  bluesky: '#77baff',
};

export function SocialLogo({ platform }: { platform: SocialPlatform }) {
  if (platform === 'website') return <Globe aria-hidden className="size-[1em] shrink-0" />;
  return (
    <span
      aria-hidden
      className="inline-block size-[1em] shrink-0"
      style={{
        backgroundColor: colours[platform],
        mask: `url(/social/${platform}.svg) center / contain no-repeat`,
      }}
    />
  );
}

export function SocialCard({ links }: { links: SocialLinks }) {
  const { t } = useTranslation();
  const platforms = SOCIAL_PLATFORM_KEYS.filter((key) => links[key]);
  return (
    <section className="flex h-full flex-col gap-3 bg-[radial-gradient(ellipse_at_top_right,#6157cb66,transparent_80%),radial-gradient(ellipse_at_bottom_left,#296d8144,transparent_70%)] p-[clamp(10px,6cqmin,20px)]">
      <h2 className="bento-title">{t('profile.edit.socialLinks')}</h2>
      {!platforms.length ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-muted">
          <AtSign className="size-8 text-violet-300" />
          {t('profile.bento.empty')}
        </div>
      ) : (
        <ul className="grid scrollbar-thin flex-1 auto-rows-[minmax(48px,1fr)] grid-cols-[repeat(auto-fit,minmax(min(100%,152px),1fr))] gap-2 overflow-y-auto">
          {platforms.map((key) => {
            const value = links[key]!;
            const label = SOCIAL_PLATFORMS[key].label;
            const url = key === 'discord' ? null : new URL(value);
            const handle = url
              ? key === 'website'
                ? url.hostname
                : url.pathname.split('/').filter(Boolean).at(-1) || url.hostname
              : value;
            const content = (
              <>
                <span className="flex text-xl">
                  <SocialLogo platform={key} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-bold">{label}</span>
                  <span className="block truncate text-xs text-muted">{handle}</span>
                </span>
              </>
            );
            const style =
              'flex h-full items-center gap-2 rounded-xl border border-white/5 bg-white/5 px-2.5';
            return (
              <li key={key} className="min-w-0">
                {url ? (
                  <a
                    href={url.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={style + ' transition hover:bg-white/10'}
                    title={value}
                  >
                    {content}
                    <ArrowUpRight size={14} className="shrink-0 text-muted" />
                  </a>
                ) : (
                  <div title={value} className={style + ' select-all'}>
                    {content}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
