import * as Dialog from '@radix-ui/react-dialog';
import { useMemo, useRef, useState, type ReactNode, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import {
  Activity,
  AtSign,
  BarChart3,
  ChartGantt,
  Check,
  Trash2,
  Eye,
  GripVertical,
  ImagePlus,
  LayoutGrid,
  Orbit,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Shuffle,
  Star,
  Trophy,
  Undo2,
  Users,
  X,
  ChartPie,
} from 'lucide-react';
import {
  PROFILE_FORMATS,
  photoSizes,
  widgetLimits,
  PROFILE_IMAGE_LIMIT,
  PROFILE_COLUMNS,
  PROFILE_ROWS,
  PROFILE_WIDTHS,
  profileColumns,
  type ProfileTile,
} from '@trackt/shared';
import {
  appendTile,
  profileLibrary,
  profileGrid,
  dropTile,
  packGrid,
  placeTile,
  type GridTile,
  type ProfileGrid,
} from '@trackt/client';
import { Modal, ModalTitle } from '../ui/Modal';
import { Button } from '../ui/Button';
import { photoSource } from './bento-photo';
import { useBentoDrag } from './use-bento-drag';

export type Editor = {
  draft: ProfileGrid;
  setDraft: (next: ProfileGrid) => void;
  onEdit: () => void;
  cancel: () => void;
  save: () => void;
  busy: boolean;
  error: boolean;
};

const icons = {
  social: AtSign,
  metrics: BarChart3,
  episodesThisYear: Play,
  chaptersThisYear: BarChart3,
  completed: Check,
  titles: LayoutGrid,
  meanRating: Star,
  favorites: Star,
  now: Play,
  taste: ChartPie,
  timeline: ChartGantt,
  nebula: Orbit,
  recent: Activity,
  friends: Users,
  trophies: Trophy,
  image: ImagePlus,
};
const button =
  'inline-flex min-h-9 cursor-pointer items-center justify-center gap-2 rounded-xl px-2.5 text-xs font-semibold text-muted transition hover:bg-white/8 hover:text-fg disabled:cursor-default disabled:opacity-40 aria-pressed:bg-pink/15 aria-pressed:text-pink-ink';
const corners = {
  nw: 'top-0 left-0 cursor-nwse-resize',
  ne: 'top-0 right-0 cursor-nesw-resize',
  sw: 'bottom-0 left-0 cursor-nesw-resize',
  se: 'bottom-0 right-0 cursor-nwse-resize',
} as const;
const heading = 'font-label text-[11px] font-bold tracking-label text-dim uppercase';
function location(tile: GridTile) {
  const { x, y, rows } = tile.position;
  return {
    gridColumn: x + 1 + ' / span ' + profileColumns(tile),
    gridRow: y + 1 + ' / span ' + rows,
  };
}

export function BentoBuilder({
  graph,
  editor,
  labels,
  render,
  board,
}: {
  graph: boolean;
  editor: Editor;
  labels: Record<ProfileTile['kind'], string>;
  render: (tile: GridTile) => ReactNode;
  board: ReactNode;
}) {
  const { t } = useTranslation();
  const library = profileLibrary.filter((tile) => graph || tile.kind !== 'nebula');
  const { draft, setDraft } = editor;
  const { tiles } = draft;
  const [selected, select] = useState<number | null>(null);
  const [slot, setSlot] = useState<number | null>(null);
  const [preview, setPreview] = useState(false);
  const [undo, setUndo] = useState<ProfileGrid[]>([]);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<'badImage' | 'noRoom' | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const busy = loading || editor.busy;
  const current = selected === null ? undefined : tiles[selected];
  const [maxWidth, maxRows] = widgetLimits[current?.kind ?? 'titles'];
  const imageCount = tiles.filter((tile) => tile.kind === 'image').length;
  function change(next: ProfileGrid, index: number | null) {
    setUndo((history) => [...history.slice(-19), draft]);
    setSlot(null);
    setProblem(null);
    setDraft(next);
    select(index);
  }
  function commit(next: GridTile[] | null, index: number | null) {
    if (!next) {
      setProblem('noRoom');
      return;
    }
    change({ ...draft, tiles: next }, index);
  }
  const removeZone = useRef<HTMLButtonElement>(null);
  const { drag, start } = useBentoDrag(grid, removeZone, remove, tiles, commit);
  const moving = drag && !drag.resizing && drag.index < tiles.length ? drag.tile : null;
  const previews = useMemo(() => tiles.map(render), [tiles, render]);
  function remove(i: number) {
    commit(
      tiles.filter((_, index) => index !== i),
      null,
    );
  }
  function shuffle() {
    const next = [...tiles];
    for (let i = next.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [next[i], next[j]] = [next[j]!, next[i]!];
    }
    if (next.every((tile, i) => tile === tiles[i])) next.reverse();
    commit(packGrid(next), null);
  }
  function focusTile(index: number) {
    select(index);
    requestAnimationFrame(() =>
      grid.current
        ?.querySelectorAll('[data-bento-tile]')
        [index]?.scrollIntoView({ block: 'nearest' }),
    );
  }
  async function upload(image: File) {
    setLoading(true);
    try {
      const { src, format } = await photoSource(image);
      const next = appendTile(tiles, { kind: 'image', src, alt: '', format });
      commit(next, tiles.length);
      if (next) focusTile(tiles.length);
    } catch {
      setProblem('badImage');
    } finally {
      setLoading(false);
    }
  }
  function keyboard(e: KeyboardEvent, index: number, tile: GridTile) {
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      remove(index);
      return;
    }
    const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft');
    const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp');
    if (!dx && !dy) return;
    e.preventDefault();
    const { x, y } = tile.position;
    commit(dropTile(tiles, index, placeTile(tile, x + dx, y + dy)), index);
  }
  const height = Math.min(
    PROFILE_ROWS,
    Math.max(4, ...tiles.map((tile) => tile.position.y + tile.position.rows + 2)),
  );
  const error = problem
    ? t(`profile.bento.${problem}`)
    : editor.error
      ? t('profile.bento.error')
      : null;
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) editor.cancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-20 bg-ink" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed inset-0 z-20 flex flex-col bg-ink text-fg outline-none"
        >
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-glass-border bg-glass px-3 py-3 md:px-6">
            <div className="flex items-center gap-3">
              <LayoutGrid className="text-pink-ink" size={22} />
              <Dialog.Title className="font-heading text-xl uppercase sm:text-3xl">
                {t('profile.bento.title')}
              </Dialog.Title>
            </div>
            <div className="flex items-center gap-1">
              <button
                className={button}
                disabled={busy || !tiles.length}
                onClick={() => setPreview(!preview)}
              >
                {preview ? <LayoutGrid size={16} /> : <Eye size={16} />}
                {t(preview ? 'profile.bento.build' : 'profile.bento.preview')}
              </button>
              <button className={button} disabled={busy} onClick={editor.cancel}>
                {t('common.cancel')}
              </button>
              <Button className="min-h-10" disabled={busy || !tiles.length} onClick={editor.save}>
                <Check size={16} />
                {t(busy ? 'common.saving' : 'common.save')}
              </Button>
            </div>
          </header>
          {error && (
            <p role="alert" className="bg-pink/10 p-2 text-center text-sm text-pink-ink">
              {error}
            </p>
          )}
          {preview ? (
            <div className="overflow-auto">
              <div className="mx-auto max-w-[1360px] px-4 py-8 sm:px-10">{board}</div>
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col md:flex-row">
              <fieldset
                disabled={busy}
                className="flex max-h-[34dvh] min-w-0 flex-col border-glass-border bg-white/2 md:max-h-none md:w-70 md:shrink-0 md:border-r"
              >
                <button
                  ref={removeZone}
                  type="button"
                  disabled={!current || !!drag}
                  onClick={() => selected !== null && remove(selected)}
                  className={clsx(
                    'relative z-40 mx-3 mt-2 flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-2xl border-2 px-3 py-2 text-sm font-bold transition-colors md:mx-5 md:mt-5 md:min-h-20 md:flex-col',
                    drag?.overRemove
                      ? 'border-pink bg-pink text-ink ring-4 ring-pink/25'
                      : 'border-dashed border-pink/50 bg-pink/10 text-pink-ink enabled:cursor-pointer enabled:hover:border-pink enabled:hover:bg-pink/20',
                  )}
                >
                  <Trash2 size={22} className="shrink-0" />
                  <span>
                    {drag?.overRemove
                      ? t('profile.bento.releaseRemove', { name: labels[drag.tile.kind] })
                      : current && !moving
                        ? t('profile.bento.remove', { name: labels[current.kind] })
                        : t('profile.bento.dropRemove')}
                  </span>
                </button>
                <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-3 md:gap-5 md:p-5">
                  <div className="flex items-center justify-between">
                    <h3 className={heading}>{t('profile.bento.library')}</h3>
                    <button className={button} onClick={editor.onEdit}>
                      <Pencil size={14} />
                      {t('profile.bento.identity')}
                    </button>
                  </div>
                  <div className="flex shrink-0 gap-1.5 overflow-x-auto md:grid md:grid-cols-1 md:overflow-visible">
                    {library.map((tile) => {
                      const index = tiles.findIndex((item) => item.kind === tile.kind);
                      const placed = tiles[index];
                      const Icon = icons[tile.kind];
                      return (
                        <button
                          key={tile.kind}
                          aria-pressed={placed !== undefined && selected === index}
                          className={clsx(
                            button,
                            'shrink-0 cursor-grab! touch-pan-x justify-start! border border-glass-border bg-glass select-none md:touch-none',
                          )}
                          onPointerDown={(e) =>
                            start(e, placed ? index : tiles.length, placed ?? tile, 'library')
                          }
                          onClick={() => {
                            if (placed) focusTile(index);
                            else {
                              const next = appendTile(tiles, tile);
                              commit(next, tiles.length);
                              if (next) focusTile(tiles.length);
                            }
                          }}
                        >
                          <GripVertical size={14} className="text-dim" />
                          <Icon size={16} className="text-pink-ink" />
                          {labels[tile.kind]}
                          {placed ? (
                            <Check size={14} className="ml-auto text-kind-game" />
                          ) : (
                            <Plus size={16} className="ml-auto" />
                          )}
                        </button>
                      );
                    })}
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
                      className={clsx(
                        button,
                        'shrink-0 border border-dashed border-pink/50 text-pink-ink',
                      )}
                      disabled={imageCount >= PROFILE_IMAGE_LIMIT}
                      onClick={() => file.current?.click()}
                    >
                      <ImagePlus size={16} />
                      {labels.image} · {imageCount}/{PROFILE_IMAGE_LIMIT}
                    </button>
                  </div>
                  {current && selected !== null ? (
                    <div className="order-first flex flex-col gap-2 border-b border-glass-border pb-3">
                      <div className="flex items-center justify-between">
                        <strong>{labels[current.kind]}</strong>
                        <button
                          className={button}
                          onClick={() => select(null)}
                          aria-label={t('profile.bento.deselect')}
                        >
                          <X size={16} />
                        </button>
                      </div>
                      {current.kind === 'social' && (
                        <button className={button} onClick={editor.onEdit}>
                          <Pencil size={14} />
                          {t('profile.edit.socialLinks')}
                        </button>
                      )}
                      {current.kind === 'image' ? (
                        <>
                          <select
                            aria-label={t('profile.bento.format')}
                            className="rounded-lg bg-ink p-2 text-sm"
                            value={current.format}
                            onChange={(e) =>
                              commit(
                                dropTile(
                                  tiles,
                                  selected,
                                  placeTile(
                                    { ...current, format: e.target.value as typeof current.format },
                                    current.position.x,
                                    current.position.y,
                                  ),
                                ),
                                selected,
                              )
                            }
                          >
                            {PROFILE_FORMATS.map((f) => (
                              <option key={f} value={f}>
                                {photoSizes[f].join(' × ')}
                              </option>
                            ))}
                          </select>
                          <input
                            className="rounded-lg bg-white/6 p-2 text-sm"
                            maxLength={120}
                            placeholder={t('profile.bento.alt')}
                            aria-label={t('profile.bento.alt')}
                            value={current.alt}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                tiles: tiles.map((old, j) =>
                                  j === selected ? { ...current, alt: e.target.value } : old,
                                ),
                              })
                            }
                          />
                        </>
                      ) : maxWidth === 1 && maxRows === 1 ? (
                        <span className="text-xs text-muted">1 × 1</span>
                      ) : (
                        <div className="flex gap-2">
                          <select
                            className="min-w-0 flex-1 rounded-lg bg-ink p-2 text-sm"
                            aria-label={t('profile.bento.width')}
                            value={current.width}
                            onChange={(e) =>
                              commit(
                                dropTile(
                                  tiles,
                                  selected,
                                  placeTile(
                                    { ...current, width: e.target.value as typeof current.width },
                                    current.position.x,
                                    current.position.y,
                                  ),
                                ),
                                selected,
                              )
                            }
                          >
                            {PROFILE_WIDTHS.slice(0, maxWidth).map((w, i) => (
                              <option key={w} value={w}>
                                {i + 1} × {current.position.rows}
                              </option>
                            ))}
                          </select>
                          <select
                            aria-label={t('profile.bento.height')}
                            className="rounded-lg bg-ink p-2 text-sm"
                            value={current.position.rows}
                            onChange={(e) =>
                              commit(
                                dropTile(
                                  tiles,
                                  selected,
                                  placeTile(
                                    current,
                                    current.position.x,
                                    current.position.y,
                                    Number(e.target.value),
                                  ),
                                ),
                                selected,
                              )
                            }
                          >
                            {[1, 2, 3, 4, 5, 6].slice(0, maxRows).map((n) => (
                              <option key={n} value={n}>
                                {t('profile.bento.rows', { count: n })}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="hidden text-sm leading-relaxed text-dim md:block">
                      {t('profile.bento.hint')}
                    </p>
                  )}
                </div>
              </fieldset>
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <fieldset
                  disabled={busy}
                  className="flex shrink-0 flex-wrap items-center gap-1 border-y border-glass-border px-2 py-1 md:border-t-0 md:px-5 md:py-2"
                >
                  <button
                    className={button}
                    disabled={!undo.length}
                    onClick={() => {
                      setDraft(undo.at(-1)!);
                      setUndo(undo.slice(0, -1));
                      select(null);
                      setSlot(null);
                      setProblem(null);
                    }}
                    title={t('profile.bento.undo')}
                    aria-label={t('profile.bento.undo')}
                  >
                    <Undo2 size={16} />
                  </button>
                  <button className={button} onClick={shuffle} disabled={tiles.length < 2}>
                    <Shuffle size={14} />
                    {t('profile.bento.shuffle')}
                  </button>
                  <button
                    className={button}
                    onClick={() => change(profileGrid(undefined, graph), null)}
                  >
                    <RotateCcw size={14} />
                    {t('profile.bento.reset')}
                  </button>
                  <button
                    className={clsx(button, 'ml-auto')}
                    onClick={() => commit([], null)}
                    disabled={!tiles.length}
                  >
                    <Trash2 size={14} />
                    {t('profile.bento.clear')}
                  </button>
                </fieldset>
                <div className="@container min-h-0 flex-1 overflow-auto overscroll-contain bg-[radial-gradient(circle,#ffffff14_1px,transparent_1px)] bg-size-[16px_16px] p-2 md:p-6">
                  <div
                    ref={grid}
                    className="relative mx-auto grid max-w-[1110px] min-w-[654px] auto-rows-[clamp(99px,calc((100cqw_-_50px)/6),176.66px)] grid-cols-6 gap-2.5 select-none"
                  >
                    {Array.from({ length: height * PROFILE_COLUMNS }, (_, i) =>
                      tiles.some((tile) => {
                        const { x, y, rows } = tile.position;
                        const col = i % PROFILE_COLUMNS,
                          row = Math.floor(i / PROFILE_COLUMNS);
                        return (
                          col >= x && col < x + profileColumns(tile) && row >= y && row < y + rows
                        );
                      }) ? null : (
                        <button
                          key={'cell' + i}
                          disabled={busy}
                          aria-label={t('profile.bento.cell', {
                            column: (i % PROFILE_COLUMNS) + 1,
                            row: Math.floor(i / PROFILE_COLUMNS) + 1,
                          })}
                          onClick={() => setSlot(i)}
                          style={{
                            gridColumn: (i % PROFILE_COLUMNS) + 1,
                            gridRow: Math.floor(i / PROFILE_COLUMNS) + 1,
                          }}
                          className="flex cursor-pointer items-center justify-center rounded-xl border border-dashed border-white/20 bg-ink/50 text-white/30 hover:border-pink hover:text-pink"
                        >
                          <Plus size={14} />
                        </button>
                      ),
                    )}
                    {tiles.map((tile, i) => {
                      const name = labels[tile.kind];
                      const Icon = icons[tile.kind];
                      const flexible = widgetLimits[tile.kind].some((n) => n > 1);
                      return (
                        <div
                          key={tile.kind === 'image' ? i : tile.kind}
                          data-bento-tile=""
                          style={
                            drag?.index === i && !drag.resizing ? drag.floating : location(tile)
                          }
                          className={clsx(
                            'group relative isolate flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-[#211f28] shadow-lg md:rounded-2xl',
                            selected === i
                              ? 'border-pink ring-1 ring-pink'
                              : 'border-white/15 hover:border-pink/75',
                            drag?.index === i &&
                              (drag.resizing
                                ? 'opacity-35'
                                : 'fixed! z-30 scale-[1.025] rotate-1 shadow-2xl ring-2 ring-pink/70'),
                          )}
                        >
                          <div className="flex h-8 shrink-0 items-center gap-1.5 bg-white/4 pr-12 pl-2 text-[11px] font-semibold">
                            <Icon className="shrink-0 text-pink-ink" size={15} />
                            <span className="truncate" title={name}>
                              {name}
                            </span>
                          </div>
                          <div
                            inert
                            className={clsx(
                              'pointer-events-none min-h-0 flex-1 overflow-hidden [&>img]:size-full',
                              '[container-type:size] relative',
                            )}
                          >
                            {previews[i]}
                          </div>
                          <button
                            disabled={busy}
                            aria-label={t('profile.bento.move', { name })}
                            aria-pressed={i === selected}
                            onPointerDown={(e) => start(e, i, tile, 'move')}
                            onClick={() => select(i)}
                            onKeyDown={(e) => keyboard(e, i, tile)}
                            className="absolute inset-x-0 top-0 h-9 cursor-grab touch-none rounded-xl focus-visible:ring-2 focus-visible:ring-inset active:cursor-grabbing [@media(pointer:fine)]:h-full"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            aria-label={t('profile.bento.remove', { name })}
                            onClick={() => remove(i)}
                            className="absolute top-0 right-4.5 grid size-8 cursor-pointer place-items-center rounded-lg text-muted hover:bg-pink/15 hover:text-pink-ink"
                          >
                            <X size={16} />
                          </button>
                          {flexible &&
                            (Object.keys(corners) as (keyof typeof corners)[]).map((corner) => (
                              <button
                                key={corner}
                                disabled={busy}
                                tabIndex={-1}
                                aria-label={
                                  t('profile.bento.resize', { name }) + ' · ' + corner.toUpperCase()
                                }
                                className={clsx(
                                  'absolute size-4 touch-none md:size-4.5',
                                  corners[corner],
                                )}
                                onPointerDown={(e) => start(e, i, tile, corner)}
                                onClick={() => select(i)}
                              />
                            ))}
                        </div>
                      );
                    })}
                    {drag?.target && (
                      <div
                        style={location(drag.target)}
                        className="pointer-events-none relative z-10 grid place-items-center overflow-hidden rounded-xl border-2 border-pink bg-pink/25 text-center font-semibold text-white backdrop-blur-xs"
                      >
                        {drag.resizing && (
                          <div
                            inert
                            className="[container-type:size] absolute inset-0 overflow-hidden bg-[#211f28]"
                          >
                            {render(drag.target)}
                          </div>
                        )}
                        <span className="relative rounded-md bg-ink/85 px-2 py-1 text-xs">
                          {labels[drag.tile.kind]} · {profileColumns(drag.target)} ×{' '}
                          {drag.target.position.rows}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
          {slot !== null && (
            <Modal onClose={() => setSlot(null)}>
              <ModalTitle>{t('profile.bento.library')}</ModalTitle>
              <div className="mt-4 grid grid-cols-2 gap-2">
                {library.map((template) => {
                  const index = tiles.findIndex((item) => item.kind === template.kind);
                  const tile = tiles[index] ?? template;
                  const Icon = icons[tile.kind];
                  return (
                    <button
                      key={tile.kind}
                      className={clsx(button, 'border border-white/10 bg-white/4')}
                      onClick={() => {
                        const next = placeTile(
                          tile,
                          slot % PROFILE_COLUMNS,
                          Math.floor(slot / PROFILE_COLUMNS),
                        );
                        commit(
                          dropTile(tiles, index < 0 ? tiles.length : index, next),
                          index < 0 ? tiles.length : index,
                        );
                      }}
                    >
                      <Icon size={16} />
                      {labels[tile.kind]}
                      {index < 0 ? <Plus size={14} /> : <GripVertical size={14} />}
                    </button>
                  );
                })}
              </div>
            </Modal>
          )}
          {drag && drag.index === tiles.length && (
            <div
              inert
              className="[container-type:size] pointer-events-none fixed z-30 rotate-1 overflow-hidden rounded-2xl bg-[#211f28] shadow-2xl ring-2 ring-pink/70"
              style={drag.floating}
            >
              {render(drag.tile)}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
