import { describe, expect, it } from 'vitest';
import {
  qualityScore,
  qualityScores,
  mediaAudience,
  popularityScores,
  similarSlots,
} from '../src/index.js';

describe('media scores', () => {
  it('keeps ratings and audience independent, including zero and missing values', () => {
    expect(qualityScore('82.5')).toBe(0.825);
    expect(qualityScore(null)).toBe(0.5);
    expect(qualityScore(0)).toBe(0);
    expect(qualityScore('bad')).toBe(0.5);
    expect(qualityScore(110)).toBe(1);
    expect(mediaAudience('25000', 1000)).toBe(25000);
    expect(mediaAudience('n/a', '830')).toBe(830);
    expect(mediaAudience(undefined, NaN)).toBe(0);
  });
  it('shrinks low vote counts and mixes the corrected score with its within-kind rank', () => {
    const samples = [1, 100, 200, 300, 400].map((votes, i) => ({
      id: String(i),
      kind: 'manga',
      eligible: true,
      votes,
      rating: [100, 50, 50, 50, 100][i],
    }));
    const base = qualityScores(samples);
    const scores = qualityScores([
      ...samples,
      { ...samples[0]!, id: 'unrated', rating: null },
      { ...samples[0]!, id: 'zero', votes: 0 },
      { ...samples[0]!, id: 'locked', eligible: false },
      { ...samples[0]!, id: 'other', kind: 'movie' },
    ]);
    const first = scores.get('0')!;
    expect(first).toEqual(base.get('0'));
    expect(first.priorVotes).toBe(100);
    expect(first.prior).toBeCloseTo(0.7);
    expect(first.bayesian).toBeCloseTo(71 / 101);
    expect(first.percentile).toBe(0.75);
    expect(first.quality).toBeCloseTo((0.6 * 71) / 101 + 0.4 * 0.75);
    expect(scores.get('4')!.quality).toBeGreaterThan(first.quality);
    expect(scores.get('zero')!.quality).toBeCloseTo(0.62);
    expect(scores.get('unrated')).toEqual(scores.get('zero'));
    expect(scores.get('other')!.prior).toBe(1);
    expect(scores.get('other')!.percentile).toBe(0.5);
  });
  it('shares tied ranks and defaults to neutral for an empty distribution', () => {
    const rows = ['a', 'b', 'c'].map((id) => ({
      id,
      kind: 'anime',
      eligible: true,
      rating: '88',
      votes: '13',
    }));
    expect(qualityScores(rows).get('a')!.percentile).toBe(0.5);
    expect(qualityScores(rows.map((row) => ({ ...row, votes: null }))).get('a')!.quality).toBe(0.5);
  });
  it('uses first ranks and distinguishes popular titles above 10,000', () => {
    const values = popularityScores([0, 5, 50000, 50000, 300000, 600000]);
    expect([...values]).toEqual([
      [5, 0],
      [50000, 0.25],
      [300000, 0.75],
      [600000, 1],
    ]);
  });
  it('scores excluded sources without changing the eligible distribution', () => {
    const scores = popularityScores([10, 30, 50], [5, 20, 30, 60]);
    expect([...scores.values()]).toEqual([0, 0.5, 0.5, 1]);
  });
  it('preserves ranked fifth and sixth slots when filtering removes earlier titles', () => {
    const same = Array.from({ length: 7 }, (_, i) => ({ kind: 'anime', i }));
    const one = { kind: 'manga', i: 8 },
      two = { kind: 'manga', i: 9 };
    const ranked = [...same.slice(0, 4), one, two, ...same.slice(4)];
    expect(similarSlots(ranked, 'anime', 6)).toEqual(ranked.slice(0, 6));
    expect(similarSlots(ranked.slice(1), 'anime', 6)).toEqual([...same.slice(1, 5), one, two]);
    expect(similarSlots([...same.slice(0, 5), one, ...same.slice(5)], 'anime', 6)).toEqual([
      ...same.slice(0, 5),
      one,
    ]);
    expect(similarSlots([one, two, ...same.slice(0, 3)], 'anime', 6)).toEqual(same.slice(0, 3));
    expect(similarSlots([...same, one, two], 'anime', 12)).toEqual(same);
  });
});
