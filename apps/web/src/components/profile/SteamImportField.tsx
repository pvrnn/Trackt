import { connectSteam, useProfileSummary, useSteamLink } from '@trackt/client';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { SocialLogo } from './SocialCard';

export function SteamImportField({
  profile,
  onProfile,
}: {
  profile: string;
  onProfile: (value: string) => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { data, refetch } = useSteamLink();
  const { data: summary } = useProfileSummary();
  const linked = data?.linked;
  const saved = summary?.user.socialLinks.steam ?? summary?.user.hiddenSocialLinks?.steam;
  const url = linked
    ? 'https://steamcommunity.com/profiles/' + linked.steamId
    : saved && /^https?:\/\/(?:www\.)?steamcommunity\.com\/(?:id|profiles)\//i.test(saved)
      ? saved
      : null;
  const [popup, setPopup] = useState<Window | null>(null);
  const [failed, setFailed] = useState(false);

  // The existing OpenID callback returns to the viewer's profile. Keep the
  // wizard in its original tab and trust only the authenticated status API.
  useEffect(() => {
    if (!popup) return;
    const timer = window.setInterval(() => {
      if (!popup.closed) {
        try {
          const location = popup.location;
          if (
            location.origin !== window.location.origin ||
            !location.pathname.startsWith('/users/') ||
            !new URLSearchParams(location.search).has('steam')
          )
            return;
          popup.close();
        } catch {
          return;
        } // Still on Steam.
      }
      window.clearInterval(timer);
      setPopup(null);
      void refetch().then(({ data, isError }) => {
        setFailed(isError || !data?.linked);
        if (data?.linked) {
          void client.invalidateQueries({ queryKey: ['profile'] });
          void client.invalidateQueries({ queryKey: ['public-profile'] });
        }
      });
    }, 500);
    return () => window.clearInterval(timer);
  }, [popup, refetch, client]);

  async function connect() {
    setFailed(false);
    const child = window.open('about:blank', '_blank', 'popup,width=720,height=800');
    if (!child) {
      setFailed(true);
      return;
    }
    child.opener = null;
    setPopup(child);
    try {
      const target = await connectSteam();
      if (!child.closed) child.location.replace(target);
    } catch {
      child.close();
      setPopup(null);
      setFailed(true);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {url && (
        <Button type="button" variant="secondary" onClick={() => onProfile(url)}>
          <SocialLogo platform="steam" />
          <span className="truncate">
            {linked
              ? t('profile.import.choose.steamUse', { name: linked.name })
              : t('profile.import.choose.steamSaved')}
          </span>
        </Button>
      )}
      {!linked && data?.enabled && (
        <Button type="button" variant="secondary" disabled={!!popup} onClick={() => void connect()}>
          <SocialLogo platform="steam" />
          {t(popup ? 'profile.import.choose.steamWaiting' : 'profile.import.choose.steamConnect')}
        </Button>
      )}
      {failed && !linked && (
        <p role="alert" className="text-sm text-red-300">
          {t('profile.import.choose.steamError')}
        </p>
      )}
      <Input
        label={t('onboarding.import.steam')}
        name="importProfile"
        value={profile}
        autoComplete="off"
        placeholder={t('profile.import.choose.placeholder.steam')}
        onChange={(event) => onProfile(event.target.value)}
      />
      <p className="text-xs leading-relaxed text-muted">{t('profile.import.choose.steamHint')}</p>
    </div>
  );
}
