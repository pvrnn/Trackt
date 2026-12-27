import { createFileRoute, Link, redirect, useLoaderData } from '@tanstack/react-router';
import { m, useInView, useReducedMotion } from 'motion/react';
import { Trans, useTranslation } from 'react-i18next';
import { useRef, useEffect, useMemo, useState, type ReactNode, type PointerEvent } from 'react';
import clsx from 'clsx';
import {
  Pause,
  Play,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
  ArrowUpRight,
  Check,
  EyeOff,
  Hash,
} from 'lucide-react';
import {
  trophyDefinition,
  TROPHY_TIER_POINTS,
  MEDIA_KINDS,
  type MediaKind,
  type NewsTopic,
} from '@trackt/shared';
import {
  TIER_MATERIAL,
  coverGradient,
  portraits,
  useMediaSearch,
  useNewsFeed,
  useShowcase,
} from '@trackt/client';
import { Badge } from '../components/trophies/Badge';
import { useTrophyCopy } from '../components/trophies/copy';
import { AuraBackground } from '../components/layout/AuraBackground';
import { MarketingFooter } from '../components/layout/MarketingFooter';
import { LandingPip } from '../components/marketing/LandingPip';
import { MarketingNav } from '../components/layout/MarketingNav';
import { art } from '../components/marketing/CoverWall';
import { BrandMark, BrandTile, brandTitle, type Brand } from '../components/ui/BrandLogo';
import { PixelPortrait } from '../components/ui/Avatar';
import { buttonClassName } from '../components/ui/Button';

import { kindDotClass } from '../components/ui/KindDot';
import { KindIcon } from '../components/ui/KindIcon';
import { Bone, SkeletonRegion } from '../components/ui/Skeleton';
import { useLabels } from '../lib/labels';
import { hasSession } from '../lib/session-redirect';
import { loadShowcaseForRender, useSeedShowcase } from '../lib/showcase-ssr';

const MotionLink = m.create(Link);

export const Route = createFileRoute('/')({
  beforeLoad: async () => {
    if (await hasSession()) throw redirect({ to: '/home', replace: true });
  },
  loader: () => loadShowcaseForRender(),
  component: Landing,
});

const GITHUB_URL = 'https://github.com/pvrnn/Trackt';

/** A title the demos can show: the instance's own, or the design's invented one. */
interface Showpiece {
  title: string;
  kind: MediaKind;
  coverUrl: string | null;
  /** What to paint when there is no cover. */
  background: string;
}

/** The design's cast, one per kind: what a demo shows on a catalog that lacks the kind. */
const FALLBACK_PIECES: Record<MediaKind, { title: string; art: number }> = {
  movie: { title: 'The Long Static', art: 2 },
  series: { title: 'Neon Harbor', art: 0 },
  anime: { title: 'Ashfall Chronicle', art: 1 },
  manga: { title: 'Paper Cities', art: 4 },
  webtoon: { title: 'Moonlit Courier', art: 3 },
  game: { title: 'Tidewalker', art: 11 },
};

/**
 * The landing's demos draw from what this instance actually carries: the same
 * `GET /media/showcase` batch the cover wall uses (one request, shared cache).
 * `piece(kind, n)` is the n-th title of that kind with real artwork, falling
 * back to the design's invented title only when the catalog has none.
 */
function useShowpieces() {
  const { data: showcase, isPending } = useShowcase();
  return useMemo(() => {
    const byKind = new Map<MediaKind, Showpiece[]>();
    for (const entry of showcase) {
      if (!entry.coverUrl) continue;
      const list = byKind.get(entry.kind) ?? [];
      list.push({
        title: entry.title,
        kind: entry.kind,
        coverUrl: entry.coverUrl,
        background: coverGradient(entry.kind, entry.title),
      });
      byKind.set(entry.kind, list);
    }
    const piece = (kind: MediaKind, index = 0): Showpiece => {
      const real = byKind.get(kind);
      if (real?.length) return real[index % real.length]!;
      const fallback = FALLBACK_PIECES[kind];
      return { title: fallback.title, kind, coverUrl: null, background: art(fallback.art) };
    };
    return { isPending, piece };
  }, [showcase, isPending]);
}

/** A cover-shaped box painted with a showpiece's artwork. */
function Cover({ piece, className }: { piece: Showpiece; className?: string }) {
  return (
    <span
      aria-hidden
      className={clsx(
        'block bg-cover bg-center shadow-[inset_0_0_0_1px_rgb(255_255_255/0.14)]',
        className,
      )}
      style={
        piece.coverUrl
          ? { backgroundImage: `url(${piece.coverUrl})` }
          : { background: piece.background }
      }
    />
  );
}

const AVATAR_WARM = 'bg-[linear-gradient(135deg,#d9a441,#d96bb0)]';
const AVATAR_COOL = 'bg-[linear-gradient(135deg,#a78bfa,#6d8bf0)]';

export function Landing() {
  // strict: false so the shared Landing also works on /landing, whose route id is not '/'
  useSeedShowcase(useLoaderData({ strict: false }));
  return (
    <>
      <AuraBackground variant="marketing" />
      <div data-landing className="relative isolate overflow-x-clip">
        <Hero />
        <Kinds />
        <Features />
        <Import />
        <Discord />
        <Open />
        <Closer />
        <MarketingFooter />
      </div>
    </>
  );
}

