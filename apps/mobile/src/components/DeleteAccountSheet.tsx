import { authClient } from '../lib/auth-client';
import { deleteAccount, useDiscordLink } from '@trackt/client';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import { color, space } from '../theme/tokens';
import { type } from '../theme/typography';
import { Field } from './Field';
import { PrismButton } from './PrismButton';
import { Sheet, SheetError, useSheetController } from './Sheet';

// Discord-only accounts rely on Better Auth's fresh-session check.
export function DeleteAccountSheet({
  username,
  onDeleted,
  onClose,
}: {
  username: string;
  /** Called once the server has confirmed. The caller tears the session down. */
  onDeleted: () => void;
  onClose: () => void;
}) {
  const sheet = useSheetController(onClose);
  const { t } = useTranslation();
  const { data } = useDiscordLink();
  const discordOnly = data?.linked?.canUnlink === false;
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!discordOnly && !password) {
      setError(t('profile.deleteAccountSheet.passwordRequired'));
      return;
    }
    setError(null);
    setBusy(true);
    try {
      if (discordOnly) {
        const result = await authClient().deleteUser({});
        if (result.error || !result.data?.success)
          throw new Error(t('profile.deleteAccountSheet.discord'));
      } else {
        await deleteAccount(password);
      }
      // No `sheet.dismiss()`: the account is gone, every session with it, and
      // the caller is about to replace this whole tree with the login screen.
      // Playing an exit animation on the way out is 220ms of a screen that is
      // still fetching a profile that no longer exists.
      onDeleted();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('profile.deleteAccountSheet.failed'));
      setBusy(false);
    }
  };

  return (
    <Sheet
      title={t('profile.deleteAccountSheet.title')}
      subtitle={`@${username}`}
      controller={sheet}
    >
      <Text style={[type.body, styles.body]}>{t('profile.deleteAccountSheet.body')}</Text>
      {!discordOnly && (
        <Field
          label={t('profile.deleteAccountSheet.password')}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="current-password"
          textContentType="password"
          editable={!busy}
          returnKeyType="done"
          onSubmitEditing={() => void submit()}
        />
      )}
      {error ? <SheetError message={error} /> : null}
      <View style={styles.actions}>
        <PrismButton
          label={t('common.cancel')}
          variant="secondary"
          disabled={busy}
          onPress={sheet.dismiss}
          style={styles.action}
        />
        <PrismButton
          label={t('profile.deleteAccountSheet.confirm')}
          busy={busy}
          onPress={() => void submit()}
          style={styles.action}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    color: color.muted,
  },
  actions: {
    flexDirection: 'row',
    gap: space.md,
  },
  action: {
    flex: 1,
  },
});
