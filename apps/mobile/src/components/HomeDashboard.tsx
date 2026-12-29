import { relativeTime, useDiscoverShelf, useFriends } from '@trackt/client';
import { LOG_STATUSES, type ActivityEntry, type HomeSummary } from '@trackt/shared';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useLabels } from '../lib/labels';
import { color, layout, space, text, surface, stroke } from '../theme/tokens';
import { type } from '../theme/typography';
import { Avatar } from './Avatar';
import { Cover } from './Cover';
import { ResultTile } from './DiscoverPoster';
import { GlassCard } from './GlassCard';
import type { Href } from 'expo-router';
import { Icon } from './Icon';
import { KindIcon } from './KindIcon';
import { SectionTitle } from './Page';
import { PrismText } from './PrismText';
import { Shelf } from './Shelf';
import { Skeleton } from './Skeleton';
import { Touchable } from './Touchable';

export function HomeLink({ href, label }: { href: Href; label: string }) {
  return (
    <Touchable href={href} style={styles.link}>
      <View style={styles.linkRow}>
        <Text style={[type.eyebrow, text.pinkInk]}>{label}</Text>
        <Icon name="arrow-right" color={color.pinkInk} size={13} />
      </View>
    </Touchable>
  );
}

export function HomeDiscovery({ summary }: { summary: HomeSummary }) {
  const { t } = useTranslation();
  const { data, isPending } = useDiscoverShelf();
  const width = Math.min(164, Math.round(useWindowDimensions().width * 0.36));
  const known = new Set([...summary.inProgress, ...summary.activity].map((entry) => entry.slug));
  const titles = data.filter((item) => item.coverUrl && !known.has(item.slug)).slice(0, 24);
  if (!isPending && !titles.length) return null;
  return (
    <View style={styles.section}>
      <SectionTitle
        title={t('home.discover')}
        action={<HomeLink href="/discover" label={t('home.browse').toUpperCase()} />}
      />
      <View style={styles.rail}>
        <Shelf padding="right">
          {isPending
            ? [0, 1, 2].map((key) => <Skeleton key={key} style={{ width, height: width * 1.5 }} />)
            : titles.map((item) => <ResultTile key={item.id} result={item} width={width} />)}
        </Shelf>
      </View>
    </View>
  );
}

type FriendEvent = NonNullable<HomeSummary['friendActivity']>[number];

function Activity({ entry }: { entry: ActivityEntry | FriendEvent }) {
  const social = 'friend' in entry;
  const labels = useLabels();
  const { t } = useTranslation();
  const status = LOG_STATUSES.find((value) => value.replace('_', ' ') === entry.detail);
  let detail = status ? labels.status(status) : entry.detail;
  if (entry.verb === 'checked_in') detail = labels.trackingVerb(entry.kind) + ' · ' + entry.detail;
  if (entry.verb === 'rated') detail = t('home.rated') + ' ' + entry.detail;
  return (
    <View style={styles.row}>
      {social ? (
        <Touchable
          href={`/users/${entry.friend.username}`}
          accessibilityLabel={entry.friend.username}
          style={styles.avatar}
        >
          <Avatar size={34} name={entry.friend.username} image={entry.friend.image} />
        </Touchable>
      ) : null}
      <Touchable href={`/media/${entry.slug}`} style={styles.event}>
        {!social ? <KindIcon kind={entry.kind} size={16} /> : null}
        <View style={styles.grow}>
          <Text numberOfLines={1} style={[type.cardTitle, text.fg]}>
            {entry.title}
          </Text>
          <Text numberOfLines={1} style={[type.bodySm, text.muted]}>
            {social ? <Text style={text.pinkInk}>@{entry.friend.username} · </Text> : null}
            {detail}
          </Text>
        </View>
        <Text style={[type.tabLabel, text.dim]}>{relativeTime(entry.at)}</Text>
        {social ? (
          <Cover
            width={30}
            title={entry.title}
            kind={entry.kind}
            coverUrl={entry.coverUrl}
            showTitle={false}
            style={{ borderRadius: 5 }}
          />
        ) : null}
      </Touchable>
    </View>
  );
}

export function HomeSocial({ summary }: { summary: HomeSummary }) {
  const { t } = useTranslation();
  const { data, isPending, isError } = useFriends();
  const feed = summary.friendActivity ?? [];
  return (
    <>
      <View style={styles.section}>
        <SectionTitle
          title={t('home.friends')}
          action={
            <HomeLink
              href="/friends"
              label={t(data?.friends.length ? 'home.seeAll' : 'home.add').toUpperCase()}
            />
          }
        />
        {feed.slice(0, 4).map((entry, i) => (
          <Activity key={entry.at + i} entry={entry} />
        ))}
        {!feed.length && !isPending ? (
          <Text style={[type.bodySm, text.muted]}>
            {t(isError ? 'home.friendError' : data?.friends.length ? 'home.quiet' : 'home.invite')}
          </Text>
        ) : null}
      </View>
      {summary.activity.length || Object.values(summary.stats).some(Boolean) ? (
        <View style={styles.section}>
          <SectionTitle
            title={t('home.year')}
            action={<HomeLink href="/history" label={t('home.activity.all')} />}
          />
          <GlassCard style={styles.stats}>
            {(['episodesThisYear', 'chaptersThisYear', 'completedThisYear'] as const).map((key) => (
              <View key={key} style={styles.stat}>
                <PrismText style={type.stat}>{String(summary.stats[key])}</PrismText>
                <Text style={[type.bodySm, text.muted]}>{t(`home.${key}`)}</Text>
              </View>
            ))}
          </GlassCard>
          {summary.activity.length ? (
            <Text style={[type.eyebrow, text.dim]}>{t('home.activity.title').toUpperCase()}</Text>
          ) : null}
          {summary.activity.slice(0, 3).map((entry, i) => (
            <Activity key={entry.at + i} entry={entry} />
          ))}
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: space.lg },
  rail: { marginRight: -layout.gutter },
  link: { minHeight: layout.touchTarget, justifyContent: 'center' },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  avatar: {
    minWidth: layout.touchTarget,
    minHeight: layout.touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  event: {
    flex: 1,
    minHeight: layout.touchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: 6,
    borderBottomWidth: stroke,
    borderBottomColor: surface.divider,
  },
  grow: { flex: 1 },
  stats: { flexDirection: 'row', paddingVertical: space.lg, marginBottom: space.md },
  stat: { flex: 1, alignItems: 'center', gap: space.xs },
});
