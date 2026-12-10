import { describe, expect, it } from 'vitest';
import { telemetryEnabled } from '../src/telemetry.js';

describe('telemetryEnabled', () => {
  it('is off without an OTLP endpoint', () => {
    expect(telemetryEnabled({})).toBe(false);
  });

  it.each(['OTEL_EXPORTER_OTLP_ENDPOINT', 'OTEL_EXPORTER_OTLP_TRACES_ENDPOINT'])(
    'is on with %s',
    (name) => {
      expect(telemetryEnabled({ [name]: 'http://localhost:4318' })).toBe(true);
    },
  );

  it('stays off when OTEL_SDK_DISABLED is true', () => {
    expect(
      telemetryEnabled({
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://localhost:4318',
        OTEL_SDK_DISABLED: 'true',
      }),
    ).toBe(false);
  });
});
