import { MediaInterests } from '../profile/MediaInterests';
import { SteamImportField } from '../profile/SteamImportField';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Plus,
  Search,
  X,
  ChevronRight,
  Upload,
  Users,
  Sparkles,
  Download,
  LayoutGrid,
} from 'lucide-react';
import * as Dialog from '@radix-ui/react-dialog';
import { FilePicker, placeholderKey } from '../profile/ImportDialog';
import { JellyfinPicker } from '../profile/JellyfinPicker';
import { KindIcon } from '../ui/KindIcon';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import clsx from 'clsx';
import { AnimatePresence, m, useReducedMotion, type Variants } from 'motion/react';
import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { UserSearchResult } from '@trackt/shared';
import {
  useDebounced,
  useOnboardingInterests,
  useImportSources,
  useSendFriendRequest,
  useStartImport,
  useUserSearch,
  type ImportFileInput,
} from '@trackt/client';
import { useLabels } from '../../lib/labels';
import { Avatar } from '../ui/Avatar';
import { BrandTile, sourceBrand } from '../ui/BrandLogo';

import { Bone, SkeletonRegion } from '../ui/Skeleton';
import { InlineIcon } from '../ui/InlineIcon';

const STEPS = ['interests', 'import', 'friends', 'done'] as const;
type Step = (typeof STEPS)[number];

const SLIDE_PX = 48;
const slide: Variants = {
  enter: (dir: number) => ({ x: dir * SLIDE_PX, opacity: 0 }),
  center: { x: 0, opacity: 1, transition: { duration: 0.28, ease: [0.2, 0.8, 0.2, 1] } },
  exit: (dir: number) => ({
    x: dir * -SLIDE_PX,
    opacity: 0,
    transition: { duration: 0.16, ease: [0.4, 0, 1, 1] },
  }),
};

/**
 * Connecting a source queues its import on the spot. Interests and friend
 * requests are saved on Continue.
 */
