import { context, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace';

export const WORKFLOW_NAME = 'newsroom';

export interface Telemetry {
  /** Exports what is still buffered; a run-once process must await it before it exits. */
  shutdown(): Promise<void>;
}

export function telemetryEnabled(source: Record<string, string | undefined>): boolean {
  if (source.OTEL_SDK_DISABLED === 'true') return false;
  return Boolean(source.OTEL_EXPORTER_OTLP_ENDPOINT || source.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT);
}

/**
 * Sends OpenLLMetry-shaped traces to the OTLP endpoint in the standard `OTEL_EXPORTER_OTLP_*`
 * variables, which the exporter reads itself. Unset, nothing is registered and every span is a no-op.
 */
export function startTelemetry(
  source: Record<string, string | undefined> = process.env,
): Telemetry | undefined {
  if (!telemetryEnabled(source)) return undefined;
  const provider = new TracerProvider({
    resource: resourceFromAttributes({ 'service.name': source.OTEL_SERVICE_NAME || 'newsroom' }),
    spanProcessors: [new BatchSpanProcessor({ exporter: new OTLPTraceExporter() })],
  });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  trace.setGlobalTracerProvider(provider);
  return { shutdown: () => provider.shutdown() };
}
