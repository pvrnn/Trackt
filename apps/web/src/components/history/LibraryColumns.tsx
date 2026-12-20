import * as Popover from '@radix-ui/react-popover';
import { ArrowDown, ArrowUp, Columns3, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LIBRARY_SORTS, LibraryQuerySchema, type LibraryQuery } from '@trackt/shared';

type Column = LibraryQuery['sort'];
const defaults: Column[] = ['name', 'status', 'added', 'score'];
type Preferences = Pick<LibraryQuery, 'sort' | 'direction'> & { columns: Column[] };
const initial: Preferences = { columns: defaults, sort: 'added', direction: 'desc' };

function read(key: string): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (!Array.isArray(saved?.columns)) return initial;
    const columns = [
      ...new Set<Column>(saved.columns.filter((id: Column) => LIBRARY_SORTS.includes(id))),
    ];
    if (!columns.includes('name')) return initial;
    const { sort, direction } = LibraryQuerySchema.parse(saved);
    return { columns, sort, direction };
  } catch {
    return initial;
  }
}

export function useLibraryPreferences(userId: string) {
  const key = 'trackt:library:v1:' + userId;
  const [prefs, setPrefs] = useState(() => read(key));
  const [failed, setFailed] = useState(false);
  function save(patch: Partial<Preferences>) {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  return { prefs, save, failed };
}

export function LibraryColumns({
  columns,
  onChange,
}: {
  columns: Column[];
  onChange: (next: Column[]) => void;
}) {
  const { t } = useTranslation();
  const available = LIBRARY_SORTS.filter((id) => !columns.includes(id));
  function move(index: number, offset: number) {
    const next = [...columns];
    next.splice(index + offset, 0, ...next.splice(index, 1));
    onChange(next);
  }
  return (
    <Popover.Root>
      <Popover.Trigger className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-cover border border-glass-border bg-glass px-3 text-sm font-semibold squircle hover:bg-white/10 data-[state=open]:text-pink-ink">
        <Columns3 size={16} />
        {t('history.library.columns')}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          collisionPadding={12}
          aria-label={t('history.library.columns')}
          className="z-40 max-h-[var(--radix-popover-content-available-height)] w-72 overflow-auto rounded-card border border-glass-border bg-[#201e26] p-2 text-sm text-fg shadow-xl squircle"
        >
          {[...columns, ...available].map((id, i) => {
            const visible = columns.includes(id);
            const column = t(`history.library.${id}`);
            return (
              <div
                key={id}
                className="flex items-center rounded-cover px-2 squircle hover:bg-white/5"
              >
                <label className="flex min-h-10 flex-1 cursor-pointer items-center gap-3 has-disabled:cursor-default">
                  <input
                    type="checkbox"
                    className="size-4 accent-pink"
                    checked={visible}
                    disabled={id === 'name'}
                    onChange={() =>
                      onChange(visible ? columns.filter((c) => c !== id) : [...columns, id])
                    }
                  />
                  {column}
                </label>
                {visible &&
                  [-1, 1].map((offset) => (
                    <button
                      key={offset}
                      className="grid size-8 cursor-pointer place-items-center rounded-thumb text-muted hover:bg-white/10 hover:text-pink disabled:cursor-default disabled:opacity-20"
                      disabled={i + offset < 0 || i + offset >= columns.length}
                      aria-label={t(offset === -1 ? 'history.library.up' : 'history.library.down', {
                        column,
                      })}
                      onClick={() => move(i, offset)}
                    >
                      {offset === -1 ? <ArrowUp size={15} /> : <ArrowDown size={15} />}
                    </button>
                  ))}
              </div>
            );
          })}
          <button
            className="mt-1 flex w-full cursor-pointer items-center gap-2 border-t border-glass-border px-2 pt-3 pb-1 text-pink-ink hover:text-fg"
            onClick={() => onChange(defaults)}
          >
            <RotateCcw size={14} />
            {t('history.library.reset')}
          </button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
