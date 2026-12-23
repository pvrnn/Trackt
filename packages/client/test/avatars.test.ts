import { describe, expect, it } from 'vitest';
import { defaultPortrait, portraits } from '../src/avatars.js';

describe('defaultPortrait', () => {
  it('offers ten distinct square portraits', () => {
    expect(new Set(portraits.map((p) => p.name)).size).toBe(10);
    expect(new Set(portraits.map((p) => p.layers.map((layer) => layer.d).join())).size).toBe(10);
    for (const portrait of portraits) expect([portrait.width, portrait.height]).toEqual([20, 20]);
  });
  it('assigns a stable portrait across casing and different accounts can reach all ten', () => {
    expect(defaultPortrait('Alice')).toBe(defaultPortrait('alice'));
    const assigned = Array.from({ length: 200 }, (_, i) => defaultPortrait('user' + i));
    expect(new Set(assigned)).toEqual(new Set(portraits));
  });
});
