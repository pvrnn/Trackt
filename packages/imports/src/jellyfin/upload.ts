import { JELLYFIN_EXPORT_FILE, JellyfinExportSchema, type JellyfinExport } from '@trackt/shared';
import { ImportError } from '../errors.js';

/** One uploaded file, as text. */
export interface JellyfinFile {
  name: string;
  content: string;
}

/**
 * The wizard builds `jellyfin.json` in the browser, from a backup or from the
 * server itself; a viewer never picks the file. Anything else is refused here,
 * the raw backup above all.
 */
export function readJellyfinUpload(files: readonly JellyfinFile[]): JellyfinExport {
  const file = files.find((candidate) => candidate.name === JELLYFIN_EXPORT_FILE) ?? files[0];
  if (!file) {
    throw new ImportError('choose a Jellyfin backup or connect to your server', 'malformed');
  }
  let json: unknown;
  try {
    json = JSON.parse(file.content);
  } catch {
    json = null;
  }
  const parsed = JellyfinExportSchema.safeParse(json);
  if (!parsed.success) {
    throw new ImportError(
      `${file.name} is not a Jellyfin history read by the import wizard`,
      'malformed',
    );
  }
  return parsed.data;
}

/** What the wizard names the run: the Jellyfin user, and their server when it said. */
export function jellyfinUploadLabel(upload: JellyfinExport): string {
  return upload.server ? `${upload.user} on ${upload.server}` : upload.user;
}
