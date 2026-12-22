import { SpanKind, SpanStatusCode, trace, type Attributes, type Span } from '@opentelemetry/api';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchSpanProcessor, type SpanProcessor } from '@opentelemetry/sdk-trace-base';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { LlmError } from '@trackt/llm';
import type { Log } from './context.js';

export function traceFields() {
  const ids = trace.getActiveSpan()?.spanContext();
  return ids ? { traceId: ids.traceId, spanId: ids.spanId } : {};
}

export function startTelemetry(log: Log) {
  if (process.env.OTEL_SDK_DISABLED === 'true') return;
  const processors: SpanProcessor[] = [
    {
      onStart() {},
      onEnd(span) {
        const { traceId, spanId } = span.spanContext();
        const [seconds, nanos] = span.duration;
        const fields = {
          traceId,
          spanId,
          parentSpanId: span.parentSpanContext?.spanId,
          runId: span.attributes['newsroom.run.id'],
          operation: span.name,
          durationMs: Math.round(seconds * 1000 + nanos / 1e6),
          attributes: Object.fromEntries(
            Object.entries(span.attributes).filter(([key]) => !key.startsWith('newsroom.content.')),
          ),
        };
        if (span.status.code === SpanStatusCode.ERROR) log.warn(fields, 'span failed');
        else log.info(fields, 'span finished');
      },
      async forceFlush() {},
      async shutdown() {},
    },
  ];
  if (process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT || process.env.OTEL_EXPORTER_OTLP_ENDPOINT) {
    try {
      const exporter = new OTLPTraceExporter({ timeoutMillis: 5000 });
      processors.push(
        new BatchSpanProcessor({
          export(spans, done) {
            exporter.export(spans, (result) => {
              if (result.code !== 0) log.warn({ count: spans.length }, 'OTLP export failed');
              done(result);
            });
          },
          shutdown: () => exporter.shutdown(),
        }),
      );
    } catch {
      log.warn({}, 'OTLP configuration invalid, using logs only');
    }
  }
  const provider = new NodeTracerProvider({
    resource: resourceFromAttributes({
      'service.name': process.env.OTEL_SERVICE_NAME || 'trackt-newsroom',
      'deployment.environment.name':
        process.env.RAILWAY_ENVIRONMENT_NAME || process.env.NODE_ENV || 'development',
    }),
    spanProcessors: processors,
  });
  provider.register();
  return provider;
}

// Provider errors can contain the response body. Export only the type and status.
export async function traced<T>(
  runId: string,
  name: string,
  attributes: Attributes,
  work: (span: Span) => Promise<T>,
  kind = SpanKind.INTERNAL,
): Promise<T> {
  return trace.getTracer('trackt-newsroom').startActiveSpan(
    name,
    {
      kind,
      attributes: { ...attributes, 'newsroom.run.id': runId },
    },
    async (span) => {
      try {
        return await work(span);
      } catch (error) {
        span.setStatus({ code: SpanStatusCode.ERROR });
        span.setAttribute('error.type', error instanceof Error ? error.name : 'unknown');
        if (error instanceof LlmError && error.status)
          span.setAttribute('http.response.status_code', error.status);
        throw error;
      } finally {
        span.end();
      }
    },
  );
}

export function modelFetch(runId: string): typeof fetch {
  return (input, init) =>
    traced(
      runId,
      'newsroom.model.request',
      {},
      async (span) => {
        const response = await fetch(input, init);
        span.setAttribute('http.response.status_code', response.status);
        if (!response.ok) span.setStatus({ code: SpanStatusCode.ERROR });
        return response;
      },
      SpanKind.CLIENT,
    );
}
