import { useQueryClient } from '@tanstack/react-query';
import {
  useDiscordEnabled,
  useDiscordLink,
  useDiscordVisibility,
  discordLinkKey,
} from '@trackt/client';
import type { DiscordLinkStatus, DiscordProfile } from '@trackt/shared';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Pressable, Switch, Text, View } from 'react-native';
import { authClient } from '../lib/auth-client';
import { color, space } from '../theme/tokens';
import { type } from '../theme/typography';
import { Avatar } from './Avatar';
import { PrismButton } from './PrismButton';

export function DiscordBadge({ profile }: { profile: DiscordProfile }) {
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => void Linking.openURL('https://discord.com/users/' + profile.discordUserId)}
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}
    >
      <Avatar image={profile.avatarUrl} name={profile.discordUsername} size={36} />
      <View style={{ flexShrink: 1 }}>
        <Text numberOfLines={1} style={[type.body, { color: color.fg }]}>
          {profile.displayName ?? 'Discord'}
        </Text>
        <Text numberOfLines={1} style={[type.bodySm, { color: color.muted }]}>
          Discord · @{profile.discordUsername}
        </Text>
      </View>
    </Pressable>
  );
}

export function DiscordAction({ mode }: { mode: 'login' | 'register' | 'link' | 'unlink' }) {
  const { t } = useTranslation();
  const enabled = useDiscordEnabled();
  const router = useRouter();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!enabled && mode !== 'unlink') return null;
  const labels = {
    login: 'auth.discordLogin',
    register: 'auth.discordRegister',
    link: 'auth.discordConnect',
    unlink: 'auth.discordUnlink',
  } as const;
  async function run() {
    setBusy(true);
    setFailed(false);
    try {
      const auth = authClient();
      if (mode === 'link' || mode === 'unlink') {
        const result =
          mode === 'link'
            ? await auth.linkSocial({
                provider: 'discord',
                callbackURL: '/profile',
                errorCallbackURL: '/profile',
              })
            : await auth.unlinkAccount({ providerId: 'discord' });
        if (result.error) setFailed(true);
        await Promise.all(
          [discordLinkKey, ['profile'], ['public-profile']].map((queryKey) =>
            client.invalidateQueries({ queryKey }),
          ),
        );
        if (
          mode === 'link' &&
          !client.getQueryData<DiscordLinkStatus>(discordLinkKey)?.linked?.profile
        )
          setFailed(true);
      } else {
        const result = await auth.signIn.social({
          provider: 'discord',
          callbackURL: mode === 'register' ? '/onboarding' : '/home',
          newUserCallbackURL: '/onboarding',
          errorCallbackURL: '/login',
        });
        const { data } = await auth.getSession();
        if (result.error || !data) setFailed(true);
        else router.replace(mode === 'register' ? '/onboarding' : '/home');
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PrismButton
        variant="secondary"
        label={t(labels[mode])}
        busy={busy}
        onPress={() => void run()}
      />
      {failed && (
        <Text accessibilityRole="alert" style={[type.bodySm, { color: color.pink }]}>
          {t(
            mode === 'unlink'
              ? 'auth.discordUnlinkError'
              : mode === 'link'
                ? 'auth.discordLinkError'
                : 'auth.discordError',
          )}
        </Text>
      )}
    </>
  );
}

export function DiscordSettings() {
  const { data } = useDiscordLink();
  const visibility = useDiscordVisibility();
  const { t } = useTranslation();
  const profile = data?.linked?.profile;
  if (!profile) return <DiscordAction mode="link" />;
  return (
    <>
      <DiscordBadge profile={profile} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <Text style={[type.bodySm, { flex: 1, color: color.fg }]}>{t('auth.discordShow')}</Text>
        <Switch
          value={!!data.linked?.visible}
          disabled={visibility.isPending}
          onValueChange={(value) => visibility.mutate(value)}
        />
      </View>
      {data.linked?.canUnlink && <DiscordAction mode="unlink" />}
    </>
  );
}
