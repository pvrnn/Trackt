import { describe, expect, it } from 'vitest';
import type { NewsAdminArticle, NewsDraft } from '@trackt/shared';
import { followUpCandidates } from '../src/pipeline/followup.js';
import { buildDraft, buildFollowUp } from '../src/pipeline/publish.js';
import type { LinkedWork } from '../src/pipeline/resolve.js';

const SHOW = '11111111-1111-5111-8111-111111111111';
const OTHER = '22222222-2222-5222-8222-222222222222';

function article(overrides: Partial<NewsAdminArticle> = {}): NewsAdminArticle {
  return {
    id: crypto.randomUUID(),
    slug: 'neon-harbor-renewed',
    title: 'Neon Harbor will return',
    dek: null,
    body: 'Old body.',
    topic: 'renewal',
    kinds: ['series'],
    coverUrl: null,
    sources: [{ url: 'https://a.test/1', outlet: 'A', title: 'One', publishedAt: null }],
    media: [],
    status: 'published',
    publishedAt: '2026-12-07T00:00:00.000Z',
    createdAt: '2026-12-07T00:00:00.000Z',
    updatedAt: '2026-12-07T00:00:00.000Z',
    ...overrides,
  };
}

const ref = (id: string, role: 'subject' | 'mentioned') =>
  ({ id, role }) as unknown as NewsAdminArticle['media'][number];

describe('followUpCandidates', () => {
  it('keeps only articles whose subject is one of the story’s subjects', () => {
    const subject = article({ media: [ref(SHOW, 'subject')] });
    const mentioned = article({ media: [ref(SHOW, 'mentioned')] });
    const other = article({ media: [ref(OTHER, 'subject')] });
    const works = [{ id: SHOW, role: 'subject' }] as LinkedWork[];
    expect(followUpCandidates({ works: [] }, works, [subject, mentioned, other])).toEqual([
      subject,
    ]);
    expect(
      followUpCandidates({ works: [] }, [{ id: SHOW, role: 'mentioned' }] as LinkedWork[], [
        subject,
      ]),
    ).toEqual([]);
  });

  it('also keeps articles that name a subject work the catalog lacks', () => {
    const story = {
      works: [
        {
          title: 'The Simpsons Movie 2',
          kind: 'movie' as const,
          year: null,
          seasonNumber: null,
          role: 'subject' as const,
        },
      ],
    };
    const earlier = article({
      title: 'Simpsons Movie 2 gets a new title: The Simpsons vs. The Future',
    });
    const unrelated = article({ title: 'Futurama returns for another season' });
    const linked = article({ media: [ref(SHOW, 'subject')] });
    const works = [{ id: SHOW, role: 'subject', title: 'Neon Harbor' }] as LinkedWork[];
    expect(followUpCandidates(story, works, [earlier, unrelated, linked])).toEqual([
      linked,
      earlier,
    ]);
    expect(followUpCandidates(story, [], [unrelated])).toEqual([]);
  });
});

describe('buildFollowUp', () => {
  const draft: NewsDraft = {
    title: 'Neon Harbor season 3 premieres in March',
    dek: 'A date.',
    body: 'New body.',
    topic: 'release_date',
    kinds: ['series'],
    coverUrl: 'https://img.test/cover.jpg',
    sources: [
      { url: 'https://a.test/1', outlet: 'A', title: 'One', publishedAt: null },
      { url: 'https://b.test/2', outlet: 'B', title: 'Two', publishedAt: null },
    ],
    media: [
      { id: SHOW, role: 'subject' },
      { id: OTHER, role: 'mentioned' },
    ],
    sourceItemIds: [{ sourceId: OTHER, guid: 'g' }],
  };

  it('keeps every earlier source and work, and adds the new ones', () => {
    const patch = buildFollowUp(article({ media: [ref(SHOW, 'mentioned')] }), draft, true);
    expect(patch.sources!.map((source) => source.url)).toEqual([
      'https://a.test/1',
      'https://b.test/2',
    ]);
    expect(patch.media).toEqual([
      { id: SHOW, role: 'subject' },
      { id: OTHER, role: 'mentioned' },
    ]);
    expect(patch).toMatchObject({ body: 'New body.', coverUrl: 'https://img.test/cover.jpg' });
    expect(patch.status).toBeUndefined();
  });

  it('publishes an earlier draft only when auto-publish is on', () => {
    expect(buildFollowUp(article({ status: 'draft' }), draft, true).status).toBe('published');
    expect(buildFollowUp(article({ status: 'draft' }), draft, false).status).toBeUndefined();
  });
});

describe('draft artwork', () => {
  it('tries another work when the main artwork is missing or unusable', () => {
    const works = [
      { id: SHOW, role: 'subject', bannerUrl: 'http://img.test/old.jpg', coverUrl: null },
      { id: OTHER, role: 'mentioned', bannerUrl: null, coverUrl: 'https://img.test/other.jpg' },
    ] as LinkedWork[];
    const story = {
      title: 'A new season',
      dek: '',
      body: '',
      topic: 'renewal' as const,
      kinds: [],
    };
    expect(buildDraft(story, [], works).coverUrl).toBe('https://img.test/other.jpg');
    expect(buildDraft(story, [], works.slice(0, 1)).coverUrl).toBeNull();
  });
});
