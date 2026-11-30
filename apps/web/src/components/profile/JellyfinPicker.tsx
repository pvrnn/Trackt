import clsx from 'clsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import {
  createJellyfinClient,
  JellyfinBackupError,
  JellyfinConnectError,
  openJellyfinBackup,
  type ImportFileInput,
  type JellyfinBackup,
  type JellyfinServer,
  type JellyfinSession,
} from '@trackt/client';
import { JELLYFIN_EXPORT_FILE, JellyfinExportSchema, type JellyfinExport } from '@trackt/shared';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { PrismProgress } from '../ui/PrismProgress';

/**
 * Jellyfin usually runs on a home network the API cannot reach, so this browser
 * reads the history — from the server itself, or from a backup zip — and the
 * import receives only the reduced `jellyfin.json`, through the same upload path
 * as any other file source.
 */

type Mode = 'connect' | 'backup';

const ERROR_KEY = {
  'invalid-url': 'profile.import.jellyfin.errors.invalidUrl',
  blocked: 'profile.import.jellyfin.errors.blocked',
  unreachable: 'profile.import.jellyfin.errors.unreachable',
  'not-jellyfin': 'profile.import.jellyfin.errors.notJellyfin',
  'quick-connect-off': 'profile.import.jellyfin.errors.auth',
  auth: 'profile.import.jellyfin.errors.auth',
  http: 'profile.import.jellyfin.errors.http',
  'not-a-zip': 'profile.import.jellyfin.errors.notAZip',
  'not-a-backup': 'profile.import.jellyfin.errors.notABackup',
  'too-old': 'profile.import.jellyfin.errors.tooOld',
  unreadable: 'profile.import.jellyfin.errors.unreadable',
  expired: 'profile.import.jellyfin.errors.expired',
  empty: 'profile.import.jellyfin.errors.empty',
} as const;
type ErrorReason = keyof typeof ERROR_KEY;

interface PickerError {
  reason: ErrorReason;
  detail: string | null;
}

function toPickerError(error: unknown): PickerError {
  if (error instanceof JellyfinConnectError || error instanceof JellyfinBackupError) {
    return { reason: error.reason, detail: error.message };
  }
  return { reason: 'unreadable', detail: error instanceof Error ? error.message : String(error) };
}

/** Quick Connect codes last a few minutes on the server; stop asking well after. */
const QUICK_CONNECT_POLL_MS = 2_000;
const QUICK_CONNECT_GIVE_UP_MS = 10 * 60_000;

export function JellyfinPicker({
  files,
  onFiles,
}: {
  files: ImportFileInput[];
  onFiles: (files: ImportFileInput[]) => void;
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>('connect');

  const read = useMemo(() => {
    const content = files[0]?.content;
    if (!content) return null;
    try {
      return JellyfinExportSchema.parse(JSON.parse(content));
    } catch {
      return null;
    }
  }, [files]);

  if (read) {
    return (
      <div className="flex items-center gap-3 rounded-xl bg-white/6 px-3.5 py-3 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12)]">
        <span className="min-w-0 flex-1 text-sm">
          <Trans
            i18nKey="profile.import.jellyfin.done"
            values={{
              movies: read.movies.length,
              episodes: read.episodes.length,
              user: read.user,
            }}
            components={{ b: <strong className="font-semibold text-fg" /> }}
          />
        </span>
        <button
          type="button"
          onClick={() => onFiles([])}
          className="font-label text-[11px] font-bold tracking-[0.08em] text-dim hover:text-fg"
        >
          {t('profile.import.jellyfin.change')}
        </button>
      </div>
    );
  }

  const done = (history: JellyfinExport): PickerError | null => {
    if (history.movies.length === 0 && history.episodes.length === 0) {
      return { reason: 'empty', detail: null };
    }
    onFiles([{ name: JELLYFIN_EXPORT_FILE, content: JSON.stringify(history) }]);
    return null;
  };

  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" className="grid grid-cols-2 gap-1 rounded-full bg-white/6 p-1">
        {(['connect', 'backup'] as const).map((option) => (
          <button
            key={option}
            type="button"
            role="tab"
            aria-selected={mode === option}
            onClick={() => setMode(option)}
            className={clsx(
              'h-9 rounded-full font-label text-[11px] font-bold tracking-[0.08em] transition',
              mode === option ? 'bg-white/12 text-fg' : 'text-dim hover:text-fg',
            )}
          >
            {t(
              option === 'connect'
                ? 'profile.import.jellyfin.tabs.connect'
                : 'profile.import.jellyfin.tabs.backup',
            )}
          </button>
        ))}
      </div>

      {mode === 'connect' ? (
        <ConnectPanel onDone={done} onUseBackup={() => setMode('backup')} />
      ) : (
        <BackupPanel onDone={done} />
      )}

      <p className="text-xs leading-relaxed text-faint">{t('profile.import.jellyfin.privacy')}</p>
    </div>
  );
}

