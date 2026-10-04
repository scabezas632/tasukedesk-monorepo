import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { healthStatusSchema, readinessStatusSchema } from '../index.js';

describe('healthStatusSchema', () => {
  it('accepts the liveness payload', () => {
    expect(healthStatusSchema.parse({ status: 'ok' })).toEqual({ status: 'ok' });
  });

  it('strips undeclared keys so responses stay an allowlist', () => {
    expect(healthStatusSchema.parse({ status: 'ok', secret: 'x' })).toEqual({ status: 'ok' });
  });

  it.each([{ status: 'down' }, {}, { status: 1 }])('rejects %j', (input) => {
    expect(healthStatusSchema.safeParse(input).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(healthStatusSchema)?.id).toBe('HealthStatus');
  });
});

describe('readinessStatusSchema', () => {
  it('accepts the readiness payload and nothing that reports liveness', () => {
    expect(readinessStatusSchema.parse({ status: 'ready' })).toEqual({ status: 'ready' });
    expect(readinessStatusSchema.safeParse({ status: 'ok' }).success).toBe(false);
  });

  it('strips undeclared keys so a dependency detail can never leak', () => {
    expect(readinessStatusSchema.parse({ status: 'ready', mongo: 'mongodb://user:pass@host' })).toEqual({ status: 'ready' });
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(readinessStatusSchema)?.id).toBe('ReadinessStatus');
  });
});
