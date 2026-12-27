import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

const sections = {
  terms: ['use', 'conduct', 'viewing', 'attendance', 'service'],
  privacy: ['identity', 'activity', 'picks', 'voice', 'storage', 'retention', 'rights'],
} as const;

export function BotPolicy({ policy }: { policy: keyof typeof sections }) {
  const { t } = useTranslation();
  return (
    <article className="mx-auto max-w-[740px] pt-12 leading-7">
      <p className="mb-3 text-sm font-bold tracking-label text-pink uppercase">{t('bot.title')}</p>
      <h1 className="font-heading text-[clamp(36px,6vw,68px)] leading-tight uppercase">
        {t(`bot.${policy}`)}
      </h1>
      <p className="mt-6">{t('bot.scope')}</p>
      {sections[policy].map((key) => (
        <section className="mt-8" key={key}>
          <h2 className="mb-2 text-xl font-bold">{t(`bot.${key}.title`)}</h2>
          <p className="text-muted">{t(`bot.${key}.body`)}</p>
        </section>
      ))}
      <div className="mt-8 flex flex-wrap gap-x-5 gap-y-2 text-sm text-pink underline underline-offset-4">
        {policy === 'terms' ? (
          <>
            <a href="https://discord.com/terms">{t('bot.discordTerms')}</a>
            <a href="https://discord.com/guidelines">{t('bot.guidelines')}</a>
            <Link to="/discord/privacy">{t('bot.privacy')}</Link>
          </>
        ) : (
          <>
            <a href="https://discord.com/privacy">{t('bot.discordPrivacy')}</a>
            <Link to="/discord/terms">{t('bot.terms')}</Link>
          </>
        )}
      </div>
    </article>
  );
}
