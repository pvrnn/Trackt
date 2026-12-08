import { describe, expect, it } from 'vitest';
import { createPromptSet, loadPrompts, type PromptBundle } from '../src/prompts.js';

function bundle(step: 'cluster' | 'write', id: string, models: string[]): PromptBundle {
  return {
    step,
    id,
    models,
    instruction: `${step}:${id}`,
    demos: [],
    provenance: { kind: 'hand', createdAt: '2026-12-08' },
  };
}

const defaults = [bundle('cluster', 'default', ['*']), bundle('write', 'default', ['*'])];

describe('prompt bundles', () => {
  it('ships a loadable default for every step', () => {
    const prompts = loadPrompts();
    expect(prompts.resolve('cluster', 'any-model').id).toBe('default');
    expect(prompts.resolve('write', 'any-model').id).toBe('default');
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
    expect(() => createPromptSet([defaults[0]!])).toThrow(
      /no default prompt bundle for step "write"/,
    );
  });
});
