import { useMutation } from '@tanstack/react-query';
import { Clock3, Compass, LoaderCircle, Search, X } from 'lucide-react';
import { m, useReducedMotion } from 'motion/react';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { askForPicks, isPipMonthlyLimit, errorStatus } from '@trackt/client';
import { Pip, type PipHandle } from '../pip/Pip';

export interface PipSelection {
  id: number;
  prompt: string;
  items: Awaited<ReturnType<typeof askForPicks>>;
}

export function AskPip({
  autoOpen,
  onSelection,
}: {
  autoOpen: boolean;
  onSelection: (selection: PipSelection) => void;
}) {
  const nextId = useRef(0);
  const search = useMutation({
    mutationFn: (query: string) => askForPicks([query]),
    retry: false,
    gcTime: 0,
  });
  const { t } = useTranslation();
  const panelId = useId();
  const reduced = useReducedMotion();
  const pip = useRef<PipHandle>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const pending = search.isPending;
  const pose = pending
    ? 'Think'
    : search.data?.length && !draft
      ? 'Found'
      : draft
        ? 'Listen'
        : 'Idle';

  function close() {
    setOpen(false);
    setDraft('');
    search.reset();
  }

  const slide = { duration: reduced ? 0 : 0.38, ease: [0.4, 0, 0.2, 1] as const };
  useEffect(() => {
    if (!autoOpen) return;
    const frame = requestAnimationFrame(() => setOpen(true));
    return () => cancelAnimationFrame(frame);
  }, [autoOpen]);

  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) input.current?.focus({ preventScroll: true });
    else if (wasOpen.current) trigger.current?.focus({ preventScroll: true });
    wasOpen.current = open;
  }, [open]);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={open ? t('home.picks.widget') : t('home.picks.invite')}
        onClick={() => {
          pip.current?.greet();
          if (open) input.current?.focus();
          else setOpen(true);
        }}
        className="group ml-1 flex w-fit cursor-pointer items-center rounded-full outline-offset-2 sm:ml-3"
      >
        <Pip
          ref={pip}
          className="size-16 drop-shadow-[0_3px_10px_#d96bb045] group-hover:scale-105 motion-safe:transition-transform sm:-my-3 sm:size-22"
          pose={pose}
        />
        {!open && (
          <m.span
            initial={reduced ? false : { opacity: 0, scale: 0.75 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ ...slide, delay: reduced ? 0 : 0.12 }}
            className="relative -top-2 origin-bottom-left rounded-full bg-[#ffe1ef] px-3 py-1.5 text-xs font-bold whitespace-nowrap text-ink transition-colors group-hover:bg-white before:absolute before:bottom-1 before:-left-1 before:size-3 before:bg-inherit before:[clip-path:polygon(0_100%,100%_0,100%_90%)] sm:-top-3 sm:px-4 sm:py-2 sm:text-sm"
          >
            {t('home.picks.invite')}
          </m.span>
        )}
      </button>
      <m.div
        id={panelId}
        inert={!open}
        className="col-span-full min-w-0 overflow-hidden [overflow-anchor:none]"
        initial={false}
        animate={{ height: open ? 'auto' : 0, opacity: open ? 1 : 0 }}
        transition={slide}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) close();
        }}
      >
        <m.form
          role="search"
          initial={false}
          animate={{ scaleX: open ? 1 : 0.2, y: open ? 0 : -20 }}
          transition={slide}
          onSubmit={(event) => {
            event.preventDefault();
            const prompt = draft.trim();
            if (!open || !prompt || pending) return;
            setDraft('');
            input.current?.focus();
            search.mutate(prompt, {
              onSuccess(items) {
                if (items.length) onSelection({ id: nextId.current++, prompt, items });
                else setDraft(prompt);
              },
              onError: () => setDraft(prompt),
            });
          }}
          className="mt-4 flex min-h-14 origin-[min(22%,300px)_top] items-center gap-1 rounded-[28px] border border-pink-ink/30 bg-glass-well py-1.5 pr-2 pl-5 text-fg transition-colors duration-300 focus-within:border-pink-ink hover:border-pink-ink/70 sm:gap-2"
        >
          <textarea
            ref={input}
            className="field-sizing-content scrollbar-thin min-w-0 flex-1 resize-none py-2 leading-6 outline-none placeholder:text-muted motion-safe:transition-[max-height] motion-safe:duration-150 max-sm:placeholder:text-sm"
            style={{
              maxHeight: open ? '20dvh' : '2.5rem',
              transitionDelay: open && !reduced ? '360ms' : '0ms',
            }}
            aria-label={t('home.picks.ask')}
            aria-describedby={panelId + '-privacy'}
            placeholder={t('home.picks.placeholder')}
            rows={1}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
            maxLength={600}
            readOnly={pending}
          />
          <button
            type="submit"
            className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full bg-pink-ink text-ink transition-colors hover:bg-fg disabled:cursor-default disabled:bg-white/15 disabled:text-muted"
            disabled={!draft.trim() || pending}
            aria-label={t('home.picks.search')}
          >
            {pending ? (
              <LoaderCircle size={20} className="motion-safe:animate-spin" />
            ) : (
              <Search size={20} />
            )}
          </button>
          <button
            type="button"
            className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full text-muted hover:bg-white/10 hover:text-fg"
            aria-label={t('common.close')}
            onClick={close}
          >
            <X size={18} />
          </button>
        </m.form>
        {pending && (
          <p className="mt-3 text-sm text-muted" role="status">
            {t('home.picks.thinking')}
          </p>
        )}
        {search.isError && (
          <p className="mt-3 text-sm text-pink-ink" role="alert">
            {t(
              isPipMonthlyLimit(search.error)
                ? 'home.picks.monthlyLimit'
                : errorStatus(search.error) === 429
                  ? 'home.picks.slowDown'
                  : 'home.picks.failed',
            )}
          </p>
        )}
        {search.data?.length === 0 && (
          <p className="mt-3 text-sm text-muted" role="status">
            {t('home.picks.noMatch')}
          </p>
        )}
        {search.isIdle && (
          <div className="mt-3 scrollbar-none flex gap-2 overflow-x-auto sm:flex-wrap">
            {[
              { Icon: Search, prompt: t('home.picks.mystery') },
              { Icon: Clock3, prompt: t('home.picks.timeTravel') },
              { Icon: Compass, prompt: t('home.picks.family') },
            ].map(({ Icon, prompt }) => (
              <button
                type="button"
                key={prompt}
                className="flex shrink-0 cursor-pointer items-center gap-2 rounded-full border border-glass-border-strong px-3 py-2 text-left text-sm hover:bg-white/10 focus-visible:-outline-offset-2"
                onClick={() => {
                  setDraft(prompt);
                  input.current?.focus();
                }}
              >
                <Icon className="shrink-0 text-pink-ink" size={15} />
                {prompt}
              </button>
            ))}
          </div>
        )}
        <p id={panelId + '-privacy'} className="mt-3 px-1 text-xs text-muted">
          {t('home.picks.privacy')}
        </p>
      </m.div>
    </>
  );
}
