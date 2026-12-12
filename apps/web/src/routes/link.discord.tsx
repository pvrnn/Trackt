import { createFileRoute, Link } from '@tanstack/react-router';
import { Trans, useTranslation } from 'react-i18next';
import { useDiscordLinkCode, useLinkDiscord } from '@trackt/client';
import { AppNav } from '../components/layout/AppNav';
import { AuraBackground } from '../components/layout/AuraBackground';
import { Button, buttonClassName } from '../components/ui/Button';
import { GlassCard } from '../components/ui/GlassCard';
import { useAuthedPage } from '../lib/auth-client';

/** Where the bot's `/link` button lands: confirm which Discord account joins this Trackt account. */
export const Route = createFileRoute('/link/discord')({
  head: ({ match }) => ({ meta: [{ title: match.context.i18n.t('meta.linkDiscord') }] }),
  validateSearch: (search: Record<string, unknown>): { code?: string } => ({
    code: typeof search.code === 'string' ? search.code : undefined,
  }),
  component: LinkDiscordPage,
});

const name = <span className="font-semibold text-fg" />;

function LinkDiscordPage() {
  const { t } = useTranslation();
  const { isPending, navUser } = useAuthedPage();
  const { code } = Route.useSearch();
  const { data: preview, isPending: previewPending, isError } = useDiscordLinkCode(code);
  const link = useLinkDiscord();

  if (isPending || !navUser) return <div className="min-h-screen bg-ink" />;

  const backToProfile = { to: '/users/$username', params: { username: navUser.username } } as const;

  let body;
  if (link.data?.linked) {
    body = (
      <>
        <p className="text-[15px] text-muted">
          <Trans
            i18nKey="profile.discord.linked"
            values={{ discord: link.data.linked.discordUsername }}
            components={{ name, cmd: <code className="text-pink" /> }}
          />
        </p>
        <Link {...backToProfile} className={buttonClassName({ variant: 'secondary' })}>
          {t('profile.discord.back')}
        </Link>
      </>
    );
  } else if (!code || (!previewPending && !preview)) {
    body = (
      <p className="text-[15px] text-muted">
        {isError ? t('profile.discord.unreachable') : t('profile.discord.expired')}
      </p>
    );
  } else if (!preview) {
    body = <div className="h-20" aria-busy />;
  } else {
    body = (
      <>
        <p className="text-[15px] text-muted">
          <Trans
            i18nKey="profile.discord.confirm"
            values={{ discord: preview.discordUsername, username: navUser.username }}
            components={{ name }}
          />
        </p>
        {link.isError && (
          <p role="alert" className="text-sm text-red-400">
            {t('profile.discord.failed')}
          </p>
        )}
        <div className="flex gap-3">
          <Button onClick={() => link.mutate(code)} disabled={link.isPending}>
            {link.isPending ? t('profile.discord.linking') : t('profile.discord.link')}
          </Button>
          <Link {...backToProfile} className={buttonClassName({ variant: 'ghost' })}>
            {t('profile.discord.cancel')}
          </Link>
        </div>
      </>
    );
  }

  return (
    <div className="min-h-screen bg-ink text-fg">
      <AuraBackground variant="app" />
      <div className="relative">
        <AppNav user={navUser} />
        <main className="mx-auto flex max-w-[640px] flex-col gap-6 px-5 pt-16 pb-20 sm:px-10">
          <h1 className="font-heading text-[44px] leading-none uppercase">
            {t('profile.discord.title')}
          </h1>
          <GlassCard className="flex flex-col gap-5 rounded-card-sm px-6 py-6">{body}</GlassCard>
        </main>
      </div>
    </div>
  );
}
