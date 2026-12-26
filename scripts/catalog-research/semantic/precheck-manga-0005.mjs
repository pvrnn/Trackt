import fs from 'node:fs';
const root = '/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic';
const v = JSON.parse(fs.readFileSync(root + '/vocabulary.json', 'utf8')).fields;
const batch = new Map(
  fs
    .readFileSync(root + '/batches/manga-0005.works.jsonl', 'utf8')
    .trim()
    .split('\n')
    .map((l) => {
      const o = JSON.parse(l);
      return [o.id, o];
    }),
);
const file = process.argv[2];
let raw = fs.readFileSync(file, 'utf8');
let r = JSON.parse(raw);
const errs = [];
if (!batch.has(r.id)) errs.push('uuid not in batch');
if (!['ok', 'review', 'blocked'].includes(r.status)) errs.push('bad status');
const seed = batch.get(r.id) || { metadata: {} };
if (r.status !== 'ok') {
  if (!r.note || Object.keys(r.metadata || {}).length)
    errs.push('review/blocked needs empty metadata + note');
}
for (const [k, val] of Object.entries(r.metadata || {})) {
  if (!['tags', 'moods', 'settings', 'universeTypes', 'pacing'].includes(k))
    errs.push('bad field ' + k);
  if (k === 'pacing') {
    if (!v.pacing.includes(val)) errs.push('bad pacing ' + val);
    if (val === (seed.metadata || {}).pacing) errs.push('unchanged pacing');
  } else if (k === 'universeTypes' || k === 'moods' || k === 'settings' || k === 'tags') {
    if (!Array.isArray(val)) {
      errs.push(k + ' not array');
      continue;
    }
    if (new Set(val).size !== val.length) errs.push('dupes in ' + k);
    for (const x of val) if (!v[k].includes(x)) errs.push(`bad ${k}: ${x}`);
    if (JSON.stringify(val) === JSON.stringify((seed.metadata || {})[k]))
      errs.push('unchanged ' + k);
  }
}
if (!Array.isArray(r.sources)) errs.push('sources missing');
if (!r.sources || !/^https?:\/\//.test(r.sources[0] || 'http://')) errs.push('bad source url');
if (errs.length) {
  console.error('INVALID:', errs.join('; '));
  process.exit(1);
}
console.log('OK_PRECHECK ' + r.id);
