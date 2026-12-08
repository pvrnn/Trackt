import { describe, expect, it } from 'vitest';
import {
  PROMPT_STEPS,
  createPromptSet,
  loadPrompts,
  type PromptBundle,
  type PromptStep,
} from '../src/prompts.js';

function bundle(step: PromptStep, id: string, models: string[]): PromptBundle {
  return {
    step,
    id,
    models,
    instruction: `${step}:${id}`,
    demos: [],
    provenance: { kind: 'hand', createdAt: '2026-12-08' },
  };
}

const defaults = PROMPT_STEPS.map((step) => bundle(step, 'default', ['*']));

describe('prompt bundles', () => {
  it('ships a loadable default for every step', () => {
    const prompts = loadPrompts();
    for (const step of PROMPT_STEPS) {
      expect(prompts.resolve(step, 'any-model').id).toBe('default');
    }
  });

  it('prefers the most specific matching glob, case-insensitively', () => {
    const prompts = createPromptSet([
      ...defaults,
      bundle('write', 'deepseek', ['deepseek*']),
      bundle('write', 'deepseek-flash', ['deepseek-v4-1-flash*']),
    ]);
    expect(prompts.resolve('write', 'DeepSeek-V4-1-Flash-1017').id).toBe('deepseek-flash');
    expect(prompts.resolve('write', 'deepseek-r2').id).toBe('deepseek');
    expect(prompts.resolve('write', 'mistral-large-latest').id).toBe('default');
    expect(prompts.resolve('cluster', 'deepseek-r2').id).toBe('default');
  });

  it('refuses a set without a default for every step', () => {
    expect(() => createPromptSet(defaults.filter((entry) => entry.step !== 'write'))).toThrow(
      /no default prompt bundle for step "write"/,
    );
  });
});
