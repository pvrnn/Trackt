import { createFileRoute } from '@tanstack/react-router';
import { CalendarClock, Vote, Radio, UserRound, Settings2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Pip } from '../components/pip/Pip';
import { GlassCard } from '../components/ui/GlassCard';

export const Route = createFileRoute('/discord/')({
  head: ({ match }) => ({ meta: [{ title: match.context.i18n.t('bot.title') }] }),
  component: BotGuide,
});

const sections = [
  ['vote', Vote, ['/watchparty suggest']],
  ['schedule', CalendarClock, ['/watchparty create']],
  ['account', UserRound, ['/connect', '/link', '/unlink', '/profile']],
  ['news', Radio, ['/newsfeed set', '/newsfeed list', '/newsfeed remove']],
  ['setup', Settings2, ['/watchparty timezone', '/ping']],
] as const;

function BotGuide() {
  const { t } = useTranslation();
  return (
    <>
      <header className="grid items-center gap-8 py-12 md:grid-cols-2 md:py-20">
        <div>
          <h1 className="font-heading text-[clamp(48px,6.1vw,84px)] leading-[1.08] uppercase">
            Trackt <span className="block text-[#aaaaff]">{t('bot.onDiscord')}</span>
          </h1>
          <p className="mt-5 max-w-md text-lg leading-relaxed text-pretty text-muted">
            {t('bot.intro')}
          </p>
          <a
            className="mt-5 inline-block text-sm font-semibold text-indigo-200 underline underline-offset-4 hover:text-fg"
            href="https://github.com/pvrnn/Trackt/tree/main/apps/discord"
          >
            {t('marketing.discord.cta')} ↗
          </a>
        </div>
        <GlassCard
          as="figure"
          className="relative mt-8 min-w-0 bg-linear-to-br from-indigo-400/15 to-transparent p-5 shadow-xl sm:p-7"
        >
          <figcaption className="mb-5 pr-20 text-xs font-bold tracking-label text-muted uppercase">
            {t('bot.example')}
          </figcaption>
          <div className="absolute -top-14 right-1 sm:-top-20 sm:right-3">
            <Pip pose="Listen" className="size-28 drop-shadow-[0_8px_24px_#ad70ed55] sm:size-36" />
          </div>
          <code className="block rounded-xl border border-white/10 bg-ink/75 p-4 text-sm leading-7 text-indigo-200">
            /watchparty suggest <span className="text-fg">type:movie start:21:00 count:5</span>
          </code>
          <p className="mt-4 text-sm leading-relaxed text-muted">{t('bot.exampleText')}</p>
        </GlassCard>
      </header>
      {sections.map(([key, Icon, commands]) => (
        <section
          key={key}
          className="grid gap-5 border-t border-divider py-8 md:grid-cols-[2fr_3fr] md:gap-10"
        >
          <div>
            <h2 className="flex items-center gap-3 text-xl font-bold">
              <Icon aria-hidden className="size-5 shrink-0 text-pink" />
              {t(`bot.${key}.title`)}
            </h2>
            <div className="mt-4 flex flex-wrap gap-2">
              {commands.map((command) => (
                <code
                  key={command}
                  className="rounded-md bg-white/6 px-2 py-1 text-sm text-indigo-200"
                >
                  {command}
                </code>
              ))}
            </div>
          </div>
          <div className="space-y-3 leading-relaxed text-muted">
            <p>{t(`bot.${key}.body`)}</p>
            <p>{t(`bot.${key}.detail`)}</p>
          </div>
        </section>
      ))}
    </>
  );
}
