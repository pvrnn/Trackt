import * as Dialog from '@radix-ui/react-dialog';
import clsx from 'clsx';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export function WidgetDialog({
  title,
  size = 'wide',
  onClose,
  children,
}: {
  title: string;
  size?: 'small' | 'medium' | 'wide' | 'full';
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const full = size === 'full';
  return (
    <Dialog.Root
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay fixed inset-0 z-30 bg-black/70 backdrop-blur-md" />
        <Dialog.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            if (full && event.currentTarget instanceof HTMLElement) {
              event.preventDefault();
              event.currentTarget.focus();
            }
          }}
          className={clsx(
            'dialog-content fixed z-30 bg-[#1c1b22] text-fg outline-none',
            full
              ? 'inset-0 overflow-hidden'
              : [
                  'top-1/2 left-1/2 max-h-[90dvh] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto overscroll-contain rounded-3xl border border-white/12 px-4 pb-5 shadow-2xl sm:px-6 sm:pb-6',
                  { small: 'max-w-[460px]', medium: 'max-w-xl', wide: 'max-w-4xl' }[size],
                ],
          )}
        >
          <header
            className={clsx(
              'z-20 flex items-center justify-between gap-3',
              full
                ? 'pointer-events-none absolute inset-x-3 top-3 pl-1'
                : 'sticky top-0 bg-[#1c1b22] py-4',
            )}
          >
            <Dialog.Title
              className={
                full
                  ? 'font-label text-xs font-bold tracking-label uppercase'
                  : 'font-heading text-[28px] leading-tight uppercase'
              }
            >
              {title}
            </Dialog.Title>
            <Dialog.Close
              aria-label={t('common.close')}
              className="pointer-events-auto grid size-9 shrink-0 cursor-pointer place-items-center rounded-full bg-white/6 text-muted transition hover:bg-white/12 hover:text-fg focus-visible:outline-pink"
            >
              <X size={18} />
            </Dialog.Close>
          </header>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
