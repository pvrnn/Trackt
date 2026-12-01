import { useNotifications } from '@trackt/client';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import { Icon } from './Icon';
import { Touchable } from './Touchable';
import { color, layout, radius } from '../theme/tokens';
import { font } from '../theme/typography';

/** Home's bell: opens Notifications. The count is the only pink in the header. */
export function NotificationBell() {
  const { t } = useTranslation();
  const { data } = useNotifications();
  const unread = data?.unread ?? 0;
  return (
    <Touchable
      href="/notifications"
      style={styles.target}
      accessibilityLabel={t('notifications.bell', { count: unread })}
    >
      <Icon name="bell" color="#cfc9d8" size={22} />
      {unread > 0 ? (
        <View style={styles.badge}>
          <Text style={styles.count}>{unread > 99 ? '99+' : unread}</Text>
        </View>
      ) : null}
    </Touchable>
  );
}

const styles = StyleSheet.create({
  target: {
    minWidth: layout.touchTarget,
    minHeight: layout.touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: 4,
    right: 3,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.pink,
    borderWidth: 2,
    borderColor: color.ink,
  },
  count: {
    fontFamily: font.label,
    fontSize: 10,
    lineHeight: 12,
    color: color.onPrism,
    includeFontPadding: false,
  },
});
