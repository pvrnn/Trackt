import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      language: string;
      theme: 'dark';
      size: 'flexible';
      callback: (token: string) => void;
      'expired-callback': () => void;
      'error-callback': () => void;
    },
  ) => string | undefined;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

// Cloudflare refuses to run a proxied or self-hosted copy of this script.
const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

let loading: Promise<void> | null = null;

function loadTurnstile(): Promise<void> {
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      // Forgotten, so the next mount tries again rather than replaying the failure.
      loading = null;
      script.remove();
      reject(new Error('Turnstile failed to load'));
    };
    document.head.append(script);
  });
  return loading;
}

/**
 * Cloudflare's human check. `onToken` gets null when a token expires or the
 * check fails. A token is spent by the request that carries it: remount with a
 * new `key` to get another.
 */
export function TurnstileWidget({
  siteKey,
  onToken,
}: {
  siteKey: string;
  /** Must be stable: a new identity renders a new challenge. */
  onToken: (token: string | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const container = useRef<HTMLDivElement>(null);
  const language = i18n.language;

  useEffect(() => {
    let widgetId: string | undefined;
    let unmounted = false;
    loadTurnstile()
      .then(() => {
        if (unmounted || !container.current) return;
        widgetId = window.turnstile?.render(container.current, {
          sitekey: siteKey,
          language,
          theme: 'dark',
          size: 'flexible',
          callback: onToken,
          'expired-callback': () => onToken(null),
          'error-callback': () => onToken(null),
        });
      })
      .catch(() => onToken(null));
    return () => {
      unmounted = true;
      if (widgetId) window.turnstile?.remove(widgetId);
      onToken(null);
    };
  }, [siteKey, language, onToken]);

  // The widget's own height, held from the start so the button below does not jump.
  return (
    <div ref={container} role="group" aria-label={t('auth.captcha')} className="min-h-[65px]" />
  );
}