export function OnboardingDialog({ username, onClose }: { username: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>('interests');
  const interests = useOnboardingInterests();
  /** +1 forward, -1 back: which side the next step slides in from. */
  const [dir, setDir] = useState(1);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [imports, setImports] = useState(new Map<string, string>());
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [profile, setProfile] = useState('');
  const [files, setFiles] = useState<ImportFileInput[]>([]);
  const startImport = useStartImport();
  const sources = useImportSources();
  const labels = useLabels();
  const listed = (sources.data?.sources ?? []).filter((source) => source.available);
  const active = listed.find((source) => source.id === sourceId);
  const reduce = useReducedMotion();
  const activeBrand = active && sourceBrand(active.id);
  const [finishing, setFinishing] = useState(false);
  const choose = (id: string | null) => {
    setSourceId(id);
    setProfile('');
    setFiles([]);
    startImport.reset();
    bodyRef.current?.scrollTo({ top: 0 });
  };
  const launch = () => {
    if (!active?.available || startImport.isPending) return;
    const input = active.access === 'file' ? { files } : { profile: profile.trim() };
    startImport.mutate(
      { source: active.id, ...input, overwrite: false },
      {
        onSuccess: () => {
          setImports((current) => new Map(current).set(active.id, active.label));
          choose(null);
        },
      },
    );
  };
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Map<string, UserSearchResult>>(new Map());
  const [requested, setRequested] = useState<Map<string, UserSearchResult>>(new Map());
  const [sendError, setSendError] = useState(false);
  const sendRequest = useSendFriendRequest();
  const [sending, setSending] = useState(false);

  const idx = STEPS.indexOf(step);
  const connected = [...imports.values()];
  const picked =
    step === 'interests'
      ? interests.selected.length > 0
      : step === 'import'
        ? connected.length > 0
        : selected.size > 0 || requested.size > 0;
  const close = onClose;

  const go = (next: Step) => {
    if (startImport.isPending || sending || finishing || interests.busy) return;
    if (active) choose(null);
    if (next === step) return;
    setSendError(false);
    setDir(STEPS.indexOf(next) > STEPS.indexOf(step) ? 1 : -1);
    if (step === 'interests') interests.advance(() => setStep(next));
    else setStep(next);
  };

  const sendSelected = async () => {
    setSending(true);
    setSendError(false);
    const people = [...selected.values()];
    const results = await Promise.allSettled(
      people.map((person) => sendRequest.mutateAsync(person.username)),
    );
    setSending(false);
    const failed = new Map<string, UserSearchResult>();
    const succeeded = new Map(requested);
    results.forEach((result, i) => {
      const person = people[i]!;
      (result.status === 'rejected' ? failed : succeeded).set(person.id, person);
    });
    setRequested(succeeded);
    setSelected(failed);
    if (failed.size > 0) setSendError(true);
    else go('done');
  };

  const next = () => {
    if (!picked || sending) return;
    if (step === 'friends' && selected.size > 0) void sendSelected();
    else go(STEPS[idx + 1]!);
  };

  const footNote =
    step === 'import' && connected.length > 0
      ? t('onboarding.import.foot', { count: connected.length })
      : step === 'friends' && selected.size > 0
        ? t('onboarding.friends.foot', { count: selected.size })
        : step === 'friends' && requested.size > 0
          ? t('onboarding.friends.sentFoot', { count: requested.size })
          : '';

  const nextLabel = interests.busy
    ? t('common.saving')
    : sending
      ? t('onboarding.friends.sending')
      : step === 'friends' && selected.size > 0
        ? t('onboarding.friends.send', { count: selected.size })
        : t('onboarding.continue');

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay fixed inset-0 z-60 bg-[rgb(8_6_12/0.74)] backdrop-blur-[10px]" />
        <Dialog.Content
          aria-describedby="onboarding-lede"
          // Focus the sheet, not the first stepper tab, so the dialog opens without a focus ring.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
          // The backdrop is part of the content box, so a stray click on it cannot dismiss setup.
          className="dialog-content fixed inset-0 z-60 flex overflow-y-auto p-3 outline-none sm:p-5"
        >
          <m.div
            animate={
              finishing ? { opacity: 0, scale: 0.94, y: 18 } : { opacity: 1, scale: 1, y: 0 }
            }
            transition={{ duration: 0.32, ease: 'easeIn' }}
            onAnimationComplete={() => {
              if (finishing) close();
            }}
            className="m-auto flex max-h-full w-full max-w-[780px] flex-col overflow-hidden rounded-[28px] border border-white/10 bg-[#15141c] bg-[radial-gradient(ellipse_at_95%_0%,#6a429342,transparent_58%),radial-gradient(ellipse_at_0%_10%,#a54a662a,transparent_42%)] shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2 px-4 pt-4 sm:px-7 sm:pt-6">
              <ol className="flex min-w-0 items-center gap-2 sm:gap-4">
                {STEPS.map((item, i) => {
                  const Icon = i < idx ? Check : [LayoutGrid, Download, Users, Sparkles][i]!;
                  return (
                    <li key={item} className="flex items-center gap-2 sm:gap-4">
                      {i > 0 && (
                        <span
                          className={clsx('h-px w-2 sm:w-6', i <= idx ? 'bg-prism' : 'bg-white/15')}
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => go(item)}
                        aria-current={idx === i ? 'step' : undefined}
                        aria-label={t(`onboarding.steps.${item}`)}
                        className={clsx(
                          'flex cursor-pointer items-center gap-2 font-label text-xs font-bold tracking-label',
                          idx === i ? 'text-fg' : 'text-dim hover:text-fg',
                        )}
                      >
                        <span
                          className={clsx(
                            'grid size-8 place-items-center rounded-full',
                            idx === i
                              ? 'bg-prism text-on-prism'
                              : i < idx
                                ? 'bg-pink/15 text-pink-ink'
                                : 'bg-white/6',
                          )}
                        >
                          <Icon size={16} />
                        </span>
                        <span
                          className={idx === i ? 'hidden min-[400px]:inline' : 'hidden md:inline'}
                        >
                          {t(`onboarding.stepNames.${item}`)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
              <Dialog.Close
                aria-label={t('onboarding.close')}
                title={t('onboarding.closeHint')}
                className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full bg-white/5 text-muted hover:bg-white/10"
              >
                <X size={17} />
              </Dialog.Close>
            </div>

            <div
              ref={bodyRef}
              className="flex scrollbar-thin min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto px-4 py-6 sm:px-7"
            >
              <AnimatePresence
                mode="wait"
                initial={false}
                custom={dir}
                onExitComplete={() => bodyRef.current?.scrollTo({ top: 0 })}
              >
                <m.div
                  key={step}
                  custom={dir}
                  variants={slide}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  className="flex flex-col gap-5"
                >
                  <div className="flex flex-col gap-2">
                    {step === 'done' && (
                      <m.div
                        aria-hidden
                        initial={reduce ? false : { scale: 0.4, rotate: -22 }}
                        animate={{ scale: 1, rotate: 0 }}
                        transition={{ type: 'spring', stiffness: 240, damping: 14 }}
                        className="mb-3 grid size-16 place-items-center rounded-2xl bg-prism text-on-prism shadow-[0_0_46px_#dd72ac44]"
                      >
                        <Check size={34} strokeWidth={3} />
                      </m.div>
                    )}
                    <Dialog.Title asChild>
                      <h1 className="font-heading text-[clamp(36px,5vw,48px)] leading-[0.96] uppercase">
                        {t(`onboarding.${step}.title`)}
                      </h1>
                    </Dialog.Title>
                    <p
                      id="onboarding-lede"
                      className="text-sm leading-relaxed text-pretty text-muted"
                    >
                      {t(`onboarding.${step}.lede`)}
                    </p>
                  </div>

                  {step === 'interests' && (
                    <>
                      <MediaInterests
                        selected={interests.selected}
                        onChange={interests.onChange}
                        disabled={interests.busy}
                      />
                      {interests.failed && (
                        <p role="alert" className="text-sm text-red-300">
                          {t('onboarding.interests.error')}
                        </p>
                      )}
                    </>
                  )}

                  {step === 'import' &&
                    (active ? (
                      <div className="flex flex-col gap-4 rounded-2xl border border-white/10 bg-black/20 p-4">
                        <div className="flex items-center gap-3">
                          {activeBrand && (
                            <BrandTile brand={activeBrand} className="size-10 rounded-xl" />
                          )}
                          <h2 className="text-lg font-bold">{active.label}</h2>
                        </div>
                        {active.id === 'steam' ? (
                          <SteamImportField profile={profile} onProfile={setProfile} />
                        ) : active.id === 'jellyfin' ? (
                          <JellyfinPicker files={files} onFiles={setFiles} />
                        ) : active.access === 'file' ? (
                          <FilePicker sourceId={active.id} files={files} onFiles={setFiles} />
                        ) : (
                          <Input
                            name="importProfile"
                            label={t('profile.import.choose.field')}
                            value={profile}
                            autoComplete="off"
                            placeholder={t(placeholderKey(active.id))}
                            onChange={(event) => setProfile(event.target.value)}
                          />
                        )}
                        {startImport.isError && (
                          <p role="alert" className="text-sm text-red-300">
                            {t('profile.import.errors.start')} {startImport.error.message}
                          </p>
                        )}
                      </div>
                    ) : sources.isPending ? (
                      <p>{t('profile.import.sources.loading')}</p>
                    ) : sources.isError ? (
                      <div role="alert">
                        {t('profile.import.sources.error')}{' '}
                        <Button onClick={() => void sources.refetch()}>
                          {t('profile.import.retry')}
                        </Button>
                      </div>
                    ) : listed.length === 0 ? (
                      <p>{t('profile.import.sources.empty')}</p>
                    ) : (
                      <ul className="grid gap-2.5 sm:grid-cols-2">
                        {listed.map((source) => {
                          const brand = sourceBrand(source.id);
                          const queued = imports.has(source.id);
                          const Icon = queued
                            ? Check
                            : source.access === 'file' && source.id !== 'jellyfin'
                              ? Upload
                              : ChevronRight;
                          return (
                            <li key={source.id}>
                              <button
                                type="button"
                                disabled={queued}
                                onClick={() => choose(source.id)}
                                className={clsx(
                                  'flex h-full w-full items-center gap-3 rounded-2xl border p-3 text-left transition',
                                  queued
                                    ? 'border-emerald-300/30 bg-emerald-300/5'
                                    : 'cursor-pointer border-white/10 bg-white/5 hover:border-pink/60 hover:bg-white/10',
                                )}
                              >
                                {brand && (
                                  <BrandTile
                                    brand={brand}
                                    className="size-11 shrink-0 rounded-xl"
                                  />
                                )}
                                <span className="flex min-w-0 flex-1 flex-col gap-1">
                                  <span className="font-bold">{source.label}</span>
                                  <span className="flex flex-wrap gap-x-2 gap-y-1 text-[11px] text-muted">
                                    {queued
                                      ? t('onboarding.import.connected')
                                      : source.kinds.map((kind) => (
                                          <span
                                            key={kind}
                                            className="inline-flex items-center gap-1"
                                          >
                                            <KindIcon kind={kind} className="size-3.5" />
                                            {labels.kindSingular(kind)}
                                          </span>
                                        ))}
                                  </span>
                                </span>
                                <Icon
                                  className={queued ? 'text-emerald-300' : 'text-muted'}
                                  size={16}
                                />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    ))}

                  {step === 'friends' && (
                    <FriendsStep
                      username={username}
                      query={query}
                      onQuery={setQuery}
                      selected={selected}
                      requested={requested}
                      onToggle={(person) =>
                        setSelected((current) => {
                          const nextSet = new Map(current);
                          if (nextSet.has(person.id)) nextSet.delete(person.id);
                          else nextSet.set(person.id, person);
                          return nextSet;
                        })
                      }
                      error={sendError}
                    />
                  )}

                  {step === 'done' && (
                    <div className="flex flex-col gap-4">
                      {(connected.length > 0 || requested.size > 0) && (
                        <dl className="grid gap-3 sm:grid-cols-2">
                          <Recap
                            label={t('onboarding.done.sources')}
                            value={connected.length}
                            note={
                              connected.length > 0
                                ? t('onboarding.done.sourcesNote', {
                                    names: connected.join(', '),
                                  })
                                : t('onboarding.done.sourcesNone')
                            }
                          />
                          <Recap
                            label={t('onboarding.done.requests')}
                            value={requested.size}
                            note={
                              requested.size > 0
                                ? t('onboarding.done.requestsNote')
                                : t('onboarding.done.requestsNone')
                            }
                          />
                        </dl>
                      )}
                      <p className="text-sm leading-relaxed text-muted">
                        {connected.length > 0
                          ? t('onboarding.done.noteImport')
                          : t('onboarding.done.noteEmpty')}
                      </p>
                    </div>
                  )}
                </m.div>
              </AnimatePresence>
            </div>

            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-black/10 px-4 py-4 sm:px-7">
              {active ? (
                <>
                  <FooterButton
                    onClick={() => {
                      if (!startImport.isPending) choose(null);
                    }}
                  >
                    <InlineIcon icon={ArrowLeft} />
                    {t('onboarding.back')}
                  </FooterButton>
                  <Button
                    disabled={
                      startImport.isPending ||
                      !active.available ||
                      (active.access === 'file' ? !files.length : !profile.trim())
                    }
                    onClick={launch}
                  >
                    {t(
                      startImport.isPending
                        ? 'profile.import.choose.starting'
                        : 'profile.import.choose.import',
                    )}
                  </Button>
                </>
              ) : (
                <>
                  {idx > 0 && (
                    <FooterButton onClick={() => go(STEPS[idx - 1]!)}>
                      <InlineIcon icon={ArrowLeft} />
                      {t('onboarding.back')}
                    </FooterButton>
                  )}
                  <span className="flex-1 font-label text-xs font-semibold tracking-label text-dim">
                    <span className="hidden sm:inline">{footNote}</span>
                  </span>
                  {step === 'done' ? (
                    <Button
                      disabled={finishing}
                      onClick={() => (reduce ? close() : setFinishing(true))}
                    >
                      {t('onboarding.done.home')}
                      <InlineIcon icon={ArrowRight} />
                    </Button>
                  ) : (
                    <>
                      {picked && step === 'friends' && selected.size > 0 && (
                        <button
                          type="button"
                          disabled={sending}
                          className="cursor-pointer text-xs font-bold text-muted hover:text-fg"
                          onClick={() => go('done')}
                        >
                          {t('onboarding.skip')}
                        </button>
                      )}
                      <Button
                        disabled={sending || interests.busy}
                        onClick={() => (picked ? next() : go(STEPS[idx + 1]!))}
                      >
                        {picked ? nextLabel : t('onboarding.skip')}
                        <InlineIcon icon={ArrowRight} />
                      </Button>
                    </>
                  )}
                </>
              )}
            </div>
          </m.div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function FooterButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-10 cursor-pointer items-center gap-2 rounded-full px-3 text-[13px] font-bold tracking-[0.06em] text-fg shadow-[inset_0_0_0_1px_rgb(255_255_255/0.18)] transition hover:shadow-[inset_0_0_0_1px_var(--color-pink)]"
    >
      {children}
    </button>
  );
}

function Recap({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-2xl border border-white/10 bg-white/5 px-5 py-4.5">
      <dt className="font-label text-[10px] font-bold tracking-[0.12em] text-dim">{label}</dt>
      <dd className="w-fit text-prism font-heading text-[34px] leading-none">{value}</dd>
      <dd className="text-[13px] text-muted">{note}</dd>
    </div>
  );
}

function FriendsStep({
  username,
  query,
  onQuery,
  selected,
  requested,
  onToggle,
  error,
}: {
  username: string;
  query: string;
  onQuery: (query: string) => void;
  selected: Map<string, UserSearchResult>;
  requested: Map<string, UserSearchResult>;
  onToggle: (person: UserSearchResult) => void;
  error: boolean;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const debounced = useDebounced(query).trim();
  const searching = debounced.length >= 2;
  const { data: results, isFetching, isError } = useUserSearch(debounced);

  const invite = async () => {
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}/users/${encodeURIComponent(username)}`,
      );
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const people = searching
    ? (results ?? []).filter((person) => person.friendState !== 'self')
    : [...requested.values(), ...selected.values()];

  return (
    <div className="flex flex-col gap-3.5">
      <label className="flex flex-wrap items-center rounded-xl bg-white/6 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.14)] transition focus-within:shadow-[inset_0_0_0_1px_var(--color-pink),0_0_0_4px_rgb(217_107_176/0.16)]">
        <Search aria-hidden className="ml-4 size-4 shrink-0 text-dim" strokeWidth={2.2} />
        <input
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          aria-label={t('onboarding.friends.search')}
          placeholder={t('onboarding.friends.search')}
          autoComplete="off"
          className="min-w-32 flex-1 bg-transparent px-3 py-3.5 text-base text-fg outline-none placeholder:text-dim"
        />
        <button
          type="button"
          onClick={() => void invite()}
          className={clsx(
            'cursor-pointer px-4 py-3.5 font-label text-[11px] font-bold tracking-[0.08em] whitespace-nowrap transition hover:text-pink',
            copied ? 'text-[#e58cc4]' : 'text-muted',
          )}
        >
          {copied ? t('onboarding.friends.copied') : t('onboarding.friends.invite')}
        </button>
      </label>

      {people.length > 0 && (
        <div className="font-label text-[11px] font-bold tracking-[0.12em] text-dim">
          {searching ? t('onboarding.friends.results') : t('onboarding.friends.selected')}
        </div>
      )}

      {searching && isError ? (
        <p role="alert" className="text-[15px] text-red-400">
          {t('onboarding.friends.searchFailed')}
        </p>
      ) : searching && isFetching && people.length === 0 ? (
        <SkeletonRegion as="ul" className="flex flex-col">
          {Array.from({ length: 3 }, (_, index) => (
            <li
              key={index}
              aria-hidden
              className="flex items-center gap-3.5 py-2.75 shadow-[inset_0_-1px_0_rgb(255_255_255/0.08)]"
            >
              <Bone className="size-9 shrink-0 rounded-full" />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <Bone className="h-4 w-2/5" />
                <Bone className="h-2.5 w-1/4" />
              </div>
              <Bone className="h-10 w-24 rounded-full" />
            </li>
          ))}
        </SkeletonRegion>
      ) : people.length > 0 ? (
        <ul className="flex flex-col">
          {people.map((person) => (
            <PersonRow
              key={person.id}
              person={person}
              picked={selected.has(person.id)}
              requested={requested.has(person.id)}
              onToggle={() => onToggle(person)}
            />
          ))}
        </ul>
      ) : (
        <div className="rounded-2xl bg-linear-to-br from-violet-400/10 to-pink/5 p-6 text-sm leading-relaxed text-muted">
          {searching
            ? t('onboarding.friends.noMatches', { query: debounced })
            : t('onboarding.friends.empty')}
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-400">
          {t('onboarding.friends.sendFailed')}
        </p>
      )}
    </div>
  );
}

const STATE_KEY = {
  friends: 'onboarding.friends.already',
  outgoing: 'onboarding.friends.pending',
  incoming: 'onboarding.friends.incoming',
} as const;

function PersonRow({
  person,
  picked,
  requested,
  onToggle,
}: {
  person: UserSearchResult;
  picked: boolean;
  requested: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const settled = person.friendState !== 'none' && person.friendState !== 'self';

  return (
    <li className="flex items-center gap-3.5 py-2.75 shadow-[inset_0_-1px_0_rgb(255_255_255/0.08)]">
      <Avatar name={person.username} src={person.image} size={44} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="truncate text-[15px] font-semibold">
          {person.name}{' '}
          <span className="font-label text-xs font-medium text-dim">@{person.username}</span>
        </div>
      </div>
      {requested ? (
        <span className="flex h-10 shrink-0 items-center gap-1.5 px-4 text-xs font-bold tracking-[0.06em] text-[#e58cc4]">
          <InlineIcon icon={Check} />
          {t('onboarding.friends.requested')}
        </span>
      ) : settled ? (
        <span className="flex h-10 shrink-0 items-center gap-1.5 px-4 font-label text-[11px] font-bold tracking-[0.08em] text-dim">
          {person.friendState === 'friends' && <InlineIcon icon={Check} />}
          {t(STATE_KEY[person.friendState as keyof typeof STATE_KEY])}
        </span>
      ) : (
        <button
          type="button"
          onClick={onToggle}
          aria-pressed={picked}
          className={clsx(
            'flex h-10 min-w-[124px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 text-xs font-bold tracking-[0.06em] whitespace-nowrap transition hover:brightness-90',
            picked
              ? 'bg-pink/16 text-[#e58cc4] shadow-[inset_0_0_0_1px_rgb(217_107_176/0.55)]'
              : 'bg-fg text-on-prism',
          )}
        >
          <InlineIcon icon={picked ? Check : Plus} />
          {picked ? t('onboarding.friends.picked') : t('onboarding.friends.add')}
        </button>
      )}
    </li>
  );
}