function ErrorLine({ error, server }: { error: PickerError; server?: string | null }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="flex flex-col gap-1">
      <p className="text-sm text-red-400">
        {t(ERROR_KEY[error.reason], { server: server ?? t('profile.import.jellyfin.yourServer') })}
      </p>
      {error.detail && <p className="text-xs text-dim">{error.detail}</p>}
    </div>
  );
}

type ConnectPhase =
  | { name: 'address' }
  | { name: 'connecting' }
  | { name: 'code'; server: JellyfinServer; code: string; secret: string; since: number }
  | { name: 'password'; server: JellyfinServer }
  | { name: 'reading'; server: JellyfinServer; percent: number | null };

function ConnectPanel({
  onDone,
  onUseBackup,
}: {
  onDone: (history: JellyfinExport) => PickerError | null;
  onUseBackup: () => void;
}) {
  const { t } = useTranslation();
  const client = useMemo(() => createJellyfinClient(), []);
  const [deviceId] = useState(() => crypto.randomUUID());
  const [address, setAddress] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [phase, setPhase] = useState<ConnectPhase>({ name: 'address' });
  const [error, setError] = useState<PickerError | null>(null);
  const [lastServer, setLastServer] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const fail = (cause: unknown) => {
    if (!alive.current) return;
    setError(toPickerError(cause));
    setPhase({ name: 'address' });
  };

  const readWith = async (session: JellyfinSession) => {
    setPhase({ name: 'reading', server: session.server, percent: null });
    try {
      const history = await client.readHistory(session, (fraction) => {
        if (alive.current) {
          setPhase({
            name: 'reading',
            server: session.server,
            percent: Math.round(fraction * 100),
          });
        }
      });
      if (!alive.current) return;
      const refused = onDone(history);
      if (refused) {
        setError(refused);
        setPhase({ name: 'address' });
      }
    } catch (cause) {
      fail(cause);
    } finally {
      void client.signOut(session);
    }
  };

  const connect = async () => {
    setError(null);
    setPhase({ name: 'connecting' });
    let server: JellyfinServer;
    try {
      server = await client.probe(address, deviceId);
    } catch (cause) {
      setLastServer(address.trim() || null);
      fail(cause);
      return;
    }
    setLastServer(server.name ?? server.url);
    try {
      const { code, secret } = await client.startQuickConnect(server, deviceId);
      if (alive.current) setPhase({ name: 'code', server, code, secret, since: Date.now() });
    } catch (cause) {
      if (cause instanceof JellyfinConnectError && cause.reason === 'quick-connect-off') {
        if (alive.current) setPhase({ name: 'password', server });
        return;
      }
      fail(cause);
    }
  };

  const signIn = async (server: JellyfinServer) => {
    setError(null);
    setPhase({ name: 'connecting' });
    try {
      const session = await client.signIn(server, deviceId, username.trim(), password);
      setPassword('');
      await readWith(session);
    } catch (cause) {
      if (!alive.current) return;
      setError(toPickerError(cause));
      setPhase({ name: 'password', server });
    }
  };

  // Ask the server every few seconds whether the viewer entered the code.
  const waiting = phase.name === 'code' ? phase : null;
  useEffect(() => {
    if (!waiting) return;
    let stopped = false;
    const timer = setInterval(() => {
      void (async () => {
        if (stopped) return;
        if (Date.now() - waiting.since > QUICK_CONNECT_GIVE_UP_MS) {
          stopped = true;
          setError({ reason: 'expired', detail: null });
          setPhase({ name: 'address' });
          return;
        }
        try {
          const approved = await client.quickConnectApproved(
            waiting.server,
            deviceId,
            waiting.secret,
          );
          if (!approved || stopped) return;
          stopped = true;
          const session = await client.finishQuickConnect(waiting.server, deviceId, waiting.secret);
          await readWith(session);
        } catch (cause) {
          stopped = true;
          fail(cause);
        }
      })();
    }, QUICK_CONNECT_POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [waiting?.secret]);

  if (phase.name === 'code') {
    return (
      <div className="flex flex-col items-center gap-3 text-center">
        <span className="font-label text-[10px] font-bold tracking-[0.1em] text-dim">
          {t('profile.import.jellyfin.connect.codeTitle')}
        </span>
        <span
          className="font-display text-[44px] leading-none tracking-[0.12em]"
          aria-live="polite"
        >
          {phase.code}
        </span>
        <p className="max-w-sm text-sm leading-relaxed text-muted">
          <Trans
            i18nKey="profile.import.jellyfin.connect.codeSteps"
            values={{ server: phase.server.name ?? phase.server.url }}
            components={{ b: <strong className="font-semibold text-fg" /> }}
          />
        </p>
        <PrismProgress percent={null} label={t('profile.import.jellyfin.connect.codeTitle')} />
        <Button variant="ghost" onClick={() => setPhase({ name: 'address' })}>
          {t('profile.import.jellyfin.connect.cancel')}
        </Button>
      </div>
    );
  }

  if (phase.name === 'reading') {
    return (
      <div className="flex flex-col gap-3" aria-busy>
        <p className="text-[15px] text-muted">
          {t('profile.import.jellyfin.connect.reading', {
            server: phase.server.name ?? phase.server.url,
          })}
        </p>
        <PrismProgress percent={phase.percent} label={t('profile.import.steps.preview')} />
      </div>
    );
  }

  if (phase.name === 'password') {
    const server = phase.server;
    return (
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void signIn(server);
        }}
      >
        <p className="text-sm leading-relaxed text-muted">
          {t('profile.import.jellyfin.connect.passwordIntro', {
            server: server.name ?? server.url,
          })}
        </p>
        <Input
          label={t('profile.import.jellyfin.connect.username')}
          name="jellyfinUsername"
          autoComplete="off"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
        />
        <Input
          label={t('profile.import.jellyfin.connect.password')}
          name="jellyfinPassword"
          type="password"
          autoComplete="off"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        {error && <ErrorLine error={error} server={server.name ?? server.url} />}
        <div className="flex justify-end gap-3">
          <Button variant="ghost" type="button" onClick={() => setPhase({ name: 'address' })}>
            {t('profile.import.jellyfin.connect.cancel')}
          </Button>
          <Button variant="secondary" type="submit" disabled={!username.trim()}>
            {t('profile.import.jellyfin.connect.signIn')}
          </Button>
        </div>
      </form>
    );
  }

  const connecting = phase.name === 'connecting';
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void connect();
      }}
    >
      <p className="text-sm leading-relaxed text-muted">
        {t('profile.import.jellyfin.connect.intro')}
      </p>
      <Input
        label={t('profile.import.jellyfin.connect.field')}
        name="jellyfinAddress"
        inputMode="url"
        autoComplete="off"
        placeholder="http://192.168.1.10:8096"
        value={address}
        onChange={(event) => setAddress(event.target.value)}
      />
      <p className="-mt-1.5 text-xs leading-relaxed text-faint">
        {t('profile.import.jellyfin.connect.hint')}
      </p>
      {error && <ErrorLine error={error} server={lastServer} />}
      <div className="flex flex-wrap justify-end gap-3">
        {error?.reason === 'blocked' && (
          <Button variant="ghost" type="button" onClick={onUseBackup}>
            {t('profile.import.jellyfin.errors.useBackup')}
          </Button>
        )}
        <Button variant="secondary" type="submit" disabled={!address.trim() || connecting}>
          {connecting
            ? t('profile.import.jellyfin.connect.connecting')
            : t('profile.import.jellyfin.connect.go')}
        </Button>
      </div>
    </form>
  );
}

