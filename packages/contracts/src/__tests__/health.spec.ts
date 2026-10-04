import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { healthStatusSchema } from '../index.js';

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
