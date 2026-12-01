import {
  emphasizeTitle,
  formatNewsDate,
  groupNotifications,
  notificationAge,
  notificationType,
  unreadIds,
  useMarkNotificationsRead,
  useNotifications,
  type NotificationAge,
} from '@trackt/client';
import type { Notification } from '@trackt/shared';
import { useRouter, type Href } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '../../src/components/Avatar';
import { BrandTile } from '../../src/components/BrandTile';
import { Cover } from '../../src/components/Cover';
import { Icon } from '../../src/components/Icon';
import { BackButton } from '../../src/components/HeaderControls';
import { EmptyState, Loading, PageFrame, pullToRefresh } from '../../src/components/Page';
import { PrismText } from '../../src/components/PrismText';
import { intlLocale } from '../../src/i18n';
import { useFriendActions } from '../../src/lib/friends';
import { useWriteFailedToast } from '../../src/lib/toast';
import { color, layout, radius, space, surface, text } from '../../src/theme/tokens';
import { font, type } from '../../src/theme/typography';

/**
 * Notifications, pushed from the bell on Home (`Mobile App.dc.html`): the same
 * rows and read state as the web panel, with ALL / UNREAD and READ ALL.
 */
export default function NotificationsScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const { data, isPending, isError, refetch, isRefetching } = useNotifications();
  const markRead = useMarkNotificationsRead();
  const [unreadOnly, setUnreadOnly] = useState(false);

  const unread = unreadIds(data);
  const visible = (data?.notifications ?? []).filter((item) => !unreadOnly || !item.read);
  const groups = groupNotifications(visible, new Date());

  return (
    <PageFrame>
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + space.sm, paddingBottom: insets.bottom + space.xxl },
        ]}
        refreshControl={pullToRefresh(isRefetching, () => void refetch())}
      >
        <View style={styles.back}>
          <BackButton style={styles.backButton} />
          <Text style={[type.eyebrow, text.muted]}>{t('notifications.back')}</Text>
        </View>

        <View style={styles.head}>
          <Text style={[type.title, text.fg]}>{t('notifications.title').toUpperCase()}</Text>
          <View style={styles.shrink}>
            <PrismText style={type.eyebrow}>
              {unread.length > 0
                ? t('notifications.unreadCount', { count: unread.length })
                : t('notifications.caughtUp')}
            </PrismText>
          </View>
        </View>

        <View style={styles.controls}>
          <View style={styles.segment} accessibilityRole="tablist">
            <Segment
              label={t('notifications.filterAll')}
              active={!unreadOnly}
              onPress={() => setUnreadOnly(false)}
            />
            <Segment
              label={t('notifications.filterUnread', { count: unread.length })}
              active={unreadOnly}
              onPress={() => setUnreadOnly(true)}
            />
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={unread.length === 0}
            onPress={() => markRead.mutate(unread)}
            style={({ pressed }) => [styles.readAll, { opacity: pressed ? 0.7 : 1 }]}
          >
            <Text
              style={[type.eyebrow, unread.length > 0 ? text.pinkInk : text.faint]}
              numberOfLines={1}
            >
              {t('notifications.readAll')}
            </Text>
          </Pressable>
        </View>

        {isPending ? (
          <Loading />
        ) : isError && !data ? (
          <EmptyState title={t('media.loadFailed.title')} body={t('notifications.unavailable')} />
        ) : groups.length === 0 ? (
          <Text style={[type.bodySm, text.dim, styles.empty]}>{t('notifications.empty')}</Text>
        ) : (
          groups.map(({ group, items }) => (
            <View key={group}>
              <Text style={[styles.group, text.dim]}>{t(`notifications.group.${group}`)}</Text>
              {items.map((item) => (
                <NotificationRow
                  key={item.id}
                  item={item}
                  onRead={() => {
                    if (!item.read) markRead.mutate([item.id]);
                  }}
                />
              ))}
            </View>
          ))
        )}
      </ScrollView>
    </PageFrame>
  );
}

