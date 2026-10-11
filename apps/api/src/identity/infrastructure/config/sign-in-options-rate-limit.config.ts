import { registerAs } from '@nestjs/config';
import { z } from 'zod';
import { InvalidEnvironmentError } from '../../../config/env.js';

/**
 * F73: the per-address limit of `GET /v1/auth/sign-in-options` (F67), apart from the sign-in brake: `limit` loads per `windowSeconds`, counted per client address in each
 * API process, the table of addresses bounded (`maxKeys`, see `InMemoryRateLimiter`).
 */
export interface SignInOptionsRateLimit {
  readonly limit: number;
  readonly windowSeconds: number;
  readonly maxKeys: number;
}

/**
 * Lenient: the login page's public options, cached 60 s. Behind the panel every load comes from the panel server's address unless the API trusts the proxy hops
 * (`TRUSTED_PROXIES`), so an operator sizes it for the aggregate traffic of the login page.
 */
export const DEFAULT_SIGN_IN_OPTIONS_RATE_LIMIT: SignInOptionsRateLimit = { limit: 1200, windowSeconds: 60, maxKeys: 10_000 };

const VARIABLE = { limit: 'SIGN_IN_OPTIONS_RATE_LIMIT', window: 'SIGN_IN_OPTIONS_RATE_LIMIT_WINDOW_SECONDS' } as const;

const count = z.coerce.number().int().min(1).max(1_000_000);
const seconds = z.coerce.number().int().min(1).max(86_400);

/** Optional variables with the defaults above, validated like the neighbouring limits: a malformed one fails the boot and the error names the variable only. */
export function parseSignInOptionsRateLimitEnv(env: NodeJS.ProcessEnv): SignInOptionsRateLimit {
  const invalid: string[] = [];
  const number = (name: string, schema: z.ZodType<number>, fallback: number): number => {
    const raw = env[name]?.trim();
    if (raw === undefined || raw === '') return fallback;
    const parsed = schema.safeParse(raw);
    if (parsed.success) return parsed.data;
    invalid.push(name);
    return fallback;
  };
  const defaults = DEFAULT_SIGN_IN_OPTIONS_RATE_LIMIT;
  const limit = { ...defaults, limit: number(VARIABLE.limit, count, defaults.limit), windowSeconds: number(VARIABLE.window, seconds, defaults.windowSeconds) };
  if (invalid.length > 0) throw new InvalidEnvironmentError(invalid);
  return limit;
}

/** Typed `signInOptionsRateLimit` namespace. The factory runs when the app is created, so a bad value fails the boot. */
export const signInOptionsRateLimitConfig = registerAs('signInOptionsRateLimit', (): SignInOptionsRateLimit => parseSignInOptionsRateLimitEnv(process.env));
