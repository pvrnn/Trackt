import { useQueryClient } from '@tanstack/react-query';
import {
  invalidateTracking,
  listedPartCount,
  partLayout,
  progressUpTo,
  todayIso,
  trackingApi,
  useFlag,
  useMediaDetail,
} from '@trackt/client';
import { useLabels } from '../../../src/lib/labels';
import { useTranslation } from 'react-i18next';
import { intlLocale } from '../../../src/i18n';
import { shortDate } from '@trackt/client';
import {
  PART_KIND_BY_MEDIA,
  type LogDates,
  type LogStatus,
  type MediaDetail,
} from '@trackt/shared';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AddToListSheet } from '../../../src/components/AddToListSheet';
import { CollapsingHeader } from '../../../src/components/CollapsingHeader';
import { LogDatesEditor } from '../../../src/components/LogDatesEditor';
import { LogCard, MediaActions } from '../../../src/components/MediaActions';
import { FactsStrip, MediaFooter } from '../../../src/components/MediaFooter';
import { MediaHero } from '../../../src/components/MediaHero';
import { PageFrame, ScreenState, StaleNotice } from '../../../src/components/Page';
import { PartsSection, partNoun } from '../../../src/components/PartsSection';
import { ProgressCard } from '../../../src/components/ProgressCard';
import { StatusSheet } from '../../../src/components/StatusSheet';
import { Synopsis } from '../../../src/components/Synopsis';
import { EMPTY_VIEWER, patchViewer, trackingPatch } from '../../../src/lib/offline';
import type { TrackingWrite } from '../../../src/lib/offline';
import { useViewerMutation } from '../../../src/lib/tracking';
import { gutter, space } from '../../../src/theme/tokens';

/** Which sheet is up, if any. One at a time — they are all modal. */
type OpenSheet = 'status' | 'list' | null;

/**
 * The media screen (`docs/design/Mobile App.dc.html` §MEDIA DETAIL).
 *
 * The counter is the source of truth: progress is one integer, not a set of
 * ticked boxes, so typing the number, dragging the slider, tapping −/+ and
 * tapping a row are all the same write (`setProgress`). Nothing on the screen
 * is unbounded, which is why it is an ordinary scroll view rather than a list.
 */
