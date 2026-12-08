import { describe, expect, it } from 'vitest';
import { runChecks, type CheckInput } from '../src/checks.js';

const sourceText =
  'Harbor Studios confirmed on Monday that the drama will return for a third season next autumn with ten new episodes and the same showrunner at the helm.';

const good: CheckInput = {
  title: 'Neon Harbor will return for a third season',
  dek: 'Harbor Studios has renewed its drama, with ten more episodes due next autumn.',
  body: Array.from(
    { length: 8 },
    () => 'Harbor Studios has renewed the drama for another run, according to Example Wire.',
  ).join(' '),
  kinds: ['series'],
  sources: [{ title: 'Neon Harbor gets a third run', text: sourceText }],
};

function failures(input: CheckInput): string[] {
  return runChecks(input)
    .filter((check) => !check.ok)
    .map((check) => check.name);
}

describe('checks', () => {
  it('passes an original, attributed draft', () => {
    expect(failures(good)).toEqual([]);
  });

  it('rejects a draft with no source', () => {
    expect(failures({ ...good, sources: [] })).toEqual(['hasSources']);
  });

  it('rejects a headline copied from a source, whatever its case and punctuation', () => {
    expect(failures({ ...good, title: 'NEON HARBOR gets a third run!' })).toEqual([
      'originalTitle',
    ]);
  });

  it('rejects a body that copies a run of source prose', () => {
    const body = `${good.body} The drama will return for a third season next autumn with ten new episodes and more.`;
    expect(failures({ ...good, body })).toEqual(['noVerbatimRun']);
  });

  it('lets a body repeat names and titles a source lists', () => {
    const credits =
      'Written by Brooks, Groening, Selman, Jessica Conrad, Tim Long and Michael Price for Harbor Studios';
    const body = `${good.body} ${credits}.`;
    expect(failures({ ...good, body, sources: [{ title: 'x', text: credits }] })).toEqual([]);
  });

  it('rejects HTML, links and images in the body', () => {
    expect(failures({ ...good, body: `${good.body} <b>bold</b>` })).toEqual(['plainMarkdown']);
    expect(failures({ ...good, body: `${good.body} [here](https://example.test)` })).toEqual([
      'plainMarkdown',
    ]);
  });

  it('bounds the title, dek and body', () => {
    expect(failures({ ...good, title: 'Short' })).toEqual(['titleLength']);
    expect(failures({ ...good, dek: '' })).toEqual(['dekLength']);
    expect(failures({ ...good, body: 'Too short.' })).toEqual(['bodyLength']);
    expect(failures({ ...good, kinds: [] })).toEqual(['hasKinds']);
  });
});
