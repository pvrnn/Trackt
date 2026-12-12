import { foldTitle } from './text.js';

/**
 * The editorial guardrails, as named pure functions run on every draft before
 * it is filed. They are the runtime gate, the pipeline tests' assertions, and
 * the score prompt optimization will grade against — one list, so the three
 * cannot drift apart.
 */
export interface CheckInput {
  title: string;
  dek: string;
  body: string;
  kinds: string[];
  sources: { outlet: string; title: string; text: string }[];
}

export interface CheckResult {
  name: string;
  ok: boolean;
  message?: string;
}

type Check = (input: CheckInput) => CheckResult;

/** A run of this many words shared with a source is copying, not synthesis. */
export const VERBATIM_RUN_WORDS = 12;

/** Longer than this, a paragraph is a wall of text. */
export const MAX_PARAGRAPH_WORDS = 120;

/** How often one outlet may be credited before the credit is a tic. */
export const MAX_CREDITS_PER_OUTLET = 2;

/**
 * Phrases that address the writer, not the reader: the model reasoning about
 * its input ("treat the title in the headline as superseded by this one").
 * Matched outside quotation marks, so a quoted interview stays legal.
 */
const NOTE_TO_SELF: RegExp[] = [
  /\btreat (?:the|this|that|these|those|it|them)\b/i,
  /\bsuperseded by\b/i,
  /\bnote that\b/i,
  /\b(?:the )?(?:outlet|source)['’]s (?:headline|title)\b/i,
  /\b(?:the|this|that|a) (?:source )?headline (?:says|said|reads|calls|claims|is)\b/i,
  /\b(?:the|this) (?:input|prompt|instructions?)\b/i,
  /\b(?:previous|earlier) (?:article|draft)\b/i,
  /\bas instructed\b/i,
  /\b(?:let me|I will|I'll|I should|I need to)\b/,
];

const fail = (name: string, message: string): CheckResult => ({ name, ok: false, message });
const pass = (name: string): CheckResult => ({ name, ok: true });

export const CHECKS: Check[] = [
  function hasSources({ sources }) {
    return sources.length > 0 ? pass('hasSources') : fail('hasSources', 'no source to attribute');
  },
  function originalTitle({ title, sources }) {
    const ours = foldTitle(title);
    const copied = sources.find((source) => foldTitle(source.title) === ours);
    return copied
      ? fail('originalTitle', `the title repeats the headline "${copied.title}"; write a new one`)
      : pass('originalTitle');
  },
  function titleLength({ title }) {
    return title.length >= 10 && title.length <= 120
      ? pass('titleLength')
      : fail('titleLength', `the title is ${title.length} characters; keep it between 10 and 120`);
  },
  function dekLength({ dek }) {
    return dek.length >= 20 && dek.length <= 300
      ? pass('dekLength')
      : fail('dekLength', `the dek is ${dek.length} characters; keep it between 20 and 300`);
  },
  function bodyLength({ body }) {
    const words = body.split(/\s+/).filter(Boolean).length;
    return words >= 60 && words <= 600
      ? pass('bodyLength')
      : fail('bodyLength', `the body is ${words} words; write between 60 and 600`);
  },
  function plainMarkdown({ body }) {
    if (/<\/?[a-z][^>]*>/i.test(body)) return fail('plainMarkdown', 'the body contains HTML');
    if (/!\[[^\]]*\]\(/.test(body)) return fail('plainMarkdown', 'the body embeds an image');
    if (/\]\(\s*https?:/i.test(body)) return fail('plainMarkdown', 'the body contains links');
    if (/^#\s/m.test(body)) return fail('plainMarkdown', 'the body has a top-level heading');
    return pass('plainMarkdown');
  },
  function noNotesToSelf({ title, dek, body }) {
    const prose = unquoted(`${title}\n${dek}\n${body}`);
    for (const pattern of NOTE_TO_SELF) {
      const match = pattern.exec(prose);
      if (match) {
        return fail(
          'noNotesToSelf',
          `"${excerpt(prose, match.index)}" is a note to yourself, not reporting; remove it`,
        );
      }
    }
    return pass('noNotesToSelf');
  },
  function shortParagraphs({ body }) {
    const longest = Math.max(
      ...body.split(/\n\s*\n/).map((paragraph) => paragraph.split(/\s+/).filter(Boolean).length),
    );
    return longest <= MAX_PARAGRAPH_WORDS
      ? pass('shortParagraphs')
      : fail(
          'shortParagraphs',
          `a paragraph is ${longest} words; split the body into paragraphs of at most ${MAX_PARAGRAPH_WORDS}`,
        );
  },
  function creditOnce({ body, sources }) {
    for (const outlet of new Set(sources.map((source) => source.outlet))) {
      const credits = countCredits(body, outlet);
      if (credits > MAX_CREDITS_PER_OUTLET) {
        return fail(
          'creditOnce',
          `${outlet} is credited ${credits} times; credit it once, early, not in every sentence`,
        );
      }
    }
    return pass('creditOnce');
  },
  function hasKinds({ kinds }) {
    return kinds.length > 0 ? pass('hasKinds') : fail('hasKinds', 'no media kind given');
  },
  function noVerbatimRun({ title, dek, body, sources }) {
    const sourceRuns = new Set<string>();
    for (const source of sources) for (const run of wordRuns(source.text)) sourceRuns.add(run);
    for (const run of wordRuns(`${title}\n${dek}\n${body}`)) {
      if (sourceRuns.has(run)) {
        return fail('noVerbatimRun', `a passage is copied from a source: "${run}…"; rephrase it`);
      }
    }
    return pass('noVerbatimRun');
  },
];

export function runChecks(input: CheckInput): CheckResult[] {
  return CHECKS.map((check) => check(input));
}

/**
 * Every run of {@link VERBATIM_RUN_WORDS} words, folded. A run that is mostly
 * capitalized or numeric is names, credits, titles or dates, which an article
 * must repeat, so it does not count as copied prose.
 */
function wordRuns(text: string): string[] {
  const words = text
    .split(/[^\p{L}\p{N}'’]+/u)
    .filter(Boolean)
    .map((word) => ({ folded: foldTitle(word), capital: /^[\p{Lu}\p{N}]/u.test(word) }))
    .filter((word) => word.folded);
  const runs: string[] = [];
  for (let index = 0; index + VERBATIM_RUN_WORDS <= words.length; index++) {
    const run = words.slice(index, index + VERBATIM_RUN_WORDS);
    if (run.filter((word) => word.capital).length * 2 >= run.length) continue;
    runs.push(run.map((word) => word.folded).join(' '));
  }
  return runs;
}

/** Text with every quoted passage blanked out, offsets kept. */
function unquoted(text: string): string {
  return text.replace(/"[^"\n]*"|“[^”\n]*”/g, (quote) => ' '.repeat(quote.length));
}

function excerpt(text: string, index: number): string {
  const start = Math.max(0, text.lastIndexOf(' ', Math.max(0, index - 30)));
  return text
    .slice(start, index + 60)
    .trim()
    .replace(/\s+/g, ' ');
}

/** "according to X", "per X", "X reports": the ways an article credits an outlet. */
function countCredits(body: string, outlet: string): number {
  const name = outlet.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!name) return 0;
  const credit = new RegExp(
    `\\b(?:according to|per|via|told|reported by|reports? from)\\s+(?:the\\s+)?${name}\\b|\\b${name}(?:['’]s)?\\s+(?:reports?|reported|says|said|notes?|noted|writes|wrote|adds|added|confirms|confirmed|learned|understands)\\b`,
    'gi',
  );
  return body.match(credit)?.length ?? 0;
}