function Segment({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[styles.segmentButton, active && styles.segmentActive]}
    >
      <Text style={[type.eyebrow, active ? text.onPrism : text.muted]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

function useAgeLabel() {
  const { t, i18n } = useTranslation();
  const locale = intlLocale(i18n.language);
  return (age: NotificationAge) => {
    switch (age.unit) {
      case 'now':
        return t('notifications.age.now');
      case 'minutes':
        return t('notifications.age.minutes', { count: age.count });
      case 'hours':
        return t('notifications.age.hours', { count: age.count });
      case 'yesterday':
        return t('notifications.age.yesterday');
      case 'weekday':
        return new Intl.DateTimeFormat(locale, { weekday: 'short' })
          .format(age.date)
          .replace('.', '')
          .toLocaleUpperCase(locale);
      case 'date':
        return formatNewsDate(age.date.toISOString(), locale);
    }
  };
}

const TYPE_COLOR = { news: color.gold, friend: color.pinkInk, import: color.pinkInk } as const;

function NotificationRow({ item, onRead }: { item: Notification; onRead: () => void }) {
  const { t } = useTranslation();
  const ageLabel = useAgeLabel();
  const kind = notificationType(item);
  return (
    <Pressable
      onPress={onRead}
      accessibilityHint={item.read ? undefined : t('notifications.unreadMark')}
      style={({ pressed }) => [
        styles.row,
        !item.read && styles.rowUnread,
        pressed && styles.rowPressed,
      ]}
    >
      {item.read ? null : <View style={styles.dot} />}
      <View style={styles.icon}>
        <RowIcon item={item} />
      </View>
      <View style={styles.body}>
        <Text style={styles.text}>
          <RowText item={item} />
        </Text>
        <Text style={styles.meta}>
          <Text style={{ color: TYPE_COLOR[kind] }}>{t(`notifications.type.${kind}`)}</Text>
          {` · ${ageLabel(notificationAge(item.at, new Date()))}`}
        </Text>
        <RowActions item={item} onRead={onRead} />
      </View>
    </Pressable>
  );
}

function RowIcon({ item }: { item: Notification }) {
  switch (item.kind) {
    case 'friend_request':
    case 'friend_accepted':
      return <Avatar name={item.user.username} image={item.user.image} size={40} />;
    case 'import_done':
    case 'import_failed':
      return <BrandTile source={item.source} label={item.sourceLabel} size={40} />;
    case 'news':
      return (
        <Cover
          kind={item.media.kind}
          title={item.media.title}
          coverUrl={item.article.coverUrl ?? item.media.coverUrl}
          width={34}
          showTitle={false}
        />
      );
  }
}

function Strong({ children }: { children: ReactNode }) {
  return <Text style={styles.strong}>{children}</Text>;
}

function RowText({ item }: { item: Notification }) {
  const { t } = useTranslation();
  switch (item.kind) {
    case 'friend_request':
      return (
        <>
          <Strong>{item.user.name}</Strong>
          {t('notifications.friendRequest.text')}
          {item.titlesInCommon > 0
            ? t('notifications.friendRequest.common', { count: item.titlesInCommon })
            : ''}
        </>
      );
    case 'friend_accepted':
      return (
        <>
          <Strong>{item.user.name}</Strong>
          {t('notifications.friendAccepted.text')}
        </>
      );
    case 'import_done':
      return (
        <>
          {t('notifications.import.pre')}
          <Strong>{t('notifications.import.name', { source: item.sourceLabel })}</Strong>
          {t('notifications.import.done', { matched: item.matched, total: item.total })}
          {item.waiting > 0 ? t('notifications.import.waiting', { count: item.waiting }) : ''}
        </>
      );
    case 'import_failed':
      return (
        <>
          {t('notifications.import.pre')}
          <Strong>{t('notifications.import.name', { source: item.sourceLabel })}</Strong>
          {t('notifications.import.failed')}
        </>
      );
    case 'news': {
      const { pre, strong, post } = emphasizeTitle(item.article.title, item.media.title);
      return (
        <>
          {pre}
          <Strong>{strong}</Strong>
          {post}
        </>
      );
    }
  }
}

function RowActions({ item, onRead }: { item: Notification; onRead: () => void }) {
  const { t } = useTranslation();
  const router = useRouter();
  const writeFailed = useWriteFailedToast();
  const friends = useFriendActions((cause) => writeFailed(cause, t('social.errors.save')));

  const go = (href: Href, label: string) => (
    <Pressable
      accessibilityRole="link"
      onPress={() => {
        onRead();
        router.push(href);
      }}
      hitSlop={space.sm}
      style={styles.action}
    >
      <View style={styles.linkRow}>
        <Text style={[type.eyebrow, text.pinkInk]}>{label}</Text>
        <Icon name="arrow-right" color={color.pinkInk} size={13} />
      </View>
    </Pressable>
  );

  switch (item.kind) {
    case 'friend_request': {
      if (item.accepted || friends.accept.isSuccess) {
        return (
          <View style={[styles.linkRow, styles.settled]}>
            <Icon name="check" color={color.kindGame} size={13} />
            <Text style={[type.eyebrow, { color: color.kindGame }]}>
              {t('notifications.friendRequest.accepted')}
            </Text>
          </View>
        );
      }
      if (friends.remove.isPending || friends.remove.isSuccess) {
        return (
          <Text style={[type.eyebrow, text.dim, styles.settled]}>
            {t('notifications.friendRequest.ignored')}
          </Text>
        );
      }
      return (
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            disabled={friends.busy}
            onPress={() => {
              onRead();
              friends.acceptFrom(item.user.id);
            }}
            style={({ pressed }) => [
              styles.primary,
              { opacity: pressed || friends.busy ? 0.7 : 1 },
            ]}
          >
            <Text style={[type.eyebrow, text.onPrism]}>
              {t('notifications.friendRequest.accept')}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={friends.busy}
            onPress={() => {
              onRead();
              friends.removeFrom(item.user.id);
            }}
            style={styles.action}
          >
            <Text style={[type.eyebrow, text.muted]}>
              {t('notifications.friendRequest.ignore')}
            </Text>
          </Pressable>
        </View>
      );
    }
    case 'friend_accepted':
      return go(
        { pathname: '/users/[username]', params: { username: item.user.username } },
        t('notifications.friendAccepted.profile'),
      );
    case 'import_done':
      return go('/history', t('notifications.import.history'));
    case 'import_failed':
      return go('/profile', t('notifications.import.why'));
    case 'news':
      return go(
        { pathname: '/news/[slug]', params: { slug: item.article.slug } },
        t('notifications.news.read'),
      );
  }
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: layout.gutter - space.sm,
    gap: space.sm + 2,
  },
  back: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: layout.touchTarget,
    paddingLeft: space.sm,
  },
  backButton: {
    marginLeft: -12,
  },
  head: {
    gap: space.xs,
    paddingHorizontal: space.sm,
  },
  // PrismText sizes itself to its mask, so it needs a shrink-to-fit parent.
  shrink: {
    alignSelf: 'flex-start',
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm + 2,
    paddingHorizontal: space.sm,
  },
  segment: {
    flex: 1,
    flexDirection: 'row',
    gap: space.xs,
    padding: space.xs,
    borderRadius: 10,
    backgroundColor: surface.glass,
    borderWidth: 1,
    borderColor: surface.glassBorder,
  },
  segmentButton: {
    flex: 1,
    height: 36,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentActive: {
    backgroundColor: color.fg,
  },
  readAll: {
    minHeight: layout.touchTarget,
    justifyContent: 'center',
    paddingHorizontal: space.xs,
  },
  group: {
    fontFamily: font.label,
    fontSize: 10,
    letterSpacing: 1.2,
    paddingTop: space.md + 2,
    paddingBottom: space.xs,
    paddingLeft: 22,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingVertical: space.md + 2,
    paddingRight: space.lg,
    paddingLeft: 22,
    borderRadius: radius.cardSm,
  },
  rowUnread: {
    backgroundColor: 'rgba(217,107,176,0.07)',
  },
  rowPressed: {
    backgroundColor: surface.glass,
  },
  dot: {
    position: 'absolute',
    left: space.sm,
    top: 30,
    width: 7,
    height: 7,
    borderRadius: radius.pill,
    backgroundColor: color.pink,
  },
  icon: {
    width: 40,
    alignItems: 'center',
  },
  body: {
    flex: 1,
    gap: 5,
  },
  text: {
    fontFamily: font.body,
    fontSize: 14,
    lineHeight: 20,
    color: '#cfc9d8',
  },
  strong: {
    fontFamily: font.bodySemibold,
    color: color.fg,
  },
  meta: {
    fontFamily: font.label,
    fontSize: 10,
    letterSpacing: 0.8,
    color: color.dim,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md + 2,
    marginTop: 5,
  },
  primary: {
    minHeight: 36,
    paddingHorizontal: space.md + 2,
    borderRadius: space.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.fg,
  },
  action: {
    minHeight: 36,
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  settled: {
    marginTop: 5,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs + 2,
  },
  empty: {
    textAlign: 'center',
    paddingVertical: space.xxl,
  },
});
