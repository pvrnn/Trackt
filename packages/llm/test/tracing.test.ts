import { context, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { OpenAiCompatibleClient } from '../src/openai-compatible.js';

const exporter = new InMemorySpanExporter();
const provider = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] });
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
trace.setGlobalTracerProvider(provider);

afterAll(async () => {
  await provider.shutdown();
  trace.disable();
  context.disable();
});

beforeEach(() => exporter.reset());

function reply(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
  } as unknown as Response;
}

function client(fetchImpl: ReturnType<typeof vi.fn>, traceContent?: boolean) {
  return new OpenAiCompatibleClient({
    baseUrl: 'https://api.mistral.ai/v1',
    model: 'mistral-small',
    jsonMode: 'prompt',
    maxRetries: 0,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    ...(traceContent === undefined ? {} : { traceContent }),
  });
}

const completion = (content: string) => ({
  model: 'mistral-small-2506',
  choices: [{ message: { content }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 12, completion_tokens: 3 },
});

describe('OpenAiCompatibleClient tracing', () => {
  it('records one OpenLLMetry chat span per request', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(reply(200, completion('hi')));

    await client(fetchImpl).complete({ system: 'be brief', user: 'hello' });

    const [span] = exporter.getFinishedSpans();
    expect(exporter.getFinishedSpans()).toHaveLength(1);
    expect(span?.name).toBe('chat mistral-small');
    expect(span?.attributes).toMatchObject({
      'gen_ai.operation.name': 'chat',
      'gen_ai.provider.name': 'mistral_ai',
      'gen_ai.request.model': 'mistral-small',
      'gen_ai.response.model': 'mistral-small-2506',
      'gen_ai.usage.input_tokens': 12,
      'gen_ai.usage.output_tokens': 3,
      'gen_ai.response.finish_reasons': ['stop'],
    });
    expect(JSON.parse(span?.attributes['gen_ai.input_messages'] as string)).toEqual([
      { role: 'system', parts: [{ type: 'text', content: 'be brief' }] },
      { role: 'user', parts: [{ type: 'text', content: 'hello' }] },
    ]);
    expect(JSON.parse(span?.attributes['gen_ai.output_messages'] as string)).toEqual([
      { role: 'assistant', finish_reason: 'stop', parts: [{ type: 'text', content: 'hi' }] },
    ]);
  });

  it('records a repair round trip as a second span under the same parent', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(reply(200, completion('not json')))
      .mockResolvedValueOnce(reply(200, completion('{"answer":"42"}')));
    const parent = trace.getTracer('test').startSpan('step');

    await context.with(trace.setSpan(context.active(), parent), () =>
      client(fetchImpl).completeJson({
        system: 's',
        user: 'u',
        schema: z.object({ answer: z.string() }),
        schemaName: 'Answer',
      }),
    );
    parent.end();

    const chats = exporter.getFinishedSpans().filter((span) => span.name.startsWith('chat '));
    expect(chats).toHaveLength(2);
    for (const span of chats) {
      expect(span.parentSpanContext?.spanId).toBe(parent.spanContext().spanId);
    }
  });

  it('leaves prompts and completions off when traceContent is false', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(reply(200, completion('hi')));

    await client(fetchImpl, false).complete({ system: 's', user: 'secret' });

    const [span] = exporter.getFinishedSpans();
    expect(span?.attributes['gen_ai.input_messages']).toBeUndefined();
    expect(span?.attributes['gen_ai.output_messages']).toBeUndefined();
    expect(span?.attributes['gen_ai.usage.input_tokens']).toBe(12);
  });

  it('marks a failed request as an error', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(reply(401, { error: 'bad key' }));

    await expect(client(fetchImpl).complete({ system: 's', user: 'u' })).rejects.toThrow(/401/);

    const [span] = exporter.getFinishedSpans();
    expect(span?.status.code).toBe(2);
    expect(span?.events.map((event) => event.name)).toContain('exception');
  });
});
