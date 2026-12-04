import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { CaptchaConfigSchema } from '@trackt/shared';

const WidgetQuerySchema = z.object({
  lang: z
    .string()
    .regex(/^[a-z]{2}(-[a-z]{2})?$/i)
    .default('auto'),
});

/**
 * The Turnstile widget alone on a page, for the mobile app's WebView: Turnstile
 * has no native SDK, and its token is only valid from this instance's hostname.
 * Reports `{ token }`, null once the token expires or the check fails.
 */
function widgetPage(siteKey: string, lang: string): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Trackt</title>
<style>html, body { margin: 0; background: transparent; }</style>
</head>
<body>
<div id="widget"></div>
<script>
function report(token) {
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify({ token: token }));
}
function ready() {
  turnstile.render('#widget', {
    sitekey: '${siteKey}',
    language: '${lang}',
    theme: 'dark',
    size: 'flexible',
    callback: report,
    'expired-callback': function () { report(null); },
    'error-callback': function () { report(null); },
  });
}
</script>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=ready" async defer></script>
</body>
</html>
`;
}

export const captchaRoutes: FastifyPluginAsyncZod = async (app) => {
  const siteKey = app.deps.env.TURNSTILE_SITE_KEY ?? null;

  app.get(
    '/captcha',
    { schema: { tags: ['auth'], response: { 200: CaptchaConfigSchema } } },
    async () => ({ turnstileSiteKey: siteKey }),
  );

  app.get(
    '/captcha/widget',
    { schema: { hide: true, querystring: WidgetQuerySchema } },
    async (request, reply) => {
      if (!siteKey) return reply.status(404).send({ error: 'captcha not configured' });
      return reply
        .type('text/html; charset=utf-8')
        .header('content-security-policy', "frame-ancestors 'none'")
        .send(widgetPage(siteKey, request.query.lang));
    },
  );
};
