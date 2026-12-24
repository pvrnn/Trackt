import { PNG } from 'pngjs';

// --gradient-prism in apps/web/src/styles.css
const gold = [0xd9, 0xa4, 0x41];
const pink = [0xd9, 0x6b, 0xb0];
const violet = [0x8b, 0x5c, 0xf6];
const track = [0x4b, 0x46, 0x56];

export function progressImage(fraction: number) {
  const width = 960,
    height = 48;
  const image = new PNG({ width, height });
  const left = height / 2,
    right = width - left;
  const head = left + Math.round(Math.max(0, Math.min(1, fraction)) * (right - left));
  for (let x = 0; x < width; x++) {
    const pos = Math.max(0, Math.min(1, (x - left) / Math.max(1, head - left)));
    const [start, end, t] =
      pos < 0.5 ? ([gold, pink, pos * 2] as const) : ([pink, violet, pos * 2 - 1] as const);
    const color =
      x > head ? track : start.map((channel, i) => Math.round(channel + (end[i]! - channel) * t));
    const dx = Math.max(0, left - x, x - right);
    for (let y = 0; y < height; y++) {
      const dy = y - height / 2;
      const knob = Math.hypot(x - head, dy);
      if (knob > 17 && dx * dx + dy * dy > 100) continue;
      const offset = (y * width + x) * 4;
      for (let i = 0; i < 3; i++) image.data[offset + i] = knob <= 17 ? 255 : color[i]!;
      image.data[offset + 3] = 255;
    }
  }
  return PNG.sync.write(image);
}
