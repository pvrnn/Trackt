import { SteamImportField } from './SteamImportField';
import { X } from 'lucide-react';
import clsx from 'clsx';
import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import {
  useImportSources,
  useStartImport,
  type ImportFileInput,
  type ImportSourceStatus,
} from '@trackt/client';
import { useLabels } from '../../lib/labels';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Modal, ModalTitle } from '../ui/Modal';
import { Bone, SkeletonRegion } from '../ui/Skeleton';
import { BrandTile, sourceBrand } from '../ui/BrandLogo';
import { KindIcon } from '../ui/KindIcon';
import { JellyfinPicker } from './JellyfinPicker';

/**
 * The import wizard (PRD §6): choose a source and import. The run is queued and
 * the dialog closes; the profile's import card follows it from there.
 *
 * Nothing here offers `overwrite`: a wizard should not be able to replace what
 * the viewer already logged, and the CLI remains the advanced path for that.
 */

/** i18n key per source id; the API's ids are strings, so an unknown one falls back. */
const PLACEHOLDER_KEY = {
  mal: 'profile.import.choose.placeholder.mal',
  'mal-browser': 'profile.import.choose.placeholder.mal',
  anilist: 'profile.import.choose.placeholder.anilist',
  letterboxd: 'profile.import.choose.placeholder.letterboxd',
  trakt: 'profile.import.choose.placeholder.trakt',
  steam: 'profile.import.choose.placeholder.steam',
} as const;
type PlaceholderKey =
  | (typeof PLACEHOLDER_KEY)[keyof typeof PLACEHOLDER_KEY]
  | 'profile.import.choose.placeholder.other';
const PLACEHOLDER_BY_ID: Partial<Record<string, PlaceholderKey>> = PLACEHOLDER_KEY;

export function placeholderKey(id: string): PlaceholderKey {
  return PLACEHOLDER_BY_ID[id] ?? 'profile.import.choose.placeholder.other';
}

/** `ImportError.kind` → why it happened, in words a viewer can act on. */
const ERROR_KIND_KEY = {
  credential: 'profile.import.errorKind.credential',
  'not-found': 'profile.import.errorKind.notFound',
  private: 'profile.import.errorKind.private',
  auth: 'profile.import.errorKind.auth',
  http: 'profile.import.errorKind.http',
  malformed: 'profile.import.errorKind.malformed',
  browser: 'profile.import.errorKind.browser',
} as const;
type ErrorKindKey =
  (typeof ERROR_KIND_KEY)[keyof typeof ERROR_KIND_KEY] | 'profile.import.errorKind.other';
const ERROR_KIND_BY_ID: Partial<Record<string, ErrorKindKey>> = ERROR_KIND_KEY;

export function errorKindKey(kind: string | null): ErrorKindKey {
  return (kind !== null ? ERROR_KIND_BY_ID[kind] : undefined) ?? 'profile.import.errorKind.other';
}

