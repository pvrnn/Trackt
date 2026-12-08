import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/**
 * Instruction bundles (news plan, Phase 4): the one optimizable text block per
 * step lives in `prompts/<step>/<id>.json`, while the frame around it (schema,
 * input serialization, house rules) stays code. `default.json` is hand-written,
 * matches every model, and must always be present: deleting every other bundle
 * has to leave a working agent.
 */
export const PROMPT_STEPS = ['cluster', 'match', 'write', 'facts'] as const;
export type PromptStep = (typeof PROMPT_STEPS)[number];

export const PromptBundleSchema = z.object({
  step: z.enum(PROMPT_STEPS),
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/),
  /** Globs over the configured model name; `*` matches any run of characters. */
  models: z.array(z.string().min(1)).min(1),
  instruction: z.string().min(1),
  demos: z.array(z.unknown()).default([]),
  provenance: z.object({
    kind: z.enum(['hand', 'gepa']),
    createdAt: z.string(),
    notes: z.string().optional(),
  }),
});
export type PromptBundle = z.infer<typeof PromptBundleSchema>;

export interface PromptSet {
  resolve(step: PromptStep, model: string): PromptBundle;
}

export const DEFAULT_PROMPTS_DIR = fileURLToPath(new URL('../prompts/', import.meta.url));

export function loadPrompts(dir: string = DEFAULT_PROMPTS_DIR): PromptSet {
  const bundles: PromptBundle[] = [];
  for (const step of PROMPT_STEPS) {
    for (const file of readdirSync(join(dir, step)).filter((name) => name.endsWith('.json'))) {
      const parsed = PromptBundleSchema.safeParse(
        JSON.parse(readFileSync(join(dir, step, file), 'utf8')),
      );
      if (!parsed.success) {
        throw new Error(`prompts/${step}/${file} is not a valid bundle: ${parsed.error.message}`);
      }
      if (parsed.data.step !== step || `${parsed.data.id}.json` !== file) {
        throw new Error(
          `prompts/${step}/${file} must declare step "${step}" and id "${file.slice(0, -5)}"`,
        );
      }
      bundles.push(parsed.data);
    }
  }
  return createPromptSet(bundles);
}

export function createPromptSet(bundles: PromptBundle[]): PromptSet {
  for (const step of PROMPT_STEPS) {
    if (!bundles.some((bundle) => bundle.step === step && bundle.id === 'default')) {
      throw new Error(`no default prompt bundle for step "${step}"`);
    }
  }
  return {
    resolve(step, model) {
      let best: { bundle: PromptBundle; specificity: number } | null = null;
      for (const bundle of bundles) {
        if (bundle.step !== step) continue;
        for (const glob of bundle.models) {
          if (!globMatches(glob, model)) continue;
          const specificity = glob.replace(/\*/g, '').length;
          if (!best || specificity > best.specificity) best = { bundle, specificity };
        }
      }
      return (
        best?.bundle ?? bundles.find((bundle) => bundle.step === step && bundle.id === 'default')!
      );
    },
  };
}

function globMatches(glob: string, value: string): boolean {
  const pattern = glob
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${pattern}$`, 'i').test(value);
}
