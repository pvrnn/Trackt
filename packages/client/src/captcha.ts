import { useQuery } from '@tanstack/react-query';
import { CaptchaConfigSchema, type CaptchaConfig } from '@trackt/shared';
import { http } from './runtime.js';

/** The header better-auth's captcha plugin reads the token from. */
export function captchaHeaders(token: string | null): Record<string, string> {
  return token ? { 'x-captcha-response': token } : {};
}

/** Turnstile's site key, or null while loading and on an instance that asks for no check. */
export function useTurnstileSiteKey(): string | null {
  const { data } = useQuery({
    queryKey: ['captcha'],
    queryFn: async (): Promise<CaptchaConfig> => {
      const response = await http().get('captcha', { throwHttpErrors: false });
      // An instance older than the endpoint has no captcha to pass.
      if (response.status === 404) return { turnstileSiteKey: null };
      if (!response.ok) throw new Error(`captcha responded ${response.status}`);
      return CaptchaConfigSchema.parse(await response.json());
    },
    // Mobile persists the cache: a remembered "no captcha" must not outlive the keys being set.
    staleTime: 0,
  });
  return data?.turnstileSiteKey ?? null;
}
