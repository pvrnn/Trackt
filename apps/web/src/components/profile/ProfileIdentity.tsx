import { Camera, Plus, Eye, EyeOff, Trash2, ChevronDown } from 'lucide-react';
import type { ProfileGrid } from '@trackt/client';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { authClient } from '../../lib/auth-client';
import { SocialLogo } from './SocialCard';
import * as Popover from '@radix-ui/react-popover';
import { Avatar, PixelPortrait } from '../ui/Avatar';
import * as Menu from '@radix-ui/react-dropdown-menu';

import {
  MEDIA_KINDS,
  type MediaKind,
  AVATAR_MAX_BYTES,
  AVATAR_MIME_TYPES,
  normalizeSocialLink,
  MANUAL_SOCIAL_KEYS,
  SOCIAL_PLATFORMS,
  type DiscordLink,
  type ProfileSummary,
  type SocialLinks,
  type SocialPlatform,
} from '@trackt/shared';
import {
  portraits,
  useDiscordEnabled,
  useSteamLink,
  useUnlinkSteam,
  connectSteam,
  useDiscordLink,
  useUnlinkDiscord,
  useUpdateProfile,
  uploadAvatar,
  removeAvatar,
} from '@trackt/client';

function portraitFile(portrait: (typeof portraits)[number]) {
  const canvas = document.createElement('canvas');
  canvas.width = portrait.width * 16;
  canvas.height = portrait.height * 16;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(16, 16);
  for (const { fill, d } of portrait.layers) {
    ctx.fillStyle = fill;
    ctx.fill(new Path2D(d));
  }
  const bytes = Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]!), (c) =>
    c.charCodeAt(0),
  );
  return new File([bytes], portrait.name + '.png', { type: 'image/png' });
}