export default function MediaScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { t, i18n } = useTranslation();
  const labels = useLabels();
  const loc = intlLocale(i18n.language);
  const { data: media, dataUpdatedAt, isPending, isError } = useMediaDetail(slug);
  const listsOn = useFlag('lists.custom');
  const queryClient = useQueryClient();
  const { apply } = useViewerMutation(slug);
  const insets = useSafeAreaInsets();
  const [sheet, setSheet] = useState<OpenSheet>(null);
  // The dates sheet's *initial* value, or null when closed. Held rather than
  // read off `viewer` at open time, so the auto-open after a COMPLETED status
  // change can hand it the dates it just stamped without racing the cache.
  const [editingDates, setEditingDates] = useState<LogDates | null>(null);
  // Which block of parts is expanded, or null for "the one you are in".
  const [openBlock, setOpenBlock] = useState<number | null>(null);

  const viewer = media?.viewer ?? EMPTY_VIEWER;
  const watched = useMemo(() => new Set(viewer.watched), [viewer.watched]);

  // How far the screen has scrolled, for the hero parallax and the header bar.
  const scrollY = useSharedValue(0);

  if (isPending || isError || !media) {
    return (
      <ScreenState
        isPending={isPending}
        title={media === null ? t('media.notFound.title') : t('media.loadFailed.title')}
        body={media === null ? t('media.notFound.body', { slug }) : t('media.loadFailed.body')}
      />
    );
  }

  const detail = media;
  /**
   * Whether the work is tracked part by part. Read off the kind, not off
   * `partCount`: an airing season or a long-running manga publishes a null count
   * while its parts still exist, and those parts stay checkable.
   */
  const hasParts = PART_KIND_BY_MEDIA[detail.kind] !== null;
  /** Null while a season is airing or a count is unknown — not zero. */
  const total = hasParts ? listedPartCount(detail, watched) : null;
  const noun = partNoun(detail);
  /** Where the viewer is: the unbroken run from part 1 (`progressUpTo`). */
  const position = progressUpTo(watched);
  const layout = partLayout(detail, total, position);
  const doneWithAll = total !== null && position >= total;

  const setPosition = (upTo: number) => apply({ op: 'setProgress', id: detail.id, upTo });

  const setStatus = (status: LogStatus | null) => {
    const write: TrackingWrite =
      status === null
        ? { op: 'clearStatus', id: detail.id }
        : { op: 'setStatus', id: detail.id, status };
    // The same patch `useViewerMutation` is about to apply, computed here for
    // the one thing the screen does that the cache cannot: open the dates sheet
    // on the pair it just stamped. `trackingPatch` is pure, so asking twice is
    // cheaper than two definitions drifting apart.
    const patch = trackingPatch(write, detail, todayIso());
    apply(write);
    // The one transition with no evidence behind its date: the user is logging
    // something they watched at some unknown time in the past, and today is
    // almost certainly wrong. Every other transition has a check-in or a prior
    // date behind it, and must not interrupt.
    if (status === 'completed' && (viewer.status === null || viewer.status === 'planned')) {
      setEditingDates({ startedAt: patch.startedAt ?? null, finishedAt: patch.finishedAt ?? null });
    }
  };

  /**
   * The primary action, in the design's words: name the next unit and nothing
   * more. A movie has no next unit, so it gets the one step it does have.
   */
  const primary = hasParts
    ? doneWithAll
      ? { label: t('media.caughtUp'), caughtUp: true, onPress: () => setSheet('status') }
      : {
          label: `${labels.trackingVerb(detail.kind, 'present').toUpperCase()} ${noun.prefix}${position + 1}`,
          caughtUp: false,
          onPress: () => setPosition(position + 1),
        }
    : viewer.status === 'completed'
      ? {
          label: labels.trackingVerb(detail.kind).toUpperCase(),
          caughtUp: true,
          onPress: () => setSheet('status'),
        }
      : {
          label: t('media.mark', { verb: labels.trackingVerb(detail.kind, 'past').toUpperCase() }),
          caughtUp: false,
          onPress: () => setStatus('completed'),
        };

  const datesLabel = (() => {
    const { startedAt: st, finishedAt: fi } = viewer;
    if (st === null && fi === null) return null;
    if (st === null) return t('media.log.until', { date: shortDate(fi!, loc) });
    if (fi === null) return t('media.log.since', { date: shortDate(st, loc) });
    if (st === fi) return shortDate(st, loc);
    return `${shortDate(st, loc)} → ${shortDate(fi, loc)}`;
  })();

  return (
    <PageFrame>
      <Animated.ScrollView
        scrollEventThrottle={16}
        onScroll={(event) => {
          scrollY.value = event.nativeEvent.contentOffset.y;
        }}
        contentContainerStyle={{ paddingBottom: insets.bottom + space.xxl }}
      >
        <MediaHero key={detail.id} media={detail} scrollY={scrollY} />

        <View style={[gutter, styles.body]}>
          <StaleNotice updatedAt={dataUpdatedAt} />

          {detail.description ? <Synopsis key={detail.id} text={detail.description} /> : null}
          <MediaActions
            label={primary.label}
            caughtUp={primary.caughtUp}
            statusLabel={viewer.status ? labels.status(viewer.status).toUpperCase() : null}
            favorited={viewer.favorited}
            onPrimary={primary.onPress}
            onEditStatus={() => setSheet('status')}
            onToggleFavorite={() =>
              apply({ op: viewer.favorited ? 'unfavorite' : 'favorite', id: detail.id })
            }
          />

          {hasParts && total !== null ? (
            <ProgressCard
              // Keyed by the position so a value that moves under the control —
              // a queued write landing, a rolled-back patch — resets its drafts
              // instead of being mirrored by an effect.
              key={position}
              unitLabel={`${noun.plural.toUpperCase()} ${labels.trackingVerb(detail.kind, 'past').toUpperCase()}`}
              total={total}
              position={position}
              watchedCount={watched.size}
              onCommit={setPosition}
            />
          ) : null}

          <LogCard
            score={viewer.score}
            communityScore={detail.community.averageScore}
            ratingCount={detail.community.ratingCount}
            onRate={(score) =>
              apply(
                score === null
                  ? { op: 'clearScore', id: detail.id }
                  : { op: 'setScore', id: detail.id, score },
              )
            }
            // Dates live on the log row, so there is nothing to date until one
            // exists — the same rule web applies.
            datesLabel={viewer.status ? datesLabel : undefined}
            onEditDates={() =>
              setEditingDates(
                editingDates
                  ? null
                  : { startedAt: viewer.startedAt, finishedAt: viewer.finishedAt },
              )
            }
            dateEditor={
              editingDates ? (
                <LogDatesEditor
                  dates={editingDates}
                  onClose={() => setEditingDates(null)}
                  onSave={async (nextDates) => {
                    const saved = await trackingApi.setDates(detail.id, nextDates);
                    queryClient.setQueryData<MediaDetail | null>(['media', slug], (current) =>
                      patchViewer(current, saved),
                    );
                    await invalidateTracking(queryClient);
                  }}
                />
              ) : null
            }
            onAddToList={listsOn ? () => setSheet('list') : undefined}
          />

          <FactsStrip media={detail} />
        </View>

        {hasParts ? (
          <PartsSection
            noun={noun}
            total={total}
            position={position}
            watched={watched}
            partLayout={layout}
            openBlock={openBlock}
            onToggleBlock={(index) => setOpenBlock((current) => (current === index ? null : index))}
            onSetPosition={setPosition}
          />
        ) : null}

        <MediaFooter media={detail} />
      </Animated.ScrollView>

      <CollapsingHeader title={detail.title} scrollY={scrollY} back="disc" />

      {sheet === 'status' ? (
        <StatusSheet
          current={viewer.status}
          mediaTitle={detail.title}
          onPick={setStatus}
          onClose={() => setSheet(null)}
        />
      ) : null}

      {sheet === 'list' ? (
        <AddToListSheet
          mediaId={detail.id}
          mediaTitle={detail.title}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </PageFrame>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: 14,
    paddingTop: space.xs,
  },
});
