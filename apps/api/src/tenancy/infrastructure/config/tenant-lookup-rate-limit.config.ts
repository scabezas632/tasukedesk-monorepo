import { registerAs } from '@nestjs/config';
import { z } from 'zod';
import { InvalidEnvironmentError } from '../../../config/env.js';

/**
 * S9: the per-address limit of `GET /v1/tenants/by-slug/{slug}`, a limiter of its own: `limit` lookups per `windowSeconds`, counted per client address in each API process,
 * the table of addresses bounded (`maxKeys`, see `InMemoryRateLimiter`).
 */
export interface TenantLookupRateLimit {
  readonly limit: number;
  readonly windowSeconds: number;
  readonly maxKeys: number;
}

/**
 * Lenient, like the sign-in options (F73): the panel asks once per organization a minute and caches the answer, and behind the panel every lookup comes from the panel
 * server's address unless the API trusts the proxy hops (`TRUSTED_PROXIES`). Only a flood guard against walking the slugs.
 */
export const DEFAULT_TENANT_LOOKUP_RATE_LIMIT: TenantLookupRateLimit = { limit: 1200, windowSeconds: 60, maxKeys: 10_000 };

const VARIABLE = { limit: 'TENANT_LOOKUP_RATE_LIMIT', window: 'TENANT_LOOKUP_RATE_LIMIT_WINDOW_SECONDS' } as const;

const count = z.coerce.number().int().min(1).max(1_000_000);
const seconds = z.coerce.number().int().min(1).max(86_400);

/** Optional variables with the defaults above: a malformed one fails the boot and the error names the variable only. */
export function parseTenantLookupRateLimitEnv(env: NodeJS.ProcessEnv): TenantLookupRateLimit {
  const invalid: string[] = [];
  const number = (name: string, schema: z.ZodType<number>, fallback: number): number => {
    const raw = env[name]?.trim();
    if (raw === undefined || raw === '') return fallback;
    const parsed = schema.safeParse(raw);
    if (parsed.success) return parsed.data;
    invalid.push(name);
    return fallback;
  };
  const defaults = DEFAULT_TENANT_LOOKUP_RATE_LIMIT;
  const limit = { ...defaults, limit: number(VARIABLE.limit, count, defaults.limit), windowSeconds: number(VARIABLE.window, seconds, defaults.windowSeconds) };
  if (invalid.length > 0) throw new InvalidEnvironmentError(invalid);
  return limit;
}

/** Typed `tenantLookupRateLimit` namespace. The factory runs when the app is created, so a bad value fails the boot. */
export const tenantLookupRateLimitConfig = registerAs('tenantLookupRateLimit', (): TenantLookupRateLimit => parseTenantLookupRateLimitEnv(process.env));
