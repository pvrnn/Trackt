import { createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/_auth/reset-password')({
  head: ({ match }) => ({ meta: [{ title: match.context.i18n.t('auth.reset.title') }] }),
  component: () => null,
});
