import {
  ArrowUpRight,
  AtSign,
  Camera,
  MessageCircle,
  Gamepad2,
  Globe,
  Film,
  BookOpen,
  Play,
  MessagesSquare,
  Cloud,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SOCIAL_PLATFORM_KEYS, SOCIAL_PLATFORMS, type SocialLinks } from '@trackt/shared';

const icons = {
  discord: [MessageCircle, '#8995ff'],
  instagram: [Camera, '#fa78ad'],
  x: [AtSign, '#ededff'],
  steam: [Gamepad2, '#68c6ff'],
  letterboxd: [Film, '#57df93'],
  myanimelist: [BookOpen, '#88aaff'],
  anilist: [Play, '#66dfff'],
  reddit: [MessagesSquare, '#ff9265'],
  website: [Globe, '#eabfff'],
  bluesky: [Cloud, '#77baff'],
} as const;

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
            const [Icon, color] = icons[key];
            const label = SOCIAL_PLATFORMS[key].label;
            const url = key === 'discord' ? null : new URL(value);
            const handle = url
              ? key === 'website'
                ? url.hostname
                : url.pathname.split('/').filter(Boolean).at(-1) || url.hostname
              : value;
            const content = (
              <>
                <Icon size={18} style={{ color }} className="shrink-0" />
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
