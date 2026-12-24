import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { FEEDBACK_CATEGORIES, type FeedbackCategory } from '@trackt/shared';
import { useSubmitFeedback } from '@trackt/client';
import { Button } from '../ui/Button';
import { Bug, Lightbulb, MessageCircle, Send, ShieldCheck, X } from 'lucide-react';
import { Pip } from '../pip/Pip';
import { Modal, ModalTitle, MODAL_EXIT_MS } from '../ui/Modal';
import { useToast } from '../ui/Toast';

const CATEGORY_ICONS = { bug: Bug, feature: Lightbulb, other: MessageCircle };

const CATEGORY_KEYS = {
  bug: 'feedback.category.bug',
  feature: 'feedback.category.feature',
  other: 'feedback.category.other',
} as const satisfies Record<FeedbackCategory, string>;

/**
 * The one feedback surface: category, a message, done. Reports go to the
 * central catalog, so the same inbox serves every deployment: a self-hoster
 * collects suggestions without running anything to receive them.
 *
 * The attached context is named in the dialog rather than collected silently:
 * the instance URL and the page are what make a report reproducible, and nobody
 * should discover after the fact that "feedback" carried metadata. No account
 * identity travels: the instance requires a session, but nothing about the user
 * is forwarded.
 *
 * `media` scopes the same dialog to one work when it is opened from a media
 * page: the copy invites the data problems that page can have, and the id and
 * title ride along so the operator lands on the entry instead of a slug.
 */
export function FeedbackDialog({
  onClose,
  media,
}: {
  onClose: () => void;
  media?: { id: string; title: string };
}) {
  const { t } = useTranslation();
  const submit = useSubmitFeedback();
  const toast = useToast();
  const [category, setCategory] = useState<FeedbackCategory>('bug');
  const [message, setMessage] = useState('');
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const exitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * Close through the animation: flipping `open` plays the fade, and the parent,
   * which owns this component, unmounts it once the fade is over. Every exit
   * goes through here: close button, Escape, backdrop and a successful send.
   */
  const requestClose = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    exitTimer.current = setTimeout(onClose, MODAL_EXIT_MS);
  };

  useEffect(
    () => () => {
      if (exitTimer.current) clearTimeout(exitTimer.current);
    },
    [],
  );

  const placeholder = {
    bug: media ? 'feedback.media.placeholder' : 'feedback.placeholder',
    feature: 'feedback.ideaPlaceholder',
    other: 'feedback.otherPlaceholder',
  } as const;

  const trimmed = message.trim();
  const tooShort = trimmed.length < 10;

  const send = (event: FormEvent) => {
    event.preventDefault();
    if (tooShort || submit.isPending) return;
    submit.mutate(
      {
        category,
        message: trimmed,
        // Read at submit time: the reporter may have opened the dialog from
        // one page and navigated while typing it.
        route: `${window.location.pathname}${window.location.search}`,
        ...(media ? { mediaId: media.id, mediaTitle: media.title } : {}),
      },
      {
        onSuccess: () => {
          requestClose();
          toast({ message: t('feedback.sent') });
        },
      },
    );
  };

  return (
    <Modal open={!closing} onClose={requestClose}>
      <form onSubmit={send} className="flex flex-col gap-5">
        <header className="flex items-center gap-3">
          <Pip still className="size-12 shrink-0" />
          <div className="min-w-0 flex-1">
            <ModalTitle>{t(media ? 'feedback.media.title' : 'feedback.title')}</ModalTitle>
            <p className="text-sm leading-snug [overflow-wrap:anywhere] text-muted">
              {media ? t('feedback.media.about', { title: media.title }) : t('feedback.intro')}
            </p>
          </div>
          <button
            type="button"
            onClick={requestClose}
            aria-label={t('common.close')}
            className="-mr-1 grid size-9 shrink-0 cursor-pointer place-items-center self-start rounded-full text-muted transition hover:bg-white/10 hover:text-fg focus-visible:outline-pink"
          >
            <X size={19} aria-hidden />
          </button>
        </header>

        <fieldset disabled={submit.isPending}>
          <legend className="sr-only">{t('feedback.kind')}</legend>
          <div className="grid grid-cols-3 gap-1 rounded-2xl border border-white/8 bg-black/25 p-1">
            {FEEDBACK_CATEGORIES.map((value) => {
              const Icon = CATEGORY_ICONS[value];
              return (
                <label key={value} className="cursor-pointer">
                  <input
                    type="radio"
                    className="peer sr-only"
                    name="category"
                    value={value}
                    checked={category === value}
                    onChange={() => setCategory(value)}
                  />
                  <span className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-transparent py-2.5 text-sm font-semibold text-muted transition-colors peer-checked:border-pink/30 peer-checked:bg-pink/12 peer-checked:text-pink-ink peer-focus-visible:outline-2 peer-focus-visible:outline-pink hover:bg-white/5 sm:flex-row sm:gap-2">
                    <Icon aria-hidden size={17} />
                    {t(CATEGORY_KEYS[value])}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="flex flex-col gap-2">
          <label htmlFor="feedback-message" className="text-sm font-semibold text-fg">
            {t('feedback.message')}
          </label>
          <div className="rounded-2xl border border-white/15 bg-white/5 transition-colors focus-within:border-pink/60">
            <textarea
              id="feedback-message"
              aria-describedby="feedback-count"
              rows={4}
              maxLength={4000}
              value={message}
              placeholder={t(placeholder[category])}
              onChange={(event) => setMessage(event.target.value)}
              disabled={submit.isPending}
              className="block w-full resize-none bg-transparent px-4 pt-3.5 text-base leading-relaxed text-fg outline-none placeholder:text-muted/80 sm:text-[15px]"
            />
            <p
              id="feedback-count"
              className="flex items-baseline justify-between gap-2 px-4 py-2.5 text-xs text-muted"
            >
              <span>{tooShort ? t('feedback.minLength') : ''}</span>
              <span className="tabular-nums">
                {t('feedback.count', { used: message.length, max: 4000 })}
              </span>
            </p>
          </div>
        </div>

        {submit.error && (
          <p role="alert" className="text-sm text-red-400">
            {t('feedback.error')}
          </p>
        )}

        <footer className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <p className="flex flex-1 gap-2 text-xs leading-relaxed text-muted">
            <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
            {t(media ? 'feedback.media.context' : 'feedback.context')}
          </p>
          <Button type="submit" disabled={tooShort || submit.isPending}>
            <Send size={16} aria-hidden />
            {submit.isPending ? t('feedback.sending') : t('feedback.send')}
          </Button>
        </footer>
      </form>
    </Modal>
  );
}
