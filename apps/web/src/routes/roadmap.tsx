import { createFileRoute } from '@tanstack/react-router';
import { Circle, CircleCheck, CircleDot } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AuraBackground } from '../components/layout/AuraBackground';
import { MarketingNav } from '../components/layout/MarketingNav';
import { GlassCard } from '../components/ui/GlassCard';

export const Route = createFileRoute('/roadmap')({
  head: ({ match }) => ({ meta: [{ title: match.context.i18n.t('roadmap.pageTitle') }] }),
  component: RoadmapPage,
});

type RoadmapItem =
  'recommendations' | 'discordBot' | 'recommendationChat' | 'profiles' | 'onboarding' | 'imports';

const columns = [
  { status: 'planned', icon: Circle, colour: 'text-violet-300' },
  { status: 'inProgress', icon: CircleDot, colour: 'text-gold' },
  { status: 'shipped', icon: CircleCheck, colour: 'text-kind-game' },
] as const;

const roadmap: Record<(typeof columns)[number]['status'], readonly RoadmapItem[]> = {
  planned: ['recommendations', 'discordBot', 'recommendationChat'],
  inProgress: [],
  shipped: ['profiles', 'onboarding', 'imports'],
};

function RoadmapPage() {
  const { t } = useTranslation();
  return (
    <div className="relative min-h-screen bg-ink text-fg">
      <AuraBackground variant="app" />
      <MarketingNav />
      <main className="relative mx-auto max-w-[1360px] px-4 pt-12 pb-20 sm:px-10 sm:pt-18">
        <h1 className="font-heading text-[clamp(46px,8vw,88px)] leading-none uppercase">
          {t('nav.roadmap')}
        </h1>
        <p className="mt-4 max-w-xl text-lg text-pretty text-muted">{t('roadmap.intro')}</p>
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {columns.map(({ status, icon: Icon, colour }) => (
            <GlassCard
              key={status}
              as="section"
              aria-labelledby={'roadmap-' + status}
              className="min-w-0 p-5"
            >
              <h2
                id={'roadmap-' + status}
                className="flex items-center gap-2.5 font-label text-sm font-bold tracking-label uppercase"
              >
                <Icon aria-hidden className={'size-5 ' + colour} />
                {t(`roadmap.columns.${status}`)}
              </h2>
              {roadmap[status].length ? (
                <ul className="mt-5 grid gap-2.5">
                  {roadmap[status].map((item) => (
                    <li
                      key={item}
                      className="rounded-card-sm border border-white/8 bg-white/5 px-4 py-3 font-semibold"
                    >
                      {t(`roadmap.items.${item}`)}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-5 border-t border-divider pt-4 text-sm text-muted">
                  {t('roadmap.empty')}
                </p>
              )}
            </GlassCard>
          ))}
        </div>
      </main>
    </div>
  );
}
