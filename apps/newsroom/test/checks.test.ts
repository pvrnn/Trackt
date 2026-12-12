import { describe, expect, it } from 'vitest';
import { runChecks, type CheckInput } from '../src/checks.js';

const sourceText =
  'Harbor Studios confirmed on Monday that the drama will return for a third season next autumn with ten new episodes and the same showrunner at the helm.';

const good: CheckInput = {
  title: 'Neon Harbor will return for a third season',
  dek: 'Harbor Studios has renewed its drama, with ten more episodes due next autumn.',
  body: [
    'Harbor Studios has renewed the drama for another run, according to Example Wire.',
    Array.from({ length: 7 }, () => 'The studio has renewed the drama for another run.').join(' '),
    Array.from({ length: 5 }, () => 'Ten more episodes of the drama arrive next autumn.').join(' '),
  ].join('\n\n'),
  kinds: ['series'],
  sources: [{ outlet: 'Example Wire', title: 'Neon Harbor gets a third run', text: sourceText }],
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
    expect(
      failures({ ...good, body, sources: [{ outlet: 'Example Wire', title: 'x', text: credits }] }),
    ).toEqual([]);
  });

  it('rejects HTML, links and images in the body', () => {
    expect(failures({ ...good, body: `${good.body} <b>bold</b>` })).toEqual(['plainMarkdown']);
    expect(failures({ ...good, body: `${good.body} [here](https://example.test)` })).toEqual([
      'plainMarkdown',
    ]);
  });

  it('rejects a note the model wrote to itself', () => {
    const body = `${good.body} The sequel is now called The Future, so treat the title in the headline as superseded by this one.`;
    expect(failures({ ...good, body })).toEqual(['noNotesToSelf']);
    expect(
      failures({ ...good, dek: "Note that the outlet's headline uses the working title." }),
    ).toEqual(['noNotesToSelf']);
    expect(failures({ ...good, title: 'I will cover the Neon Harbor renewal' })).toEqual([
      'noNotesToSelf',
    ]);
  });

  it('lets a quotation say what a note to self would', () => {
    const body = `${good.body} "I will treat this season as the last one," the showrunner said.`;
    expect(failures({ ...good, body })).toEqual([]);
  });

  it('rejects a wall of text, and passes it split into paragraphs', () => {
    const sentence = 'The studio has renewed the drama for another run of episodes next autumn.';
    const wall = Array.from({ length: 25 }, () => sentence).join(' ');
    expect(failures({ ...good, body: wall })).toEqual(['shortParagraphs']);
    const paragraphs = Array.from({ length: 5 }, () =>
      Array.from({ length: 5 }, () => sentence).join(' '),
    ).join('\n\n');
    expect(failures({ ...good, body: paragraphs })).toEqual([]);
  });

  it('rejects an outlet credited in sentence after sentence', () => {
    const body = [
      'Per Example Wire, the drama returns next autumn.',
      'Example Wire reports that ten episodes are planned.',
      'The showrunner stays, Example Wire says.',
      good.body,
    ].join(' ');
    expect(failures({ ...good, body })).toEqual(['creditOnce']);
    const once = `Example Wire reports that ten episodes are planned. ${good.body}`;
    expect(failures({ ...good, body: once })).toEqual([]);
  });

  it('bounds the title, dek and body', () => {
    expect(failures({ ...good, title: 'Short' })).toEqual(['titleLength']);
    expect(failures({ ...good, dek: '' })).toEqual(['dekLength']);
    expect(failures({ ...good, body: 'Too short.' })).toEqual(['bodyLength']);
    expect(failures({ ...good, kinds: [] })).toEqual(['hasKinds']);
  });
});