function Section({
  id,
  className,
  children,
}: {
  id?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="landing-section">
      <div className={clsx('mx-auto max-w-[1360px] px-5 py-12 sm:px-10 sm:py-16', className)}>
        {children}
      </div>
    </section>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h2
      data-pip-stop
      className="m-0 w-fit max-w-full pr-[clamp(58px,8vw,106px)] font-display text-[clamp(2.1rem,4.2vw,3.35rem)] leading-[0.95] font-normal text-balance uppercase motion-reduce:pr-0"
    >
      <span>{children}</span>
    </h2>
  );
}

/** Heading on the left, a short paragraph beside it, bottoms aligned. */
function SectionHead({ title, body }: { title: ReactNode; body: string }) {
  return (
    <div className="flex flex-wrap items-end gap-x-10 gap-y-4">
      <SectionTitle>{title}</SectionTitle>
      <p className="mb-1.5 max-w-[460px] text-[17px] leading-relaxed text-pretty text-muted">
        {body}
      </p>
    </div>
  );
}

/** A secondary pill with a trailing icon, for links that leave the page. */
function OutLink({
  href,
  brand,
  children,
  size = 'md',
}: {
  href: string;
  brand?: Brand;
  children: ReactNode;
  size?: 'md' | 'lg';
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={buttonClassName({
        variant: 'secondary',
        size,
        className: size === 'lg' ? 'px-7 py-4.25' : 'px-6.5 py-3.5',
      })}
    >
      {brand && <BrandMark brand={brand} className="size-4" />}
      {children}
      <ArrowUpRight aria-hidden className="size-4" strokeWidth={2.4} />
    </a>
  );
}

function Hero() {
  const { t } = useTranslation();
  return (
    <header className="horizon text-center">
      <MarketingNav />
      <div className="horizon-copy px-5">
        <LandingPip />
        <h1 className="font-display uppercase">{t('marketing.hero.title')}</h1>
        <p className="mx-auto mt-5 max-w-[52ch] text-lg leading-snug font-medium text-balance sm:text-xl">
          {t('marketing.hero.body')}
        </p>
        <div className="mt-7 flex justify-center">
          <Link
            to="/register"
            className="inline-flex min-h-14 items-center justify-center gap-4 rounded-full bg-[#1a1933] px-7 text-lg font-semibold text-white shadow-lg transition-colors hover:bg-[#403562] sm:min-h-16 sm:px-11 sm:text-xl"
          >
            {t('marketing.hero.start')} <ArrowRight aria-hidden size={22} />
          </Link>
        </div>
      </div>
      <CoverReel />
    </header>
  );
}

function usePlayback(
  interval: number | ((position: number) => number),
  stillFrame = 0,
  suspended = false,
) {
  const ref = useRef<HTMLDivElement>(null);
  const visible = useInView(ref, { amount: 0.25 });
  const reduced = useReducedMotion();
  const [playing, setPlaying] = useState<boolean>();
  const [frame, setFrame] = useState(0);
  const running = playing ?? !reduced;
  const position = playing === undefined && reduced ? stillFrame : frame;
  const delay = typeof interval === 'function' ? interval(position) : interval;
  useEffect(() => {
    if (!visible || !running || suspended) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setFrame((value) => value + 1);
    }, delay);
    return () => window.clearInterval(timer);
  }, [visible, running, delay, suspended]);
  function seek(value: number, play = false) {
    setPlaying(play);
    setFrame(value);
  }
  return { ref, position, running, seek, toggle: () => seek(position, !running) };
}

function PlaybackButton({
  running,
  toggle,
}: Pick<ReturnType<typeof usePlayback>, 'running' | 'toggle'>) {
  const { t } = useTranslation();
  const Icon = running ? Pause : Play;
  return (
    <button
      type="button"
      className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-white/10"
      onClick={toggle}
      aria-label={t(running ? 'marketing.pause' : 'marketing.play')}
    >
      <Icon size={16} aria-hidden />
    </button>
  );
}

