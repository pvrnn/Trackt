import { LinearGradient } from 'expo-linear-gradient';
import { useLabels } from '../lib/labels';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { type UpNextEntry } from '@trackt/shared';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { Cover } from './Cover';
import { Icon } from './Icon';
import { KindIcon } from './KindIcon';
import { AnimatedPressable, ripple, usePressMotion } from './Press';
import { SwipeCheckIn } from './SwipeCheckIn';
import { Touchable } from './Touchable';
import type { PartWrite } from '../lib/offline';
import { duration, staggerDelay } from '../lib/motion';
import {
  PRISM,
  color,
  layout,
  nativeSurface,
  radius,
  smooth,
  space,
  stroke,
  surface,
  text,
} from '../theme/tokens';
import { type } from '../theme/typography';

export function checkInWrite(entry: UpNextEntry): PartWrite {
  return { op: 'checkIn', id: entry.id, part: entry.next };
}

export function undoWrite(entry: UpNextEntry): PartWrite {
  return { op: 'uncheck', id: entry.id, part: entry.next };
}

export function partLabel(entry: UpNextEntry): string {
  return `${entry.partKind === 'episode' ? 'E' : 'CH'}${entry.next}`;
}

/** 'Episode 5 of 24' / 'Chapter 112' — the row's part line. */
function progressLabel(t: TFunction, entry: UpNextEntry): string {
  const { next, total } = entry;
  if (entry.partKind === 'episode') {
    return total
      ? t('home.progress.episodeOf', { next, total })
      : t('home.progress.episode', { next });
  }
  return total
    ? t('home.progress.chapterOf', { next, total })
    : t('home.progress.chapter', { next });
}

/**
 * One up-next row: 48×72 thumb, title, the part line, and the check-in.
 *
 * The row opens the title; the button inside it checks in; the whole row is
 * also the swipe target. A `Pressable` nested in a `Pressable` resolves to the
 * inner one on native, so the two tap targets do not fight — the invalid-markup
 * problem that forces web's card to keep the whole surface unlinked does not
 * exist here — and gesture-handler cancels the outer press the moment the pan
 * activates, so a swipe never also navigates.
 */
export function UpNextRow({
  entry,
  watched,
  index,
  checkedIn,
  onCheckIn,
}: {
  entry: UpNextEntry;
  watched: number;
  index: number;
  checkedIn: boolean;
  onCheckIn: () => void;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const progress = entry.total && entry.total > 0 ? Math.min(1, watched / entry.total) : undefined;
  const action = `${labels.trackingVerb(entry.kind, 'present')} ${partLabel(entry)}`;
  const press = usePressMotion();
  return (
    <Animated.View entering={FadeIn.delay(staggerDelay(index)).duration(duration.commit)}>
      <SwipeCheckIn
        label={action}
        armedLabel={`Release to ${action}`}
        committed={checkedIn}
        onCommit={onCheckIn}
      >
        <Touchable href={`/media/${entry.slug}`} style={styles.row}>
          <Cover
            kind={entry.kind}
            title={entry.title}
            coverUrl={entry.coverUrl}
            width={48}
            style={{ borderRadius: 8 }}
            showTitle={false}
          />
          <View style={styles.rowBody}>
            <View style={styles.metaRow}>
              <KindIcon kind={entry.kind} />
              <Text style={[type.tabLabel, text.muted, styles.metaText]} numberOfLines={1}>
                {labels.kindSingular(entry.kind).toUpperCase()}
              </Text>
            </View>
            <Text style={[type.cardTitle, styles.rowTitle]} numberOfLines={1}>
              {entry.title}
            </Text>
            <Text style={[type.bodySm, text.muted]} numberOfLines={1}>
              {progressLabel(t, entry)}
            </Text>
            {progress !== undefined ? (
              <View style={styles.rail}>
                <LinearGradient
                  colors={PRISM}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={{ width: `${progress * 100}%`, height: 3 }}
                />
              </View>
            ) : null}
          </View>
          <AnimatedPressable
            accessibilityRole="button"
            accessibilityLabel={action + ' · ' + entry.title}
            accessibilityState={{ disabled: checkedIn }}
            accessibilityHint={t('home.swipeHint')}
            disabled={checkedIn}
            onPress={onCheckIn}
            onPressIn={press.onPressIn}
            onPressOut={press.onPressOut}
            android_ripple={ripple(true)}
            hitSlop={space.sm}
            style={[styles.check, press.animatedStyle]}
          >
            {checkedIn ? null : (
              <LinearGradient
                colors={PRISM}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={StyleSheet.absoluteFill}
              />
            )}
            <Icon name="check" color={checkedIn ? color.pinkInk : color.onPrism} size={22} />
          </AnimatedPressable>
        </Touchable>
      </SwipeCheckIn>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 94,
    paddingVertical: space.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.md,
    borderRadius: radius.cover,
    ...smooth,
    borderWidth: stroke,
    borderColor: surface.glassBorder,
    backgroundColor: nativeSurface.row,
  },
  rowBody: {
    flex: 1,
    gap: 3,
  },
  rowTitle: {
    color: color.fg,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  metaText: {
    flexShrink: 1,
  },
  check: {
    minWidth: layout.touchTarget,
    minHeight: layout.touchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    borderRadius: radius.pill,
    overflow: 'hidden',
    backgroundColor: surface.pinkSelected,
  },
  rail: { height: 3, overflow: 'hidden', borderRadius: 2, backgroundColor: surface.glassBorder },
});