const BACKUP_STEPS = [
  'profile.import.jellyfin.backup.steps.one',
  'profile.import.jellyfin.backup.steps.two',
  'profile.import.jellyfin.backup.steps.three',
] as const;

function BackupPanel({ onDone }: { onDone: (history: JellyfinExport) => PickerError | null }) {
  const { t } = useTranslation();
  const [backup, setBackup] = useState<JellyfinBackup | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [busy, setBusy] = useState<'opening' | 'reading' | null>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const [error, setError] = useState<PickerError | null>(null);
  const [dragging, setDragging] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const open = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setBackup(null);
    setFileName(file.name);
    setBusy('opening');
    try {
      const opened = await openJellyfinBackup(file);
      if (!alive.current) return;
      setBackup(opened);
      setUserId(opened.users.length === 1 ? opened.users[0]!.id : null);
    } catch (cause) {
      if (alive.current) setError(toPickerError(cause));
    } finally {
      if (alive.current) setBusy(null);
    }
  };

  const user = backup?.users.find((candidate) => candidate.id === userId) ?? null;
  const read = async () => {
    if (!backup || !user) return;
    setError(null);
    setBusy('reading');
    setPercent(0);
    try {
      const history = await backup.read(user, (fraction) => {
        if (alive.current) setPercent(Math.round(fraction * 100));
      });
      if (!alive.current) return;
      const refused = onDone(history);
      if (refused) setError(refused);
    } catch (cause) {
      if (alive.current) setError(toPickerError(cause));
    } finally {
      if (alive.current) setBusy(null);
    }
  };

  if (busy) {
    return (
      <div className="flex flex-col gap-3" aria-busy>
        <p className="text-[15px] text-muted">
          {busy === 'opening'
            ? t('profile.import.jellyfin.backup.opening', { name: fileName })
            : t('profile.import.jellyfin.backup.reading', { name: user?.name })}
        </p>
        <PrismProgress
          percent={busy === 'reading' ? percent : null}
          label={t('profile.import.steps.preview')}
        />
      </div>
    );
  }

  if (backup) {
    return (
      <div className="flex flex-col gap-3">
        <span className="font-label text-[10px] font-bold tracking-[0.1em] text-dim">
          {t('profile.import.jellyfin.backup.who')}
        </span>
        <div role="radiogroup" className="flex flex-wrap gap-2">
          {backup.users.map((candidate) => (
            <button
              key={candidate.id}
              type="button"
              role="radio"
              aria-checked={candidate.id === userId}
              onClick={() => setUserId(candidate.id)}
              className={clsx(
                'h-9 rounded-full border px-4 text-sm font-semibold transition',
                candidate.id === userId
                  ? 'border-pink bg-white/8 text-fg'
                  : 'border-white/15 text-muted hover:border-pink',
              )}
            >
              {candidate.name}
            </button>
          ))}
        </div>
        {error && <ErrorLine error={error} />}
        <div className="flex justify-end gap-3">
          <Button variant="ghost" onClick={() => setBackup(null)}>
            {t('profile.import.jellyfin.change')}
          </Button>
          <Button variant="secondary" disabled={!user} onClick={() => void read()}>
            {t('profile.import.jellyfin.backup.read')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <span className="font-label text-[10px] font-bold tracking-[0.1em] text-dim">
        {t('profile.import.choose.file.how')}
      </span>
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {BACKUP_STEPS.map((key, index) => (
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
                components={{ b: <strong className="font-semibold text-fg" /> }}
              />
            </span>
          </li>
        ))}
      </ol>
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          void open(event.dataTransfer.files[0]);
        }}
        className={clsx(
          'flex flex-col items-center gap-3 rounded-[14px] border-[1.5px] border-dashed px-5 py-6 text-center transition',
          dragging ? 'border-pink bg-pink/8' : 'border-white/20 bg-white/3',
        )}
      >
        <span className="text-[15px] font-semibold">
          {t('profile.import.jellyfin.backup.drop')}
        </span>
        <label className="inline-flex h-10 cursor-pointer items-center rounded-full bg-white/6 px-5 font-label text-xs font-bold tracking-[0.08em] text-fg shadow-[inset_0_0_0_1px_rgb(255_255_255/0.22)] transition focus-within:shadow-[inset_0_0_0_1px_var(--color-pink)] hover:shadow-[inset_0_0_0_1px_var(--color-pink)]">
          {t('profile.import.choose.file.choose')}
          <input
            type="file"
            name="jellyfinBackup"
            accept=".zip,application/zip"
            className="sr-only"
            onChange={(event) => void open(event.target.files?.[0])}
          />
        </label>
        <span className="text-xs text-dim">{t('profile.import.choose.file.dropOr')}</span>
      </div>
      {error && <ErrorLine error={error} />}
    </div>
  );
}
