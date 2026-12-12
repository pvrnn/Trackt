import { Check, Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/Button';
import { GlassCard } from '../ui/GlassCard';
import { Input } from '../ui/Input';
import { Modal, ModalTitle } from '../ui/Modal';
import { CardRowSkeletons, SkeletonRegion } from '../ui/Skeleton';
import { listsApi, useCreateList, useLists, useListsInvalidator } from '@trackt/client';
import { InlineIcon } from '../ui/InlineIcon';

/**
 * Add or remove a title across the viewer's lists (PRD §3.4). `containsMedia`
 * comes back on each summary, so membership is server-stated rather than
 * inferred: a list edited in another tab still shows the truth here.
 */
export function AddToListDialog({
  mediaId,
  mediaTitle,
  onClose,
}: {
  mediaId: string;
  mediaTitle: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { data: lists, isError } = useLists(mediaId);
  const createList = useCreateList();
  const invalidate = useListsInvalidator();
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState('');

  const toggle = async (listId: string, contains: boolean) => {
    setPending(listId);
    setError(null);
    try {
      if (contains) await listsApi.removeItem(listId, mediaId);
      else await listsApi.addItem(listId, mediaId);
      invalidate(listId);
    } catch {
      setError(t('media.saveFailed'));
    } finally {
      setPending(null);
    }
  };

  const createAndAdd = (event: React.FormEvent) => {
    event.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    setError(null);
    createList.mutate(
      { title, description: null, isRanked: false, visibility: 'public' },
      {
        onSuccess: async (created) => {
          setNewTitle('');
          await toggle(created.id, false);
        },
        onError: () => setError(t('media.saveFailed')),
      },
    );
  };

  return (
    <Modal onClose={onClose}>
      <div className="flex flex-col gap-5">
        <div>
          <ModalTitle>{t('media.addToList.title')}</ModalTitle>
          {/* Which title is being added was only in the old aria-label; on screen
              the heading alone is ambiguous once the dialog covers the page. */}
          <p className="mt-1 text-sm text-muted">{mediaTitle}</p>
        </div>

        {isError ? (
          <p role="alert" className="text-[15px] text-red-400">
            {t('media.addToList.loadFailed')}
          </p>
        ) : lists === undefined ? (
          <SkeletonRegion as="ul" className="flex flex-col gap-2">
            <CardRowSkeletons count={3} />
          </SkeletonRegion>
        ) : lists.length === 0 ? (
          <p className="text-[15px] text-muted">{t('media.addToList.empty')}</p>
        ) : (
          <ul className="flex max-h-64 flex-col gap-2 overflow-y-auto">
            {lists.map((entry) => {
              const contains = entry.containsMedia === true;
              return (
                <GlassCard
                  as="li"
                  key={entry.id}
                  className="flex items-center gap-3 rounded-cover px-4 py-3 squircle"
                >
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[15px] font-bold">{entry.title}</span>
                    <span className="font-label text-xs tracking-label text-dim">
                      {t('media.addToList.itemCount', { count: entry.itemCount })}
                    </span>
                  </div>
                  <Button
                    variant={contains ? 'secondary' : 'ghost'}
                    disabled={pending !== null}
                    onClick={() => toggle(entry.id, contains)}
                  >
                    {pending === entry.id
                      ? '…'
                      : contains
                        ? [<InlineIcon key="i" icon={Check} />, t('media.addToList.added')]
                        : [<InlineIcon key="i" icon={Plus} />, t('media.addToList.add')]}
                  </Button>
                </GlassCard>
              );
            })}
          </ul>
        )}

        <form onSubmit={createAndAdd} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <Input
              label={t('media.addToList.newList')}
              name="newList"
              value={newTitle}
              maxLength={120}
              onChange={(event) => setNewTitle(event.target.value)}
              placeholder={t('media.addToList.namePlaceholder')}
              className="h-[52px]"
            />
          </div>
          <Button
            type="submit"
            variant="secondary"
            className="sm:h-[52px]"
            disabled={createList.isPending || newTitle.trim().length === 0}
          >
            {createList.isPending
              ? t('media.addToList.creating')
              : t('media.addToList.createAndAdd')}
          </Button>
        </form>

        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}

        <div className="flex justify-end">
          <Button variant="ghost" onClick={onClose}>
            {t('media.addToList.done')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
