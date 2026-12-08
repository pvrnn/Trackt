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
  sources: { title: string; text: string }[];
}

export interface CheckResult {
  name: string;
  ok: boolean;
  message?: string;
}

type Check = (input: CheckInput) => CheckResult;

/** A run of this many words shared with a source is copying, not synthesis. */
export const VERBATIM_RUN_WORDS = 12;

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
