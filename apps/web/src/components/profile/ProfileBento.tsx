import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowUp,
  ArrowDown,
  X,
  Shuffle,
  RotateCcw,
  ImagePlus,
  Plus,
  Pencil,
  Users,
} from 'lucide-react';
import clsx from 'clsx';
import {
  PROFILE_METRICS,
  PROFILE_WIDGETS,
  PROFILE_FORMATS,
  PROFILE_IMAGE_LIMIT,
  PROFILE_IMAGE_LENGTH,
  type ProfileLayout,
  type ProfileTile,
  type PublicProfile,
  type ProfileSummary,
} from '@trackt/shared';
import { Button } from '../ui/Button';
import { GlassCard } from '../ui/GlassCard';
import { Badge } from '../trophies/Badge';
import { Favourites } from './Favourites';
import { ProfileNebula } from './ProfileNebula';
import { ProfileMetrics } from './ProfileHeader';
import { ProfileTimeline, RightNow, TasteCard, RecentActivity } from './ProfileSections';

export const defaultLayout: ProfileLayout = {
  metrics: [...PROFILE_METRICS],
  tiles: PROFILE_WIDGETS.map((kind) => ({
    kind,
    width:
      kind === 'metrics'
        ? 'full'
        : ['favorites', 'now', 'timeline', 'recent'].includes(kind)
          ? 'wide'
          : 'small',
  })),
};
type Editor = {
  draft: ProfileLayout;
  setDraft: (next: ProfileLayout) => void;
  onEdit: () => void;
  cancel: () => void;
  save: () => void;
  busy: boolean;
  error: boolean;
};
type Photo = Extract<ProfileTile, { kind: 'image' }>;
const formats = {
  square: 'aspect-square',
  portrait: 'aspect-[9/16]',
  landscape: 'aspect-video',
  banner: 'aspect-[5/1]',
};
const control =
  'inline-flex min-h-9 cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/12 bg-white/5 px-3 text-xs font-semibold hover:border-pink/60 disabled:cursor-default disabled:opacity-40 aria-pressed:bg-pink/20 aria-pressed:text-pink-ink [&>option]:bg-ink';

async function photoSource(file: File) {
  if (
    !['image/jpeg', 'image/webp', 'image/png'].includes(file.type) ||
    file.size > 12 * 1024 * 1024
  )
    throw new Error();
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error();
    for (let side = 1600; side >= 320; side *= 0.75) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const src = canvas.toDataURL('image/jpeg', 0.84);
      if (src.startsWith('data:image/jpeg;') && src.length <= PROFILE_IMAGE_LENGTH) return src;
    }
    throw new Error();
  } finally {
    bitmap.close();
  }
}