export function ImportDialog({
  initialSource = null,
  onClose,
}: {
  /** Opens on this source's input, as RETRY on the profile's import card does. */
  initialSource?: string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const sources = useImportSources();
  const startImport = useStartImport();
  const [sourceId, setSourceId] = useState<string | null>(
    initialSource === 'mal' ? 'mal-browser' : initialSource,
  );
  const [profile, setProfile] = useState('');
  const [files, setFiles] = useState<ImportFileInput[]>([]);
  const [startError, setStartError] = useState<string | null>(null);

  const selected = sources.data?.sources.find((source) => source.id === sourceId) ?? null;
  const trimmed = profile.trim();
  const isFile = selected?.access === 'file';
  const canStart =
    selected !== null && selected.available && (isFile ? files.length > 0 : trimmed.length > 0);

  const launch = () => {
    if (!canStart) return;
    setStartError(null);
    const input = isFile
      ? { source: selected.id, files }
      : { source: selected.id, profile: trimmed };
    startImport.mutate(
      { ...input, overwrite: false },
      { onSuccess: onClose, onError: (error) => setStartError(error.message) },
    );
  };

  return (
    <Modal onClose={onClose}>
      <div className="flex flex-col gap-5">
        <ModalTitle>{t('profile.import.title')}</ModalTitle>
        <ChooseStep
          sources={sources}
          sourceId={sourceId}
          onSelect={(id) => {
            setSourceId(id);
            setProfile('');
            setFiles([]);
          }}
          profile={profile}
          onProfile={setProfile}
          files={files}
          onFiles={setFiles}
          selected={selected}
          canStart={canStart}
          starting={startImport.isPending}
          error={startError}
          onImport={launch}
          onClose={onClose}
        />
      </div>
    </Modal>
  );
}

function ChooseStep({
  sources,
  sourceId,
  onSelect,
  profile,
  onProfile,
  files,
  onFiles,
  selected,
  canStart,
  starting,
  error,
  onImport,
  onClose,
}: {
  sources: ReturnType<typeof useImportSources>;
  sourceId: string | null;
  onSelect: (id: string) => void;
  profile: string;
  onProfile: (value: string) => void;
  files: ImportFileInput[];
  onFiles: (files: ImportFileInput[]) => void;
  selected: ImportSourceStatus | null;
  canStart: boolean;
  starting: boolean;
  error: string | null;
  onImport: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  const listed = sources.data
    ? [...sources.data.sources].sort((a, b) => Number(b.available) - Number(a.available))
    : null;

  return (
    <>
      <p className="text-sm leading-relaxed text-muted">{t('profile.import.intro')}</p>

      {sources.isPending ? (
        <SkeletonRegion label={t('profile.import.sources.loading')} className="flex flex-col gap-3">
          <Bone className="h-5 w-40" />
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {Array.from({ length: 4 }, (_, index) => (
              <Bone key={index} className="h-[72px] rounded-card-sm" />
            ))}
          </div>
        </SkeletonRegion>
      ) : sources.isError ? (
        <div className="flex flex-col items-start gap-3">
          <p role="alert" className="text-[15px] text-red-400">
            {t('profile.import.sources.error')}
          </p>
          <Button variant="secondary" onClick={() => void sources.refetch()}>
            {t('profile.import.retry')}
          </Button>
        </div>
      ) : listed === null || listed.length === 0 ? (
        <p className="text-[15px] text-muted">{t('profile.import.sources.empty')}</p>
      ) : (
        <>
          <h3 className="font-heading text-[20px] uppercase">{t('profile.import.choose.pick')}</h3>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {listed.map((source) => (
              <SourceCard
                key={source.id}
                source={source}
                selected={source.id === sourceId}
                onSelect={() => onSelect(source.id)}
              />
            ))}
          </div>

          {selected?.id === 'steam' ? (
            <SteamImportField profile={profile} onProfile={onProfile} />
          ) : selected?.id === 'jellyfin' ? (
            <JellyfinPicker files={files} onFiles={onFiles} />
          ) : selected?.access === 'file' ? (
            <FilePicker sourceId={selected.id} files={files} onFiles={onFiles} />
          ) : (
            <>
              <Input
                label={t('profile.import.choose.field')}
                name="importProfile"
                value={profile}
                disabled={!selected}
                autoComplete="off"
                placeholder={
                  selected ? t(placeholderKey(selected.id)) : t('profile.import.choose.fieldIdle')
                }
                className="disabled:cursor-not-allowed disabled:opacity-50"
                onChange={(event) => onProfile(event.target.value)}
              />
              <p className="-mt-2 text-xs leading-relaxed text-faint">
                {t(
                  selected?.id === 'mal-browser'
                    ? 'profile.import.choose.malHint'
                    : 'profile.import.choose.fieldHint',
                )}
              </p>
            </>
          )}
        </>
      )}

      {error && <StartError message={error} />}

      <div className="flex justify-end gap-3">
        <Button variant="ghost" onClick={onClose}>
          {t('common.close')}
        </Button>
        {listed !== null && listed.length > 0 && (
          <Button disabled={!canStart || starting} onClick={onImport}>
            {starting ? t('profile.import.choose.starting') : t('profile.import.choose.import')}
          </Button>
        )}
      </div>
    </>
  );
}

/** Where each file source's export comes from, and what the picker offers. */
const FILE_SOURCES = {
  tvtime: {
    steps: [
      'profile.import.choose.file.steps.tvtime.one',
      'profile.import.choose.file.steps.tvtime.two',
      'profile.import.choose.file.steps.tvtime.three',
    ],
    fileName: 'profile.import.choose.file.fileName.tvtime',
    href: undefined,
    accept: '.json,.html,.htm,application/json,text/html',
  },
  netflix: {
    steps: [
      'profile.import.choose.file.steps.netflix.one',
      'profile.import.choose.file.steps.netflix.two',
      'profile.import.choose.file.steps.netflix.three',
    ],
    fileName: 'profile.import.choose.file.fileName.netflix',
    href: 'https://www.netflix.com/settings/viewed',
    accept: '.csv,text/csv',
  },
} as const;

function fileSource(id: string) {
  return id in FILE_SOURCES ? FILE_SOURCES[id as keyof typeof FILE_SOURCES] : null;
}

/** An export read as text in the browser; the API reduces it to what the import needs. */
export function FilePicker({
  sourceId,
  files,
  onFiles,
}: {
  sourceId: string;
  files: ImportFileInput[];
  onFiles: (files: ImportFileInput[]) => void;
}) {
  const definition = fileSource(sourceId);
  const { t } = useTranslation();
  const [readError, setReadError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const read = async (chosen: File[]) => {
    setReadError(null);
    const read: ImportFileInput[] = [];
    for (const file of chosen) {
      try {
        read.push({ name: file.name, content: await file.text() });
      } catch {
        setReadError(t('profile.import.choose.file.readError', { name: file.name }));
        onFiles([]);
        return;
      }
    }
    onFiles(read);
  };

  return (
    <div className="flex flex-col gap-3">
      {definition && (
        <div className="flex flex-col gap-2.5">
          <span className="font-label text-[10px] font-bold tracking-[0.1em] text-dim">
            {t('profile.import.choose.file.how')}
          </span>
          <ol className="m-0 flex list-none flex-col gap-2 p-0">
            {definition.steps.map((key, index) => (
              <li key={key} className="flex items-baseline gap-3 text-sm leading-normal text-muted">
                <span
                  aria-hidden
                  className="inline-flex size-[22px] shrink-0 items-center justify-center rounded-full bg-white/8 font-label text-[11px] font-bold text-fg"
                >
                  {index + 1}
                </span>
                <span>
                  <Trans
                    i18nKey={key}
                    components={{
                      // Not `link`: Trans parses its tags as HTML, where <link> is void and drops its text.
                      site: (
                        <a
                          href={definition.href}
                          target="_blank"
                          rel="noreferrer"
                          className="font-semibold text-fg underline underline-offset-3 hover:text-pink"
                        />
                      ),
                      b: <strong className="font-semibold text-fg" />,
                    }}
                  />
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {files.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {files.map((file) => (
            <li
              key={file.name}
              className="flex items-center gap-3 rounded-xl bg-white/6 px-3.5 py-2.5 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12)]"
            >
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">{file.name}</span>
              <span className="font-label text-[11px] font-semibold text-dim">
                {formatBytes(file.content.length)}
              </span>
              <button
                type="button"
                aria-label={t('profile.import.choose.file.remove', { name: file.name })}
                onClick={() => onFiles(files.filter((other) => other !== file))}
                className="flex px-1 text-dim hover:text-fg"
              >
                <X aria-hidden className="size-4" strokeWidth={2.4} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            void read([...event.dataTransfer.files]);
          }}
          className={clsx(
            'flex flex-col items-center gap-3 rounded-[14px] border-[1.5px] border-dashed px-5 py-6 text-center transition',
            dragging ? 'border-pink bg-pink/8' : 'border-white/20 bg-white/3',
          )}
        >
          <span className="text-[15px] font-semibold">
            {t('profile.import.choose.file.drop', {
              file: definition ? t(definition.fileName) : '',
            })}
          </span>
          <label className="inline-flex h-10 cursor-pointer items-center rounded-full bg-white/6 px-5 font-label text-xs font-bold tracking-[0.08em] text-fg shadow-[inset_0_0_0_1px_rgb(255_255_255/0.22)] transition focus-within:shadow-[inset_0_0_0_1px_var(--color-pink)] hover:shadow-[inset_0_0_0_1px_var(--color-pink)]">
            {t('profile.import.choose.file.choose')}
            <input
              type="file"
              name="importFiles"
              multiple
              accept={definition?.accept}
              className="sr-only"
              onChange={(event) => void read([...(event.target.files ?? [])])}
            />
          </label>
          <span className="text-xs text-dim">{t('profile.import.choose.file.dropOr')}</span>
        </div>
      )}
      {readError && (
        <p role="alert" className="text-sm text-red-400">
          {readError}
        </p>
      )}
    </div>
  );
}

function formatBytes(chars: number): string {
  return chars < 1024 * 1024
    ? `${Math.max(1, Math.round(chars / 1024))} KB`
    : `${(chars / (1024 * 1024)).toFixed(1)} MB`;
}

function SourceCard({
  source,
  selected,
  onSelect,
}: {
  source: ImportSourceStatus;
  selected: boolean;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const unavailable = !source.available;
  const brand = sourceBrand(source.id);

  return (
    <button
      type="button"
      disabled={unavailable}
      aria-pressed={unavailable ? undefined : selected}
      onClick={onSelect}
      className={clsx(
        'flex flex-col gap-2 rounded-card-sm border px-4 py-3 text-left transition',
        unavailable
          ? 'cursor-not-allowed border-white/8 bg-white/3 opacity-55'
          : 'cursor-pointer border-glass-border bg-glass hover:border-pink',
        selected && 'border-pink bg-white/8',
      )}
    >
      <span className="flex items-center gap-2.5">
        {brand && <BrandTile brand={brand} className="size-7 rounded-lg" />}
        <span className="text-[15px] font-bold text-fg">{source.label}</span>
      </span>
      {/* The reason is operator setup, not something the viewer can act on. */}
      {unavailable ? (
        <span className="text-xs leading-relaxed text-dim">
          {t('profile.import.sources.unavailable')}
        </span>
      ) : (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-label text-[10px] font-bold tracking-[0.08em] text-muted uppercase">
          {source.kinds.map((kind) => (
            <span key={kind} className="inline-flex items-center gap-1.5">
              <KindIcon kind={kind} className="size-3 shrink-0" />
              {labels.kindSingular(kind)}
            </span>
          ))}
        </span>
      )}
    </button>
  );
}

function StartError({ message }: { message: string }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1" role="alert">
      <p className="text-sm text-red-400">{t('profile.import.errors.start')}</p>
      <p className="text-xs text-dim">{message}</p>
    </div>
  );
}
