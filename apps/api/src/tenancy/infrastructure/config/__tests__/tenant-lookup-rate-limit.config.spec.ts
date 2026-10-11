import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { DEFAULT_TENANT_LOOKUP_RATE_LIMIT, parseTenantLookupRateLimitEnv } from '../tenant-lookup-rate-limit.config.js';

/** S9: the per-address limit of the panel's organization lookup, a configuration of its own, with a lenient default. */
describe('parseTenantLookupRateLimitEnv (S9)', () => {
  it('defaults to 1200 lookups a minute per address when nothing is set or the values are blank', () => {
    expect(DEFAULT_TENANT_LOOKUP_RATE_LIMIT).toEqual({ limit: 1200, windowSeconds: 60, maxKeys: 10_000 });
    expect(parseTenantLookupRateLimitEnv({})).toEqual(DEFAULT_TENANT_LOOKUP_RATE_LIMIT);
    expect(parseTenantLookupRateLimitEnv({ TENANT_LOOKUP_RATE_LIMIT: ' ', TENANT_LOOKUP_RATE_LIMIT_WINDOW_SECONDS: '' })).toEqual(DEFAULT_TENANT_LOOKUP_RATE_LIMIT);
  });

  it('reads the limit and the window', () => {
    expect(parseTenantLookupRateLimitEnv({ TENANT_LOOKUP_RATE_LIMIT: '6000', TENANT_LOOKUP_RATE_LIMIT_WINDOW_SECONDS: '30' })).toEqual({ limit: 6000, windowSeconds: 30, maxKeys: 10_000 });
  });

  it.each([
    [{ TENANT_LOOKUP_RATE_LIMIT: '0' }, ['TENANT_LOOKUP_RATE_LIMIT']],
    [{ TENANT_LOOKUP_RATE_LIMIT: 'many' }, ['TENANT_LOOKUP_RATE_LIMIT']],
    [{ TENANT_LOOKUP_RATE_LIMIT_WINDOW_SECONDS: '86401' }, ['TENANT_LOOKUP_RATE_LIMIT_WINDOW_SECONDS']],
    [{ TENANT_LOOKUP_RATE_LIMIT: '1.5', TENANT_LOOKUP_RATE_LIMIT_WINDOW_SECONDS: '-1' }, ['TENANT_LOOKUP_RATE_LIMIT', 'TENANT_LOOKUP_RATE_LIMIT_WINDOW_SECONDS']],
  ])('fails the boot for %j, naming the variables only', (env, variables) => {
    expect(() => parseTenantLookupRateLimitEnv(env)).toThrow(new InvalidEnvironmentError(variables));
  });
});