// Measure the content, never the grid span itself, so resizing cannot feed back into the observer.
function Tile({ tile, children }: { tile: ProfileTile; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current!;
    const observer = new ResizeObserver(() => {
      const height = element.offsetHeight;
      element.style.setProperty('--rows', String(Math.max(1, Math.ceil((height + 16) / 4))));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const width =
    tile.kind === 'image'
      ? tile.format === 'banner'
        ? 'full'
        : tile.format === 'landscape'
          ? 'wide'
          : 'small'
      : tile.width;
  return (
    <div
      ref={ref}
      className={clsx(
        'min-w-0 self-start empty:hidden lg:[grid-row-end:span_var(--rows,80)]',
        width === 'wide' && 'lg:col-span-2',
        width === 'full' && 'lg:col-span-3',
      )}
    >
      {children}
    </div>
  );
}

export function ProfileBento({
  profile,
  friends,
  trophies,
  editor,
}: {
  profile: ProfileSummary | PublicProfile;
  friends?: ReactNode;
  trophies?: ReactNode;
  editor?: Editor;
}) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const layout = editor?.draft ?? profile.layout ?? defaultLayout;
  const { tiles, metrics } = layout;
  const own = !('userId' in profile);
  const username = own ? undefined : profile.user.username;
  const labels = {
    favorites: t('profile.favourites.title'),
    metrics: t('profile.bento.metrics'),
    now: t('profile.rightNow.title'),
    taste: t('profile.taste.title'),
    timeline: t('profile.timeline.title'),
    nebula: t('profile.nebula.title'),
    friends: t('profile.bento.friends'),
    trophies: t('trophies.title'),
    recent: t('profile.recent.title'),
    image: t('profile.bento.image'),
  };
  function update(next: ProfileTile[]) {
    editor?.setDraft({ ...layout, tiles: next });
  }
  function move(i: number, j: number) {
    const next = [...tiles];
    const [item] = next.splice(i, 1);
    next.splice(j, 0, item!);
    update(next);
  }
  function shuffle() {
    const next = [...tiles];
    for (let i = next.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [next[i], next[j]] = [next[j]!, next[i]!];
    }
    if (next.every((tile, i) => tile === tiles[i])) next.reverse();
    update(next);
  }
  async function upload(image: File) {
    setLoading(true);
    setFailed(false);
    try {
      const src = await photoSource(image);
      update([{ kind: 'image', src, alt: '', format: 'landscape' }, ...tiles]);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }
  function content(tile: ProfileTile) {
    switch (tile.kind) {
      case 'image':
        return (
          <img
            src={tile.src}
            alt={tile.alt}
            className={clsx('w-full rounded-card object-cover squircle', formats[tile.format])}
          />
        );
      case 'metrics':
        return (
          <ProfileMetrics
            user={profile.user}
            stats={profile.stats}
            metrics={metrics}
            linkYearStats={own}
          />
        );
      case 'taste':
        return (
          <TasteCard
            taste={profile.taste}
            meanRating={profile.stats.meanRating}
            emptyMessage={
              own
                ? t('profile.taste.emptyOwn')
                : t('profile.taste.emptyOther', { name: profile.user.name })
            }
          />
        );
      case 'nebula':
        return <ProfileNebula username={profile.user.username} />;
      case 'friends':
        return own ? (
          friends
        ) : (
          <GlassCard className="flex items-center gap-4 p-6">
            <Users className="text-pink" />
            <span className="font-display text-3xl">
              {profile.friendCount} {t('social.friendLabel', { count: profile.friendCount })}
            </span>
          </GlassCard>
        );
      case 'trophies':
        return own ? (
          trophies
        ) : profile.badges?.length ? (
          <GlassCard className="p-5">
            <h2 className="font-heading text-2xl uppercase">{labels.trophies}</h2>
            <div className="mt-4 grid grid-cols-3 gap-2">
              {profile.badges.map((id) => (
                <div key={id} className="text-center text-xs font-semibold">
                  <Badge id={id} className="mx-auto mb-2 block size-14" />
                  {t(`trophies.names.${id}`)}
                </div>
              ))}
            </div>
          </GlassCard>
        ) : null;
      case 'favorites':
        return (
          <Favourites
            favorites={profile.favorites}
            own={own}
            emptyMessage={
              own
                ? t('profile.favourites.emptyOwn')
                : t('profile.favourites.emptyOther', { name: profile.user.name })
            }
          />
        );
      case 'now':
        return (
          <RightNow
            entries={profile.inProgress}
            total={profile.inProgressCount}
            username={username}
          />
        );
      case 'timeline':
        return <ProfileTimeline username={username} />;
      case 'recent':
        return (
          <RecentActivity
            activity={profile.activity}
            username={username}
            emptyMessage={own ? t('profile.recent.emptyOwn') : t('profile.recent.emptyPublic')}
          />
        );
    }
  }
  const missing = defaultLayout.tiles.filter(
    (tile) => !tiles.some((other) => other.kind === tile.kind),
  );
  const busy = loading || editor?.busy;
  return (
    <>
      {editor && (
        <fieldset
          disabled={busy}
          className="flex min-w-0 flex-col gap-4 rounded-card border border-pink/30 bg-linear-to-br from-pink/10 to-violet-500/5 p-5"
        >
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-auto font-heading text-3xl uppercase">{t('profile.bento.title')}</h2>
            <button className={control} onClick={editor.onEdit}>
              <Pencil size={14} />
              {t('profile.bento.identity')}
            </button>
            <button className={control} onClick={shuffle} disabled={tiles.length < 2}>
              <Shuffle size={14} />
              {t('profile.bento.shuffle')}
            </button>
            <button className={control} onClick={() => editor.setDraft(defaultLayout)}>
              <RotateCcw size={14} />
              {t('profile.bento.reset')}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              hidden
              ref={file}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(event) => {
                const image = event.target.files?.[0];
                event.target.value = '';
                if (image) void upload(image);
              }}
            />
            <button
              className={control}
              disabled={tiles.filter((tile) => tile.kind === 'image').length >= PROFILE_IMAGE_LIMIT}
              onClick={() => file.current?.click()}
            >
              <ImagePlus size={16} />
              {t('profile.bento.image')} · {tiles.filter((tile) => tile.kind === 'image').length}/
              {PROFILE_IMAGE_LIMIT}
            </button>
            {missing.map((tile) => (
              <button key={tile.kind} className={control} onClick={() => update([...tiles, tile])}>
                <Plus size={14} />
                {labels[tile.kind]}
              </button>
            ))}
          </div>
          <p className="text-sm text-muted">{t('profile.bento.hint')}</p>
          {(failed || editor.error) && (
            <p role="alert" className="text-pink">
              {t(failed ? 'profile.bento.badImage' : 'profile.bento.error')}
            </p>
          )}
        </fieldset>
      )}
      <div className="grid grid-cols-1 gap-4 lg:auto-rows-[4px] lg:grid-cols-3 lg:gap-y-0">
        {tiles.map((tile, i) => {
          const replace = (value: ProfileTile) =>
            update(tiles.map((old, j) => (j === i ? value : old)));
          const name = labels[tile.kind];
          const body = content(tile);
          if (!editor && (!body || (tile.kind === 'now' && !profile.inProgress.length)))
            return null;
          return (
            <Tile key={tile.kind === 'image' ? i : tile.kind} tile={tile}>
              {editor && (
                <fieldset
                  disabled={busy}
                  className="mb-2 flex min-w-0 flex-wrap items-center gap-1.5 rounded-2xl border border-white/10 bg-white/4 p-2"
                  aria-label={name}
                >
                  <strong className="mr-auto px-1 text-sm">{name}</strong>
                  {tile.kind === 'image' ? (
                    <select
                      aria-label={t('profile.bento.format')}
                      className={control}
                      value={tile.format}
                      onChange={(e) =>
                        replace({ ...tile, format: e.target.value as Photo['format'] })
                      }
                    >
                      {PROFILE_FORMATS.map((f) => (
                        <option key={f} value={f}>
                          {t(`profile.bento.${f}`)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <select
                      className={control}
                      aria-label={t('profile.bento.width')}
                      value={tile.width}
                      onChange={(e) =>
                        replace({ ...tile, width: e.target.value as typeof tile.width })
                      }
                    >
                      {(['small', 'wide', 'full'] as const).map((w) => (
                        <option key={w} value={w}>
                          {t(`profile.bento.${w}`)}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    className={control}
                    disabled={!i}
                    aria-label={t('profile.bento.up')}
                    onClick={() => move(i, i - 1)}
                  >
                    <ArrowUp size={15} />
                  </button>
                  <button
                    className={control}
                    disabled={i === tiles.length - 1}
                    aria-label={t('profile.bento.down')}
                    onClick={() => move(i, i + 1)}
                  >
                    <ArrowDown size={15} />
                  </button>
                  <button
                    className={control}
                    disabled={tiles.length === 1}
                    aria-label={t('common.remove')}
                    onClick={() => update(tiles.filter((_, j) => j !== i))}
                  >
                    <X size={15} />
                  </button>
                  {tile.kind === 'image' && (
                    <input
                      className="w-full rounded-lg bg-black/20 p-2 text-sm"
                      maxLength={120}
                      placeholder={t('profile.bento.alt')}
                      aria-label={t('profile.bento.alt')}
                      value={tile.alt}
                      onChange={(e) => replace({ ...tile, alt: e.target.value })}
                    />
                  )}
                  {tile.kind === 'metrics' && (
                    <div className="flex w-full flex-wrap gap-1">
                      {PROFILE_METRICS.map((key) => (
                        <button
                          key={key}
                          className={control}
                          aria-pressed={metrics.includes(key)}
                          disabled={metrics.length === 1 && metrics.includes(key)}
                          onClick={() =>
                            editor.setDraft({
                              ...layout,
                              metrics: metrics.includes(key)
                                ? metrics.filter((k) => k !== key)
                                : [...metrics, key],
                            })
                          }
                        >
                          {t(`profile.stats.${key}`)}
                        </button>
                      ))}
                    </div>
                  )}
                </fieldset>
              )}
              {['favorites', 'now', 'timeline', 'recent'].includes(tile.kind) ? (
                <GlassCard className="p-4 empty:hidden sm:p-5">{body}</GlassCard>
              ) : (
                body
              )}
            </Tile>
          );
        })}
      </div>
      {editor && (
        <div className="sticky bottom-4 z-20 mx-auto flex gap-2 rounded-full border border-white/15 bg-ink/95 p-2 shadow-xl">
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setFailed(false);
              editor.cancel();
            }}
          >
            {t('common.cancel')}
          </Button>
          <Button disabled={busy} onClick={editor.save}>
            {t(busy ? 'common.saving' : 'common.save')}
          </Button>
        </div>
      )}
    </>
  );
}