function CoverReel() {
  const { t } = useTranslation();
  const labels = useLabels();
  const { data } = useShowcase();
  const { piece } = useShowpieces();
  const covers = data.filter((entry) => entry.coverUrl).slice(0, 15);
  const items = covers.length ? covers : MEDIA_KINDS.map((kind) => piece(kind));
  const drag = useRef<{ id: number; start: number; stride: number; delta: number } | null>(null);
  const [travel, setTravel] = useState<number | null>(null);
  const playback = usePlayback(2500, 0, travel !== null);
  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || items.length < 2) return;
    const cover = event.currentTarget.querySelector<HTMLElement>('.reel-cover');
    if (!cover?.offsetWidth) return;
    drag.current = {
      id: event.pointerId,
      start: event.clientX,
      stride: cover.offsetWidth * 0.94,
      delta: 0,
    };
  }
  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    const dx = gesture.start - event.clientX;
    if (!gesture.delta && Math.abs(dx) < 6) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.delta = dx / gesture.stride;
    setTravel(gesture.delta);
  }
  function finishDrag(event: PointerEvent<HTMLDivElement>) {
    // Touch transfers implicit capture from the cover to the stage on the first move.
    if (event.type === 'lostpointercapture' && event.target !== event.currentTarget) return;
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    drag.current = null;
    if (gesture.delta && event.type === 'pointerup') {
      const distance = Math.abs(gesture.delta);
      const steps = distance < 0.22 ? 0 : Math.max(1, Math.round(distance));
      playback.seek(playback.position + Math.sign(gesture.delta) * steps, playback.running);
    }
    setTravel(null);
  }
  const { position: index, seek: setIndex } = playback;
  const count = items.length;
  const center = index + Math.round(travel ?? 0);
  const active = ((center % count) + count) % count;
  const current = items[active]!;
  const half = Math.floor(count / 2);
  return (
    <div ref={playback.ref} className="reel text-fg">
      <div
        className="reel-stage"
        data-dragging={travel !== null}
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onLostPointerCapture={finishDrag}
      >
        {items.map((item, i) => {
          const slot = ((i - active + half + count) % count) - half;
          const offset = slot + center - index - (travel ?? 0);
          const distance = Math.abs(offset);
          const drop = distance * distance * 2.7 + Math.min(distance, 1) * 8;
          return (
            <button
              type="button"
              key={center + slot}
              tabIndex={-1}
              aria-label={item.title}
              aria-pressed={slot === 0}
              className="reel-cover"
              onClick={() =>
                slot === 0 ? playback.toggle() : setIndex(center + slot, playback.running)
              }
              style={{
                zIndex: 10 - Math.abs(slot),
                opacity: distance > 5 ? 0 : 1,
                visibility: distance > 5 ? 'hidden' : 'visible',
                transform: `translate(${offset * 94}%, min(${drop}%, ${drop * 2}px)) rotate(${offset * 6}deg) scale(${1.09 - Math.min(distance, 1) * 0.13})`,
                background: coverGradient(item.kind, item.title),
              }}
            >
              {item.coverUrl ? (
                <img
                  src={item.coverUrl}
                  width={300}
                  height={450}
                  alt=""
                  draggable={false}
                  className="size-full object-cover"
                />
              ) : (
                item.title
              )}
            </button>
          );
        })}
      </div>
      <div className="relative z-10 mx-auto flex w-fit max-w-full items-center gap-1 px-2 sm:gap-4 sm:px-4">
        <button
          type="button"
          aria-label={t('marketing.hero.previous')}
          onClick={() => setIndex(index - 1, playback.running)}
          disabled={count === 1}
        >
          <ChevronLeft aria-hidden />
        </button>
        <div
          aria-live={playback.running ? 'off' : 'polite'}
          aria-atomic="true"
          className="w-[min(45vw,16rem)]"
        >
          <div className="line-clamp-2 text-base leading-tight font-bold wrap-anywhere sm:text-lg">
            {current.title}
          </div>
          <div className="font-label text-xs font-bold tracking-label text-muted">
            {labels.kind(current.kind)}
          </div>
        </div>
        <button
          type="button"
          aria-label={t('marketing.hero.next')}
          onClick={() => setIndex(index + 1, playback.running)}
          disabled={count === 1}
        >
          <ChevronRight aria-hidden />
        </button>
      </div>
    </div>
  );
}

/** How far along each kind's sample reads, as the bar under it. */
const KIND_PROGRESS: Record<MediaKind, number> = {
  movie: 100,
  series: 38,
  anime: 75,
  manga: 62,
  webtoon: 84,
  game: 45,
};

function Kinds() {
  const { t } = useTranslation();
  const labels = useLabels();
  const { piece } = useShowpieces();
  const playback = usePlayback(2800);
  const active = MEDIA_KINDS[playback.position % MEDIA_KINDS.length]!;
  const { results } = useMediaSearch('Solo Leveling');
  // Some catalogs still classify the webtoon as manga.
  const solo = results.find(
    (item) =>
      item.title === 'Solo Leveling' &&
      (item.kind === 'webtoon' || item.kind === 'manga') &&
      item.coverUrl,
  );
  const example = (kind: MediaKind) =>
    kind === 'webtoon'
      ? { kind, title: 'Solo Leveling', coverUrl: solo?.coverUrl ?? null, background: art(3) }
      : piece(kind);
  const shown = example(active);
  return (
    <Section className="grid items-center gap-8 lg:grid-cols-[2fr_3fr]">
      <div>
        <SectionTitle>
          {t('marketing.kinds.titleTop')}
          <br />
          {t('marketing.kinds.titleBottom')}
        </SectionTitle>
        <p className="mt-4 max-w-[42ch] text-muted">{t('marketing.kinds.body')}</p>
      </div>
      <div ref={playback.ref} className="min-w-0">
        <div className="flex items-end gap-1.5 sm:gap-3">
          {MEDIA_KINDS.map((kind, i) => (
            <button
              type="button"
              className="shelf-item relative min-w-0 flex-1 cursor-pointer"
              key={kind}
              aria-label={labels.kind(kind)}
              aria-pressed={kind === active}
              onClick={() => playback.seek(i)}
            >
              <Cover piece={example(kind)} className="aspect-[2/3] rounded-lg" />
              {!example(kind).coverUrl && (
                <div
                  aria-hidden
                  className="absolute inset-0 flex flex-col items-center justify-center gap-1 rounded-lg bg-black/45 font-display text-[clamp(9px,1.3vw,16px)] text-white"
                >
                  <img src="/sprite.svg" width="21" height="18" alt="" />
                  {labels.kind(kind)}
                </div>
              )}
            </button>
          ))}
        </div>
        <div className="relative mt-5">
          <div className="absolute -top-2 right-0 z-10">
            <PlaybackButton {...playback} />
          </div>
          <div key={active} aria-live={playback.running ? 'off' : 'polite'} className="arrive">
            <h3 className="flex items-center gap-2 font-display text-2xl">
              <KindIcon kind={active} className="size-5 shrink-0" />
              {labels.kind(active)}
            </h3>
            <p className="my-1 text-muted">{t(`marketing.kinds.how.${active}`)}</p>
            <p className="mt-4 font-label text-xs font-bold tracking-label uppercase">
              {t(`marketing.kinds.sample.${active}`, { title: shown.title })}
            </p>
            <div className="mt-2 h-1 bg-white/10">
              <div className="h-full bg-prism" style={{ width: KIND_PROGRESS[active] + '%' }} />
            </div>
          </div>
        </div>
      </div>
    </Section>
  );
}

