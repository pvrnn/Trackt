import { createFileRoute, Link, Outlet } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { AuraBackground } from '../components/layout/AuraBackground';
import { MarketingNav } from '../components/layout/MarketingNav';

export const Route = createFileRoute('/discord')({ component: DiscordLayout });

function DiscordLayout() {
  const { t } = useTranslation();
  return (
    <div className="relative min-h-screen bg-ink text-fg">
      <AuraBackground />
      <MarketingNav />
      <main className="relative mx-auto max-w-[1160px] px-4 pb-24 sm:px-10">
        <nav
          aria-label={t('bot.nav')}
          className="flex flex-wrap gap-x-5 gap-y-2 border-b border-divider pt-6 text-sm font-semibold text-muted sm:gap-x-8"
        >
          {(
            [
              ['/discord', 'guide'],
              ['/discord/terms', 'terms'],
              ['/discord/privacy', 'privacy'],
            ] as const
          ).map(([to, key]) => (
            <Link
              key={to}
              to={to}
              activeOptions={{ exact: true }}
              className="border-b-2 border-transparent pb-3 hover:text-fg aria-[current=page]:border-pink aria-[current=page]:text-pink"
            >
              {t(`bot.${key}`)}
            </Link>
          ))}
        </nav>
        <Outlet />
        <footer className="mt-12 border-t border-divider pt-7 text-sm leading-relaxed text-muted">
          <a
            className="font-bold text-fg underline underline-offset-4 hover:text-pink"
            href="https://github.com/pvrnn/Trackt/issues/new"
          >
            {t('bot.support')}
          </a>
          <p className="mt-2 max-w-2xl">{t('bot.private')}</p>
        </footer>
      </main>
    </div>
  );
}
