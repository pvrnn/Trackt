#!/usr/bin/env node
import { readFileSync } from 'fs';

const vocab = JSON.parse(
  readFileSync(
    '/home/paulv/src/Trackt/apps/catalog/seed/enrichment/semantic/vocabulary.json',
    'utf-8',
  ),
);
const tags = new Set(vocab.fields.tags);
const moods = new Set(vocab.fields.moods);
const settings = new Set(vocab.fields.settings);
const uts = new Set(vocab.fields.universeTypes);
const pacings = new Set(vocab.fields.pacing);

const data = JSON.parse(readFileSync(process.argv[2], 'utf-8'));
const errors = [];

if (data.metadata) {
  for (const [field, value] of Object.entries(data.metadata)) {
    if (field === 'tags') {
      for (const v of value) if (!tags.has(v)) errors.push(`TAG: ${v}`);
    } else if (field === 'moods') {
      for (const v of value) if (!moods.has(v)) errors.push(`MOOD: ${v}`);
    } else if (field === 'settings') {
      for (const v of value) if (!settings.has(v)) errors.push(`SETTING: ${v}`);
    } else if (field === 'universeTypes') {
      for (const v of value) if (!uts.has(v)) errors.push(`UT: ${v}`);
    } else if (field === 'pacing') {
      if (!pacings.has(value)) errors.push(`PACING: ${value}`);
    }
  }
}

if (errors.length > 0) {
  console.log('INVALID:');
  errors.forEach((e) => console.log('  ' + e));
  process.exit(1);
} else {
  console.log('OK');
}