const MOCK_SURFACE = 'bg-[#17131d] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.1)]';
const sampleTrophies = (['first-log', 'critic', 'polyglot'] as const).map((id) => {
  const { tier } = trophyDefinition(id);
  return { id, tier, points: TROPHY_TIER_POINTS[tier] };
});

function TrophyDemo() {
  const { t } = useTranslation();
  const copy = useTrophyCopy();
  const [selected, select] = useState(sampleTrophies[0]!);
  return (
    <div className="min-w-0">
      <div className="grid grid-cols-3 gap-1.5 sm:gap-3">
        {sampleTrophies.map((trophy) => {
          const color = TIER_MATERIAL[trophy.tier].fg;
          return (
            <button
              key={trophy.id}
              type="button"
              aria-pressed={selected.id === trophy.id}
              onClick={() => select(trophy)}
              className="group flex min-w-0 cursor-pointer flex-col items-center gap-1.5 rounded-xl border border-white/10 bg-white/3 px-1 py-3 transition-colors hover:border-pink/60 hover:bg-white/7 aria-pressed:border-pink aria-pressed:bg-pink-row"
              style={{
                backgroundImage: `radial-gradient(ellipse at 50% 30%, ${color}26, transparent 75%)`,
              }}
            >
              <Badge
                id={trophy.id}
                className="my-1 block size-12 motion-safe:transition-transform motion-safe:group-hover:-translate-y-1 sm:size-16"
              />
              <span className="text-xs leading-tight font-bold sm:text-sm">
                {copy.name(trophy)}
              </span>
              <span
                className="mt-auto font-label text-[9px] font-bold sm:text-[10px] sm:tracking-label"
                style={{ color }}
              >
                {copy.tierPoints(trophy)}{' '}
                <span className="max-sm:sr-only">{t('trophies.ptsUnit')}</span>
              </span>
            </button>
          );
        })}
      </div>
      <p className="mt-3 text-center text-sm text-muted" aria-live="polite">
        {copy.description(selected)}
      </p>
    </div>
  );
}

const demos = {
  trophies: TrophyDemo,
  checkIn: CheckInDemo,
  friends: FriendsDemo,
  news: NewsDemo,
  profile: ProfileDemo,
};

function Features() {
  const { t } = useTranslation();
  const playback = usePlayback(3200);
  const keys = ['checkIn', 'friends', 'news', 'profile', 'trophies'] as const;
  const active = keys[playback.position % keys.length]!;
  return (
    <Section className="grid gap-8 lg:grid-cols-2 lg:items-center">
      <div>
        <SectionTitle>{t('marketing.features.title')}</SectionTitle>
        <div className="mt-7 flex flex-wrap gap-2 lg:flex-col lg:items-start">
          {keys.map((key, i) => (
            <button
              key={key}
              type="button"
              aria-pressed={key === active}
              onClick={() => playback.seek(i)}
              className="flex min-h-11 cursor-pointer items-center gap-2 text-left font-label text-sm font-bold text-muted hover:text-white aria-pressed:text-pink-ink lg:text-lg"
            >
              <ChevronRight className={active === key ? '' : 'opacity-25'} aria-hidden size={18} />
              {t(`marketing.features.${key}.title`)}
            </button>
          ))}
        </div>
      </div>
      <div ref={playback.ref} className="min-w-0">
        <div
          className="grid rounded-3xl bg-[url('/horizon.webp')] bg-cover bg-center p-3 sm:p-7"
          onFocus={() => playback.seek(playback.position)}
          onPointerDown={() => playback.seek(playback.position)}
        >
          {keys.map((key) => {
            const Demo = demos[key];
            return (
              <div
                key={key}
                inert={key !== active}
                className={clsx(
                  'flex min-w-0 flex-col justify-center gap-4 rounded-2xl bg-ink/85 p-4 backdrop-blur-xl [grid-area:1/1] sm:p-6',
                  key === active ? 'arrive' : 'invisible',
                )}
              >
                <p className="text-pretty">{t(`marketing.features.${key}.body`)}</p>
                <Demo />
              </div>
            );
          })}
        </div>
        <div className="flex items-center justify-center gap-2">
          {keys.map((key) => (
            <span
              key={key}
              aria-hidden
              className={clsx('h-1 w-6 rounded-full', key === active ? 'bg-pink' : 'bg-white/20')}
            />
          ))}
          <PlaybackButton {...playback} />
        </div>
      </div>
    </Section>
  );
}

const DEMO_EPISODE = { next: 5, total: 12 };

