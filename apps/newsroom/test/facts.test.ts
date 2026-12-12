import { describe, expect, it } from 'vitest';
import { vetUpdate } from '../src/pipeline/facts.js';
import type { LinkedWork } from '../src/pipeline/resolve.js';

const NOW = new Date('2026-12-08T00:00:00Z');
const SOURCE =
  'Netflix confirmed on Monday that “Neon Harbor” will end with its third season, which premieres March 12, 2027.';
const EVIDENCE = 'Netflix confirmed on Monday that "Neon Harbor" will end with its third season';

function work(overrides: Partial<LinkedWork> = {}): LinkedWork {
  return {
    id: '11111111-1111-5111-8111-111111111111',
    kind: 'series',
    title: 'Neon Harbor',
    year: 2027,
    seasonNumber: 3,
    coverUrl: null,
    bannerUrl: null,
    status: 'announced',
    startDate: '2027',
    role: 'subject',
    ...overrides,
  };
}

describe('vetUpdate', () => {
  it('accepts a status move and a more precise date its evidence backs', () => {
    const vetted = vetUpdate(
      work(),
      { status: 'cancelled', startDate: '2027-03-12', evidence: EVIDENCE },
      [SOURCE],
      NOW,
    );
    expect(vetted).toEqual({
      ok: true,
      update: expect.objectContaining({ status: 'cancelled', startDate: '2027-03-12' }),
    });
  });

  it('refuses evidence the sources do not contain', () => {
    expect(
      vetUpdate(
        work(),
        {
          status: 'cancelled',
          startDate: null,
          evidence: 'The show was cancelled by the network today.',
        },
        [SOURCE],
        NOW,
      ),
    ).toEqual({ ok: false, reason: 'evidence is not in the sources' });
  });

  it('refuses a status move the kind cannot make', () => {
    const vetted = vetUpdate(
      work({ kind: 'movie', status: 'ended' }),
      { status: 'airing', startDate: null, evidence: EVIDENCE },
      [SOURCE],
      NOW,
    );
    expect(vetted.ok).toBe(false);
  });

  it('keeps the release date of a work that is out, and never loses precision', () => {
    expect(
      vetUpdate(
        work({ status: 'airing' }),
        { status: null, startDate: '2027-03-12', evidence: EVIDENCE },
        [SOURCE],
        NOW,
      ).ok,
    ).toBe(false);
    expect(
      vetUpdate(
        work({ startDate: '2027-03-12' }),
        { status: null, startDate: '2027-03', evidence: EVIDENCE },
        [SOURCE],
        NOW,
      ).ok,
    ).toBe(false);
  });

  it('refuses a malformed or implausible date', () => {
    for (const startDate of ['March 2027', '2027-13', '1999']) {
      expect(
        vetUpdate(work(), { status: null, startDate, evidence: EVIDENCE }, [SOURCE], NOW).ok,
      ).toBe(false);
    }
  });
});
