import { photoFormat } from '@trackt/client';
import { PROFILE_IMAGE_LENGTH } from '@trackt/shared';
export async function photoSource(file: File) {
  if (
    !['image/jpeg', 'image/webp', 'image/png'].includes(file.type) ||
    file.size > 12 * 1024 * 1024
  )
    throw new Error();
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error();
    for (let side = 1600; side >= 320; side *= 0.75) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const src = canvas.toDataURL('image/jpeg', 0.84);
      if (src.startsWith('data:image/jpeg;') && src.length <= PROFILE_IMAGE_LENGTH)
        return { src, format: photoFormat(bitmap.width, bitmap.height) };
    }
    throw new Error();
  } finally {
    bitmap.close();
  }
}