function CheckInDemo() {
  const { t } = useTranslation();
  const labels = useLabels();
  const { piece } = useShowpieces();
  const [done, setDone] = useState(false);
  const shown = piece('anime');
  const progress = ((DEMO_EPISODE.next - (done ? 0 : 1)) / DEMO_EPISODE.total) * 100;

  return (
    <div
      className={clsx(
        'flex max-w-[420px] items-center gap-3.5 rounded-card-sm bg-[#17131d] py-2.5 pr-3.5 pl-2.5 transition-shadow duration-200',
        done
          ? 'shadow-[inset_0_0_0_1px_rgb(217_107_176/0.55)]'
          : 'shadow-[inset_0_0_0_1px_rgb(255_255_255/0.1)]',
      )}
    >
      <Cover piece={shown} className="h-[81px] w-[54px] shrink-0 rounded-[7px]" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-center gap-1.5">
          <KindIcon kind="anime" className="size-3 shrink-0" />
          <span className="font-label text-[10px] font-bold tracking-label text-dim">
            {labels.kindSingular('anime')}
          </span>
        </span>
        <span className="truncate text-[15px] font-bold">{shown.title}</span>
        <span className="text-[13px] text-muted">
          {done
            ? t('marketing.features.checkIn.done', { next: DEMO_EPISODE.next + 1 })
            : t('marketing.features.checkIn.next', DEMO_EPISODE)}
        </span>
        <span aria-hidden className="mt-0.75 h-0.75 overflow-hidden rounded-full bg-white/10">
          <span
            className="block h-full rounded-full bg-prism transition-[width] duration-400"
            style={{ width: `${progress}%` }}
          />
        </span>
      </div>
      <m.button
        type="button"
        whileTap={{ scale: 0.92 }}
        onClick={() => setDone((current) => !current)}
        aria-pressed={done}
        aria-label={t('marketing.features.checkIn.action', { title: shown.title })}
        className={clsx(
          'relative flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-full transition hover:brightness-115',
          done
            ? 'bg-pink/16 text-[#e58cc4] shadow-[inset_0_0_0_1px_rgb(217_107_176/0.6)]'
            : 'bg-prism text-on-prism',
        )}
      >
        {done && (
          <svg aria-hidden className="pixel-up absolute w-6 fill-[#ffca72]" viewBox="0 0 12 7">
            <path d="M2 1h1v2h2v1H3v2H2V4H0V3h2zm6-1h2v6h2v1H7V6h1V2H7V1h1z" />
          </svg>
        )}
        <Check aria-hidden className="size-5" strokeWidth={3} />
      </m.button>
    </div>
  );
}

const STRONG = <b className="font-semibold text-fg" />;
const SCORE = <span className="font-bold text-[#e58cc4]" />;

function FriendsDemo() {
  const [revealed, reveal] = useState(false);
  const { t } = useTranslation();
  const { piece } = useShowpieces();
  const rated = piece('series');
  const spoiled = piece('series', 1);
  return (
    <div className="flex flex-col gap-2">
      <div className={clsx('flex items-center gap-3 rounded-xl px-3.5 py-3', MOCK_SURFACE)}>
        <Initial className={AVATAR_WARM}>J</Initial>
        <p className="min-w-0 flex-1 text-sm leading-[1.45] text-muted">
          <Trans
            i18nKey="marketing.features.friends.rated"
            values={{ user: 'june_k', title: rated.title, unit: 'E4', score: '9.0' }}
            components={{ b: STRONG, score: SCORE }}
          />
        </p>
        <Cover piece={rated} className="h-11 w-7.5 shrink-0 rounded-[4px]" />
      </div>
      <div className={clsx('flex items-center gap-3 rounded-xl px-3.5 py-3', MOCK_SURFACE)}>
        <Initial className={AVATAR_COOL}>R</Initial>
        <p className="min-w-0 flex-1 text-sm leading-[1.45] text-muted">
          <Trans
            i18nKey="marketing.features.friends.spoiler"
            values={{ user: 'rex', unit: `${spoiled.title} E6` }}
            components={{
              b: STRONG,
              spoiler: (
                <button
                  type="button"
                  aria-pressed={revealed}
                  aria-label={t('marketing.features.friends.spoilerTag')}
                  onClick={() => reveal(!revealed)}
                  className={clsx('cursor-pointer text-fg transition', !revealed && 'blur-[5px]')}
                />
              ),
            }}
          />{' '}
          <span className="inline-flex items-center gap-1 align-middle font-label text-[10px] font-bold tracking-label text-[#e58cc4]">
            <EyeOff aria-hidden className="size-3" strokeWidth={2.4} />
            {t('marketing.features.friends.spoilerTag')}
          </span>
        </p>
        <Cover piece={spoiled} className="h-11 w-7.5 shrink-0 rounded-[4px]" />
      </div>
    </div>
  );
}

function Initial({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span
      aria-hidden
      className={clsx(
        'flex size-8 shrink-0 items-center justify-center rounded-full text-[13px] font-bold text-on-prism',
        className,
      )}
    >
      {children}
    </span>
  );
}

const TOPIC_TONE: Partial<Record<NewsTopic, string>> = {
  renewal: 'bg-pink/18 text-[#e58cc4]',
  release_date: 'bg-kind-series/20 text-[#8fa5f0]',
  adaptation: 'bg-gold/18 text-gold',
  trailer: 'bg-kind-movie/20 text-[#b9a2fb]',
};

/**
 * The instance's two latest stories, linked: news is public (ADR-0005), so a
 * signed-out visitor can follow one. The design's two briefs stand in only
 * when the feed has nothing yet.
 */
