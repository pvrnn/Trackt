import { ClientOnly, Link, useLocation } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { authClient } from '../../lib/auth-client';
import { PasswordToggle } from './AuthControls';

export function ResetPasswordForm() {
  const token = useLocation({ select: (location) => location.hash });
  return (
    <ClientOnly>
      <Recovery key={token} token={token} />
    </ClientOnly>
  );
}

function Recovery({ token }: { token: string }) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setError('');
    setBusy(true);
    try {
      const result = token
        ? await authClient.resetPassword({ token, newPassword: String(data.get('password')) })
        : await authClient.requestPasswordReset({ email: String(data.get('email')).trim() });
      if (result.error) {
        setError(
          t(result.error.code === 'INVALID_TOKEN' ? 'auth.reset.invalid' : 'auth.reset.failed'),
        );
      } else setDone(true);
    } catch {
      setError(t('auth.reset.failed'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <h1 className="m-0 font-display text-[56px] leading-[0.95] font-normal uppercase">
        {t('auth.reset.title')}
      </h1>
      {done ? (
        <p role="status">{t(token ? 'auth.reset.success' : 'auth.reset.sent')}</p>
      ) : (
        <form method="post" onSubmit={submit} className="flex flex-col gap-6">
          {token ? (
            <Input
              label={t('auth.reset.newPassword')}
              name="password"
              autoComplete="new-password"
              type={shown ? 'text' : 'password'}
              required
              minLength={8}
              maxLength={128}
              placeholder={t('auth.validation.passwordLength', { min: 8 })}
              trailing={<PasswordToggle shown={shown} onToggle={() => setShown(!shown)} />}
            />
          ) : (
            <Input
              label={t('auth.fields.email')}
              name="email"
              type="email"
              autoComplete="email"
              required
              placeholder="you@example.com"
            />
          )}
          {error && (
            <p role="alert" className="text-sm text-red-400">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" disabled={busy}>
            {t(token ? 'auth.reset.save' : 'auth.reset.send')}
          </Button>
        </form>
      )}
      {error && token && (
        <Link className="text-pink" to="/reset-password" hash="">
          {t('auth.reset.retry')}
        </Link>
      )}
      <Link className="text-pink" to="/login">
        {t('auth.switchToLogin.action')}
      </Link>
    </>
  );
}