function useDiscordActions(link: DiscordLink | null) {
  const unlink = useUnlinkDiscord();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const login = link?.profile;
  async function connect() {
    setBusy(true);
    try {
      const path = window.location.pathname;
      const result = await authClient.linkSocial({
        provider: 'discord',
        callbackURL: path,
        errorCallbackURL: path + '?discordError=1',
      });
      setFailed(Boolean(result.error));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  async function disconnect() {
    if (!login) return unlink.mutate();
    setBusy(true);
    try {
      const { error } = await authClient.unlinkAccount({ providerId: 'discord' });
      if (error) setFailed(true);
      else window.location.reload();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return {
    connect,
    disconnect,
    busy: busy || unlink.isPending,
    failed:
      failed ||
      unlink.isError ||
      (typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).has('discordError')),
  };
}

/**
 * What happens to the avatar when the form is saved. Nothing touches the
 * server until SAVE: a picked file is only previewed locally, so CANCEL
 * genuinely cancels (the old flow uploaded on pick and made CANCEL a lie).
 */
type AvatarChange =
  { kind: 'keep' } | { kind: 'replace'; file: File; previewUrl: string } | { kind: 'remove' };

/** Distinguishes the photo-upload half of a save from a failed field save. */
class PhotoUploadError extends Error {}

export function useProfileIdentity(user: ProfileSummary['user']) {
  const { t } = useTranslation();
  const discord = useDiscordLink();
  const steam = useSteamLink();
  const steamAccount = steam.data?.linked ?? undefined;
  const disconnectSteam = useUnlinkSteam();
  const [steamVisible, setSteamVisible] = useState<boolean>();
  const [steamError, setSteamError] = useState(false);
  const [steamBusy, setSteamBusy] = useState(false);
  const enabled = useDiscordEnabled();
  const linked = discord.data?.linked;

  const actions = useDiscordActions(linked ?? null);
  const [discordVisible, setDiscordVisible] = useState<boolean>();
  const [hidden, setHidden] = useState(() => new Set(Object.keys(user.hiddenSocialLinks ?? {})));
  const update = useUpdateProfile();
  const [preferredKinds, setPreferredKinds] = useState<MediaKind[]>();
  const [name, setName] = useState(user.name);
  const [bio, setBio] = useState(user.bio ?? '');
  const [avatar, setAvatar] = useState<AvatarChange>({ kind: 'keep' });
  const [links, setLinks] = useState<Record<Exclude<SocialPlatform, 'discord'>, string>>(
    () =>
      Object.fromEntries(
        MANUAL_SOCIAL_KEYS.map((key) => {
          const value = user.socialLinks[key] ?? user.hiddenSocialLinks?.[key] ?? '';
          const base = SOCIAL_PLATFORMS[key].base;
          const handle = base && value.startsWith(base) ? value.slice(base.length) : '';
          return [key, handle && normalizeSocialLink(key, handle) === value ? handle : value];
        }),
      ) as Record<Exclude<SocialPlatform, 'discord'>, string>,
  );
  const [shownPlatforms, setShownPlatforms] = useState<SocialPlatform[]>(() =>
    MANUAL_SOCIAL_KEYS.filter((key) => !!links[key]),
  );
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const image =
    avatar.kind === 'replace' ? avatar.previewUrl : avatar.kind === 'remove' ? null : user.image;

  const discardPreview = (current: AvatarChange) => {
    if (current.kind === 'replace') URL.revokeObjectURL(current.previewUrl);
  };

  // Release the last preview's object URL when the dialog unmounts. Tracked in
  // an effect rather than assigned during render: a render-phase ref write is
  // the one React's concurrent rules single out, and a discarded render would
  // leave the ref pointing at a URL nothing revokes.
  const avatarRef = useRef(avatar);
  useEffect(() => {
    avatarRef.current = avatar;
  }, [avatar]);
  useEffect(() => () => discardPreview(avatarRef.current), []);

  const [busy, setBusy] = useState(false);

  const pickAvatar = (file: File | undefined) => {
    if (fileRef.current) fileRef.current.value = '';
    if (!file) return;
    if (file.size > AVATAR_MAX_BYTES) {
      setError(t('profile.edit.errors.photoTooBig'));
      return;
    }
    setError(null);
    setAvatar((current) => {
      discardPreview(current);
      return { kind: 'replace', file, previewUrl: URL.createObjectURL(file) };
    });
  };

  const removePhoto = () => {
    setError(null);
    setAvatar((current) => {
      discardPreview(current);
      // Removing a just-picked file falls back to the saved photo; removing
      // the saved photo marks it for deletion on save.
      return current.kind === 'replace' && user.image ? { kind: 'keep' } : { kind: 'remove' };
    });
  };

  const save = async (layout: ProfileGrid) => {
    if (!name.trim()) {
      setError(t('profile.edit.errors.nameRequired'));
      throw new Error('Invalid profile');
    }
    const socialLinks: SocialLinks = {};
    const hiddenSocialLinks: SocialLinks = {};
    for (const key of MANUAL_SOCIAL_KEYS) {
      if (!links[key].trim() || (key === 'steam' && steamAccount)) continue;
      const url = normalizeSocialLink(key, links[key]);
      if (!url) {
        setError(t('profile.edit.errors.socialUrl', { platform: SOCIAL_PLATFORMS[key].label }));
        throw new Error('Invalid profile');
      }
      if (hidden.has(key)) hiddenSocialLinks[key] = url;
      else socialLinks[key] = url;
    }
    setError(null);
    setBusy(true);
    try {
      await update.mutateAsync({
        preferredKinds,
        layout,
        name: name.trim(),
        bio: bio.trim() || null,
        socialLinks,
        hiddenSocialLinks,
        discordVisible,
        steamVisible,
      });
      if (avatar.kind === 'replace') {
        try {
          await uploadAvatar(avatar.file);
        } catch {
          throw new PhotoUploadError();
        }
      } else if (avatar.kind === 'remove' && user.image) await removeAvatar();
    } catch (saveError) {
      setError(
        t(
          saveError instanceof PhotoUploadError
            ? 'profile.edit.errors.photoFailed'
            : 'profile.edit.errors.saveFailed',
        ),
      );
      throw saveError;
    } finally {
      setBusy(false);
    }
  };
  const preview = () => {
    const socialLinks: SocialLinks = {};
    for (const key of MANUAL_SOCIAL_KEYS) {
      if (!links[key].trim() || hidden.has(key) || (key === 'steam' && steamAccount)) continue;
      const url = normalizeSocialLink(key, links[key]);
      if (url) socialLinks[key] = url;
    }
    return {
      ...user,
      name: name.trim() || user.name,
      bio: bio.trim() || null,
      image,
      socialLinks,
      steam: (steamVisible ?? steamAccount?.visible) ? steamAccount : undefined,
      discord: (discordVisible ?? linked?.visible) ? linked?.profile : undefined,
    };
  };
  const draftUser = preview();

  const header = (
    <fieldset
      disabled={busy}
      className="mx-auto flex w-full max-w-[1110px] flex-wrap items-center gap-4 rounded-3xl border border-white/10 bg-[radial-gradient(ellipse_at_top_left,#a74f8240,transparent_60%),linear-gradient(115deg,#211c28,#19181f)] p-4 sm:gap-6 sm:px-6 sm:py-5"
    >
      <div className="flex shrink-0 flex-col items-center gap-2">
        <input
          hidden
          ref={fileRef}
          type="file"
          accept={AVATAR_MIME_TYPES.join(',')}
          onChange={(event) => pickAvatar(event.target.files?.[0])}
        />
        <button
          type="button"
          className="group relative grid size-18 cursor-pointer place-items-center overflow-hidden rounded-full ring-2 ring-white/20 transition-shadow hover:ring-pink focus-visible:ring-pink sm:size-22"
          title={t('profile.edit.photoHint')}
          aria-label={t(image ? 'profile.edit.changePhoto' : 'profile.edit.uploadPhoto')}
          onClick={() => fileRef.current?.click()}
        >
          <Avatar name={user.username} src={image} size={120} className="size-full!" />
          <span className="absolute inset-x-0 bottom-0 grid h-6 place-items-center bg-ink/70 text-white transition-colors group-hover:bg-pink group-hover:text-ink">
            <Camera size={16} />
          </span>
        </button>
        <Popover.Root>
          <Popover.Trigger className="cursor-pointer rounded-full bg-pink/10 px-3 py-1.5 text-xs font-semibold text-pink-ink hover:bg-pink/20">
            {t('profile.edit.characters')}
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content
              aria-label={t('profile.edit.characters')}
              sideOffset={8}
              collisionPadding={10}
              className="pop z-[100] grid w-[min(320px,92vw)] grid-cols-5 gap-2 rounded-2xl border border-glass-border-strong bg-[#302c38] p-3 shadow-xl"
            >
              {portraits.map((portrait) => (
                <Popover.Close
                  key={portrait.name}
                  aria-label={portrait.name}
                  title={portrait.name}
                  className="aspect-square cursor-pointer rounded-full transition hover:scale-105 hover:ring-2 hover:ring-pink focus-visible:ring-2 focus-visible:ring-pink"
                  onClick={() => pickAvatar(portraitFile(portrait))}
                >
                  <PixelPortrait portrait={portrait} />
                </Popover.Close>
              ))}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
        {image && (
          <button
            className="cursor-pointer text-xs text-muted hover:text-pink"
            onClick={removePhoto}
          >
            {t(
              avatar.kind === 'replace' ? 'profile.edit.discardPhoto' : 'profile.edit.removePhoto',
            )}
          </button>
        )}
      </div>
      <div className="flex min-w-36 flex-1 flex-col gap-1">
        <span className="truncate font-label text-xs font-bold tracking-label text-pink-ink">
          @{user.username}
        </span>
        <input
          aria-label={t('profile.edit.displayName')}
          placeholder={t('profile.edit.displayName')}
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full border-b border-white/12 font-heading text-3xl uppercase outline-none hover:border-white/30 focus:border-pink sm:text-4xl"
        />
        <div className="flex items-end gap-2">
          <textarea
            rows={2}
            aria-label={t('profile.edit.bio')}
            maxLength={280}
            value={bio}
            placeholder={t('profile.edit.bioPlaceholder')}
            onChange={(e) => setBio(e.target.value)}
            className="min-w-0 flex-1 resize-none rounded-md py-1 text-sm text-muted outline-none placeholder:text-dim hover:bg-white/4 focus:bg-white/6 focus:text-fg"
          />
          <span className="text-[11px] text-dim">{bio.length}/280</span>
        </div>
      </div>
    </fieldset>
  );
  const platforms = Array.from(
    new Set<SocialPlatform>([
      ...(enabled || linked ? ['discord' as const] : []),
      ...(steam.data?.enabled || steamAccount ? ['steam' as const] : []),
      ...shownPlatforms,
    ]),
  );
  const available = MANUAL_SOCIAL_KEYS.filter((key) => !platforms.includes(key));
  const social = (
    <fieldset className="flex min-w-0 flex-col gap-2">
      {platforms.map((key) => {
        const isDiscord = key === 'discord';
        if (key === 'steam' && (steam.data?.enabled || steamAccount))
          return (
            <div key={key} className="rounded-card border border-white/8 bg-white/4 p-3 squircle">
              <div className="flex items-center gap-2">
                <span className="flex text-xl">
                  <SocialLogo platform="steam" />
                </span>
                <span className="flex-1 text-[13px] font-semibold">Steam</span>
                {!steamAccount && steam.data?.enabled && (
                  <button
                    type="button"
                    disabled={steamBusy}
                    className="cursor-pointer text-xs font-semibold text-pink-ink hover:underline"
                    onClick={async () => {
                      setSteamBusy(true);
                      try {
                        window.location.assign(await connectSteam());
                      } catch {
                        setSteamError(true);
                        setSteamBusy(false);
                      }
                    }}
                  >
                    {t('profile.edit.connect')}
                  </button>
                )}
                {steamAccount && (
                  <Menu.Root>
                    <Menu.Trigger
                      aria-label={t('profile.edit.manageLink', { platform: 'Steam' })}
                      className="cursor-pointer text-muted"
                    >
                      <ChevronDown size={16} />
                    </Menu.Trigger>
                    <Menu.Portal>
                      <Menu.Content className="z-50 rounded-cover border border-white/10 bg-[#25232b] p-2 text-sm squircle">
                        <Menu.Item
                          onSelect={() => disconnectSteam.mutate()}
                          className="cursor-pointer text-red-300"
                        >
                          {t('profile.edit.removeLink', { platform: 'Steam' })}
                        </Menu.Item>
                      </Menu.Content>
                    </Menu.Portal>
                  </Menu.Root>
                )}
              </div>
              {steamAccount && (
                <div className="mt-2 flex items-center gap-2">
                  <img src={steamAccount.avatarUrl} alt="" className="size-8 rounded-full" />
                  <span className="flex-1 truncate text-sm">{steamAccount.name}</span>
                  <button
                    type="button"
                    aria-label={t(
                      (steamVisible ?? steamAccount.visible)
                        ? 'profile.edit.hideLink'
                        : 'profile.edit.showLink',
                      { platform: 'Steam' },
                    )}
                    onClick={() => setSteamVisible(!(steamVisible ?? steamAccount.visible))}
                    className="cursor-pointer text-muted"
                  >
                    {(steamVisible ?? steamAccount.visible) ? (
                      <Eye size={17} />
                    ) : (
                      <EyeOff size={17} />
                    )}
                  </button>
                </div>
              )}
              {(steamError ||
                disconnectSteam.isError ||
                (typeof window !== 'undefined' &&
                  new URLSearchParams(window.location.search).get('steam') === 'error')) && (
                <p role="alert" className="text-xs text-red-300">
                  {t('profile.edit.errors.saveFailed')}
                </p>
              )}
            </div>
          );
        const login = isDiscord ? linked?.profile : undefined;
        const label = SOCIAL_PLATFORMS[key].label;
        const visible = login ? (discordVisible ?? linked?.visible ?? false) : !hidden.has(key);
        const visibilityLabel = t(visible ? 'profile.edit.hideLink' : 'profile.edit.showLink', {
          platform: label,
        });
        function changeVisibility() {
          if (login) setDiscordVisible(!visible);
          else
            setHidden((current) => {
              const next = new Set(current);
              if (visible) next.add(key);
              else next.delete(key);
              return next;
            });
        }
        function remove() {
          setLinks((current) => ({ ...current, [key]: '' }));
          setShownPlatforms((current) => current.filter((k) => k !== key));
          setHidden((current) => {
            const next = new Set(current);
            next.delete(key);
            return next;
          });
        }
        return (
          <div
            key={key}
            className="rounded-card border border-white/8 bg-white/4 px-3 py-2 transition-colors squircle focus-within:border-pink/50 focus-within:bg-white/7"
          >
            <div className="flex items-center gap-2">
              <span className="flex text-xl">
                <SocialLogo platform={key} />
              </span>
              <span className="flex-1 text-[13px] font-semibold">{label}</span>
              {isDiscord && enabled && !login && (
                <button
                  type="button"
                  className="cursor-pointer text-xs font-semibold text-pink-ink hover:underline"
                  disabled={actions.busy}
                  onClick={() => void actions.connect()}
                >
                  {t('profile.edit.connect')}
                </button>
              )}
              {(!isDiscord || (isDiscord && linked && linked.canUnlink !== false)) && (
                <Menu.Root>
                  <Menu.Trigger
                    aria-label={t('profile.edit.manageLink', { platform: label })}
                    className="grid size-6 cursor-pointer place-items-center rounded-thumb text-muted squircle hover:bg-white/10 hover:text-fg"
                  >
                    <ChevronDown size={15} />
                  </Menu.Trigger>
                  <Menu.Portal>
                    <Menu.Content
                      align="end"
                      sideOffset={4}
                      className="z-50 rounded-cover border border-white/10 bg-[#25232b] p-1 text-sm text-fg shadow-xl squircle"
                    >
                      {!isDiscord && (
                        <Menu.Item
                          onSelect={remove}
                          className="flex cursor-pointer items-center gap-2 rounded-thumb px-3 py-2 text-red-300 outline-none squircle focus:bg-white/10"
                        >
                          <Trash2 size={14} />
                          {t('profile.edit.removeLink', { platform: label })}
                        </Menu.Item>
                      )}
                      {isDiscord && linked && linked.canUnlink !== false && (
                        <Menu.Item
                          disabled={actions.busy}
                          onSelect={() => void actions.disconnect()}
                          className="cursor-pointer rounded-thumb px-3 py-2 text-red-300 outline-none squircle focus:bg-white/10"
                        >
                          {t('auth.discordUnlink')}
                        </Menu.Item>
                      )}
                    </Menu.Content>
                  </Menu.Portal>
                </Menu.Root>
              )}
            </div>
            {(!isDiscord || login) && (
              <div className="mt-1 flex items-center gap-2">
                {login ? (
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <img className="size-8 rounded-full" alt="" src={login.avatarUrl} />
                    <div className="min-w-0 text-sm">
                      {login.displayName && <p className="truncate">{login.displayName}</p>}
                      <p className="truncate text-xs text-muted">@{login.discordUsername}</p>
                    </div>
                  </div>
                ) : !isDiscord ? (
                  <input
                    aria-label={label}
                    name={key}
                    autoComplete="off"
                    spellCheck={false}
                    value={links[key]}
                    placeholder={
                      SOCIAL_PLATFORMS[key].base
                        ? t('profile.edit.handlePlaceholder')
                        : 'https://...'
                    }
                    onChange={(event) =>
                      setLinks((current) => ({ ...current, [key]: event.target.value }))
                    }
                    className={clsx(
                      'min-w-0 flex-1 rounded-thumb bg-black/20 px-2 py-1.5 text-sm outline-none squircle placeholder:text-dim focus:ring-1 focus:ring-pink/50',
                      visible ? 'text-fg' : 'text-dim',
                    )}
                  />
                ) : null}
                <button
                  type="button"
                  title={visibilityLabel}
                  aria-label={visibilityLabel}
                  onClick={changeVisibility}
                  className={clsx(
                    'grid size-8 shrink-0 cursor-pointer place-items-center rounded-thumb transition-colors squircle hover:bg-white/10 hover:text-pink-ink',
                    visible ? 'text-muted' : 'text-dim',
                  )}
                >
                  {visible ? <Eye size={17} /> : <EyeOff size={17} />}
                </button>
              </div>
            )}
            {isDiscord && actions.failed && (
              <p role="alert" className="text-xs text-red-300">
                {t(login ? 'auth.discordUnlinkError' : 'auth.discordLinkError')}
              </p>
            )}
          </div>
        );
      })}
      {available.length > 0 && (
        <Menu.Root>
          <Menu.Trigger className="flex cursor-pointer items-center justify-center gap-2 rounded-cover py-2.5 text-sm font-semibold text-pink-ink transition-colors squircle hover:bg-pink/10">
            <Plus size={16} />
            {t('profile.edit.addLink')}
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Content
              align="start"
              sideOffset={4}
              className="z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] w-[var(--radix-dropdown-menu-trigger-width)] overflow-auto rounded-cover border border-white/10 bg-[#25232b] p-1 text-sm text-fg shadow-xl squircle"
            >
              {available.map((key) => (
                <Menu.Item
                  key={key}
                  className="flex cursor-pointer items-center gap-2 rounded-thumb px-3 py-2 outline-none squircle focus:bg-white/10"
                  onSelect={() => setShownPlatforms((current) => [...current, key])}
                >
                  <span className="flex text-xl">
                    <SocialLogo platform={key} />
                  </span>
                  {SOCIAL_PLATFORMS[key].label}
                </Menu.Item>
              ))}
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>
      )}
    </fieldset>
  );
  return {
    header,
    social,
    user: draftUser,
    save,
    error,
    selectedKinds: preferredKinds ?? user.preferredKinds ?? MEDIA_KINDS,
    setPreferredKinds,
  };
}
