import { createFileRoute } from '@tanstack/react-router';
import { BotPolicy } from '../components/marketing/BotPolicy';
export const Route = createFileRoute('/discord/privacy')({
  head: ({ match }) => ({
    meta: [
      { title: match.context.i18n.t('bot.privacy') + ' · ' + match.context.i18n.t('bot.title') },
    ],
  }),
  component: () => <BotPolicy policy="privacy" />,
});