function NewsDemo() {
  const { t } = useTranslation();
  const labels = useLabels();
  const { piece } = useShowpieces();
  const { articles, isLoading } = useNewsFeed({});

  const stories =
    articles.length > 0
      ? articles.slice(0, 2).map((article, i) => ({
          key: article.id,
          slug: article.slug as string | null,
          topic: article.topic,
          headline: article.title,
          cover: article.coverUrl
            ? { ...piece(article.kinds[0] ?? 'series', i), coverUrl: article.coverUrl }
            : piece(article.kinds[0] ?? 'series', i),
        }))
      : [
          {
            key: 'renewal',
            slug: null,
            topic: 'renewal' as const,
            headline: t('marketing.features.news.renewed'),
            cover: { ...piece('series'), coverUrl: null, background: art(0) },
          },
          {
            key: 'premiere',
            slug: null,
            topic: 'release_date' as const,
            headline: t('marketing.features.news.premiere'),
            cover: { ...piece('anime'), coverUrl: null, background: art(1) },
          },
        ];

  if (isLoading) {
    return (
      <SkeletonRegion as="ul" className="m-0 flex list-none flex-col p-0">
        {Array.from({ length: 2 }, (_, index) => (
          <li
            key={index}
            aria-hidden
            className="flex items-center gap-3.5 border-t border-white/8 py-3"
          >
            <Bone className="h-[57px] w-[38px] shrink-0 rounded-[5px]" />
            <span className="flex min-w-0 flex-1 flex-col gap-2">
              <Bone className="h-4.5 w-20 rounded-full" />
              <Bone className="h-4 w-4/5" />
            </span>
          </li>
        ))}
      </SkeletonRegion>
    );
  }

  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {stories.map((story) => {
        const body = (
          <>
            <Cover piece={story.cover} className="h-[57px] w-[38px] shrink-0 rounded-[5px]" />
            <span className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
              <span
                className={clsx(
                  'rounded-full px-2.5 py-0.75 font-label text-[10px] font-bold tracking-label',
                  TOPIC_TONE[story.topic] ?? 'bg-white/10 text-muted',
                )}
              >
                {labels.topic(story.topic)}
              </span>
              <span className="text-[15px] leading-[1.3] font-semibold">{story.headline}</span>
            </span>
          </>
        );
        return (
          <li key={story.key} className="border-t border-white/8">
            {story.slug ? (
              <Link
                to="/news/$slug"
                params={{ slug: story.slug }}
                className="group flex items-center gap-3.5 py-3 hover:text-pink"
              >
                {body}
                <ArrowRight
                  aria-hidden
                  className="size-4 shrink-0 text-dim transition group-hover:translate-x-0.5 group-hover:text-pink"
                />
              </Link>
            ) : (
              <div className="flex items-center gap-3.5 py-3">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Share of time per kind in the profile demo, largest first. */
const TIME_SPLIT: [MediaKind, number][] = [
  ['series', 34],
  ['anime', 27],
  ['manga', 21],
  ['webtoon', 9],
  ['movie', 6],
  ['game', 3],
];

function ProfileDemo() {
  const { t } = useTranslation();
  const labels = useLabels();
  const { piece } = useShowpieces();
  const legend = TIME_SPLIT.slice(0, 3)
    .map(([kind, pct]) => `${labels.kindSingular(kind)} ${pct}%`)
    .concat('…')
    .join(' · ');
  return (
    <div className="flex flex-wrap items-end gap-5">
      {/* Top pick in every kind: one cover each. */}
      <div aria-hidden className="flex w-full max-w-80 gap-1.5">
        {MEDIA_KINDS.map((kind) => (
          <Cover
            key={kind}
            piece={piece(kind)}
            className="aspect-[2/3] min-w-0 flex-1 rounded-thumb"
          />
        ))}
      </div>
      <div className="flex min-w-[200px] flex-1 flex-col gap-2">
        <span className="font-label text-[10px] font-bold tracking-[0.12em] text-dim">
          {t('marketing.features.profile.time')}
        </span>
        <span aria-hidden className="flex h-2.5 gap-0.5">
          {TIME_SPLIT.map(([kind, pct]) => (
            <span
              key={kind}
              className={clsx('min-w-1 rounded-[3px]', kindDotClass[kind])}
              style={{ flex: `${pct} 1 0` }}
            />
          ))}
        </span>
        <span className="font-label text-[11px] font-semibold tracking-btn text-muted">
          {legend}
        </span>
      </div>
    </div>
  );
}

/** The importers `@trackt/imports` ships, with the kinds each can yield. */
const IMPORT_SOURCES: { brand: Brand; kinds: MediaKind[] }[] = [
  { brand: 'letterboxd', kinds: ['movie'] },
  { brand: 'myanimelist', kinds: ['anime', 'manga'] },
  { brand: 'anilist', kinds: ['anime', 'manga'] },
  { brand: 'trakt', kinds: ['series', 'movie'] },
  { brand: 'steam', kinds: ['game'] },
  { brand: 'tvtime', kinds: ['movie', 'series', 'anime'] },
  { brand: 'jellyfin', kinds: ['movie', 'series', 'anime'] },
  { brand: 'netflix', kinds: ['movie', 'series', 'anime'] },
];

function Import() {
  const [selected, select] = useState(IMPORT_SOURCES[0]!);
  const { t } = useTranslation();
  const labels = useLabels();
  return (
    <Section id="import" className="flex flex-col gap-9">
      <SectionHead
        title={
          <>
            {t('marketing.import.titleTop')}
            <br />
            {t('marketing.import.titleBottom')}
          </>
        }
        body={t('marketing.import.body')}
      />
      <div>
        <div className="grid grid-cols-4 gap-1 sm:gap-4 lg:grid-cols-8">
          {IMPORT_SOURCES.map((source) => (
            <button
              type="button"
              className="group flex cursor-pointer flex-col items-center gap-3 rounded-2xl py-4 text-[clamp(10px,3vw,14px)] font-semibold text-muted hover:bg-white/5 aria-pressed:bg-white/10 aria-pressed:text-white sm:text-base"
              key={source.brand}
              onClick={() => select(source)}
              aria-pressed={selected === source}
            >
              <BrandTile
                brand={source.brand}
                className="size-[min(14vw,56px)] rounded-xl group-hover:-translate-y-1 motion-safe:transition-transform sm:size-17 lg:size-20"
              />
              {brandTitle(source.brand)}
            </button>
          ))}
        </div>
        <p
          key={selected.brand}
          aria-live="polite"
          className="arrive mt-5 flex flex-wrap items-center justify-center gap-3 font-label text-sm"
        >
          {brandTitle(selected.brand)} <ArrowRight size={16} aria-hidden />
          {selected.kinds.map((kind) => (
            <span className="flex items-center gap-1.5" key={kind}>
              <KindIcon kind={kind} className="size-4 shrink-0" />
              {labels.kind(kind)}
            </span>
          ))}
        </p>
      </div>
    </Section>
  );
}

function Discord() {
  const { t } = useTranslation();
  return (
    <Section
      id="discord"
      className="grid items-center gap-x-16 gap-y-10 lg:grid-cols-[repeat(2,minmax(0,1fr))]"
    >
      <div className="flex min-w-0 flex-col gap-5">
        <div className="flex items-center gap-3">
          <BrandTile brand="discord" className="size-11 rounded-xl" />
          <span className="font-label text-xs font-bold tracking-[0.12em] text-muted">
            {t('marketing.discord.eyebrow')}
          </span>
        </div>
        <SectionTitle>
          {t('marketing.discord.titleTop')}
          <br />
          {t('marketing.discord.titleBottom')}
        </SectionTitle>
        <p className="max-w-[46ch] text-[17px] leading-relaxed text-pretty text-muted">
          {t('marketing.discord.body')}
        </p>
        <div className="mt-1.5 flex">
          <Link
            to="/discord"
            className={buttonClassName({ variant: 'secondary', className: 'px-6.5 py-3.5' })}
          >
            <BrandMark brand="discord" className="size-4" />
            {t('bot.open')} <ArrowRight size={16} aria-hidden />
          </Link>
        </div>
      </div>
      <ChannelDemo />
    </Section>
  );
}

type ChatName = 'Rune' | 'Lumi' | 'Mochi' | 'Trackt';

function ChatLine({ name, children }: { name: ChatName; children: ReactNode }) {
  const bot = name === 'Trackt';
  return (
    <div className="arrive flex items-start gap-2.5">
      {bot ? (
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#484cb3]">
          <img src="/icon.svg" width="26" height="26" alt="" />
        </span>
      ) : (
        <span className="size-8 shrink-0">
          <PixelPortrait portrait={portraits.find((portrait) => portrait.name === name)!} />
        </span>
      )}
      <div className="min-w-0 flex-1 text-sm">
        <strong
          className={bot ? 'text-[#b6bcff]' : name === 'Lumi' ? 'text-[#92d9ff]' : 'text-[#ffc29a]'}
        >
          {name}
        </strong>
        {bot && (
          <span className="ml-2 rounded bg-[#5865f2] px-1 text-[10px] font-bold text-white">
            APP
          </span>
        )}
        <div className="mt-1 wrap-anywhere">{children}</div>
      </div>
    </div>
  );
}

const partyCommand = '/watchparty create';
const demoFrames = partyCommand.length + 10;

function channelDelay(position: number) {
  const frame = position % demoFrames;
  if (frame === 0) return 650;
  if (frame === partyCommand.length) return 450;
  if (frame > partyCommand.length) return 1950;
  return partyCommand[frame] === ' ' ? 200 : 95;
}

function ChannelDemo() {
  const { t } = useTranslation();
  const { piece } = useShowpieces();
  const party = piece('series', 2);
  const playback = usePlayback(channelDelay, partyCommand.length + 6);
  const frame = playback.position % demoFrames;
  const step = Math.max(0, frame - partyCommand.length);
  return (
    <div
      ref={playback.ref}
      className="min-w-0 overflow-hidden rounded-2xl border border-white/15 bg-[#222327] text-[#eeeef1] shadow-2xl"
    >
      <div className="flex items-center gap-2 border-b border-black/40 bg-[#292a2f] px-3 py-1">
        <Hash aria-hidden size={19} className="text-muted" />
        <strong>watch-party</strong>
        <span className="ml-auto rounded bg-white/10 px-2 py-1 font-label text-xs font-bold">
          {t('marketing.discord.demo')}
        </span>
        <button
          type="button"
          className="grid size-11 cursor-pointer place-items-center rounded-full hover:bg-white/10"
          onClick={() => playback.seek(0, true)}
          aria-label={t('marketing.discord.replay')}
        >
          <RotateCcw size={16} aria-hidden />
        </button>
        <PlaybackButton {...playback} />
      </div>
      <div className="grid sm:grid-cols-[62px_1fr]">
        <div aria-hidden className="hidden flex-col items-center gap-3 bg-[#17181b] py-4 sm:flex">
          <BrandTile brand="discord" className="size-9 rounded-xl" />
          <span className="h-px w-7 bg-white/15" />
          <span className="grid size-9 place-items-center rounded-xl bg-[#52489b]">
            <img alt="" width="28" height="28" src="/icon.svg" />
          </span>
        </div>
        <div className="flex h-[450px] min-w-0 flex-col gap-3 p-3 sm:p-5">
          <div className="flex min-h-0 flex-1 flex-col justify-end gap-4 overflow-hidden">
            <ChatLine name="Rune">{t('marketing.discord.ask')}</ChatLine>
            {step >= 1 && (
              <ChatLine name="Lumi">
                <span className="rounded bg-[#5865f2]/25 px-1 text-[#c2c8ff]">{partyCommand}</span>
              </ChatLine>
            )}
            {step >= 2 && (
              <ChatLine name="Trackt">
                {step < 4 ? (
                  <>
                    <p>{t('marketing.discord.choose')}</p>
                    <div className="mt-2 rounded bg-[#141519] px-3 py-2">
                      {party.title.slice(0, step === 2 ? 3 : 40)}
                      <span className="text-[#afb7ff]">▏</span>
                    </div>
                    <div className="mt-2 flex gap-2">
                      {[5, 6, 7].map((n) => (
                        <span
                          key={n}
                          className={clsx(
                            'rounded px-3 py-1',
                            step === 3 && n === 6 ? 'bg-[#5865f2]' : 'bg-white/10',
                          )}
                        >
                          E{n}
                        </span>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="arrive flex gap-3 rounded-md border-l-4 border-[#8791ff] bg-[#303136] p-3">
                    <div className="min-w-0 flex-1">
                      <strong className="block text-xs tracking-label text-[#afb7ff]">
                        {t('marketing.discord.party')}
                      </strong>
                      <span className="my-1 line-clamp-2 font-bold">{party.title}</span>
                      <span className="text-sm text-muted">
                        {t('marketing.discord.partyMeta', { count: Math.min(step - 3, 3) })}
                      </span>
                    </div>
                    <Cover piece={party} className="h-21 w-14 shrink-0 rounded" />
                  </div>
                )}
              </ChatLine>
            )}
            {step >= 5 && (
              <ChatLine name="Rune">
                <span className="text-[#b6bcff]">Join</span> 🍿
              </ChatLine>
            )}
            {step >= 6 && (
              <ChatLine name="Mochi">
                <span className="text-[#b6bcff]">Join</span> {t('marketing.discord.ready')}
              </ChatLine>
            )}
            {step >= 7 && (
              <ChatLine name="Trackt">
                {t(step === 7 ? 'marketing.discord.started' : 'marketing.discord.finished')}
              </ChatLine>
            )}
          </div>
          <div className="rounded-lg bg-white/8 px-3 py-2 text-sm text-muted">
            {step === 0 && frame > 0 ? (
              <span className="flex items-center gap-2">
                <strong className="text-[#92d9ff]">Lumi</strong>
                <span aria-hidden className="border-r-2 border-[#b6bcff] pr-0.5 text-[#e2e5ff]">
                  {partyCommand.slice(0, frame)}
                </span>
              </span>
            ) : step === 1 || step === 3 || step === 6 ? (
              <span className="arrive">{t('marketing.discord.typing')}</span>
            ) : (
              '＋   Message #watch-party'
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const OPEN_ROWS = ['source', 'data', 'selfHost'] as const;

function Open() {
  const { t } = useTranslation();
  return (
    <Section id="open" className="grid items-start gap-x-16 gap-y-8 lg:grid-cols-2">
      <div className="flex flex-col gap-4.5">
        <SectionTitle>{t('marketing.open.title')}</SectionTitle>
        <p className="max-w-[46ch] text-[17px] leading-relaxed text-pretty text-muted">
          {t('marketing.open.body')}
        </p>
        <div className="mt-1.5 flex flex-wrap gap-3">
          <OutLink href={GITHUB_URL} brand="github">
            {t('marketing.open.github')}
          </OutLink>
        </div>
      </div>
      <dl className="m-0 flex flex-col">
        {OPEN_ROWS.map((row) => (
          <div
            key={row}
            className="grid items-baseline gap-5 border-b border-divider py-4.5 sm:grid-cols-[150px_minmax(0,1fr)]"
          >
            <dt className="font-label text-[11px] font-bold tracking-[0.12em] text-dim">
              {t(`marketing.open.${row}.k`)}
            </dt>
            <dd className="m-0 leading-normal text-fg">
              {t(`marketing.open.${row}.v`)}
              {row === 'selfHost' && (
                <>
                  {' '}
                  <code className="font-label text-[13px] text-[#e58cc4]">docker compose up</code>
                </>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

function Closer() {
  const { t } = useTranslation();
  return (
    <section className="relative overflow-hidden">
      <div
        aria-hidden
        className="absolute inset-0 bg-[url('/horizon.webp')] [mask-image:linear-gradient(transparent,black_45%)] bg-cover bg-center opacity-30"
      />
      <div className="relative mx-auto flex max-w-[1360px] flex-col items-center gap-6.5 px-5 pt-26 pb-28 text-center sm:px-10">
        <h2 className="m-0 font-display text-[clamp(2.7rem,6vw,5rem)] leading-[0.92] font-normal uppercase">
          <Trans
            i18nKey="marketing.closer.title"
            components={{ accent: <span className="text-prism" /> }}
          />
        </h2>
        <p className="max-w-[44ch] text-lg leading-relaxed text-[#cfc9d8]">
          {t('marketing.closer.body')}
        </p>
        <MotionLink
          data-pip-stop
          to="/register"
          whileTap={{ scale: 0.97 }}
          className={buttonClassName({ size: 'lg', className: 'px-9 py-4.25' })}
        >
          {t('marketing.closer.cta')}
        </MotionLink>
      </div>
    </section>
  );
}
