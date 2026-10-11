import { registerAs } from '@nestjs/config';
import { z } from 'zod';
import { InvalidEnvironmentError } from '../../../config/env.js';

/** One limit: `limit` requests per `windowSeconds`, counted per client in each API process; the table of clients is bounded (`maxKeys`, see `InMemoryRateLimiter`). */
export interface ExchangeRateLimit {
  readonly limit: number;
  readonly windowSeconds: number;
  readonly maxKeys: number;
}

export interface ExchangeRateLimits {
  /** Per VERIFIED identity (provider + subject): every agent has a budget of its own, whatever address (the panel BFF) the request comes from. */
  readonly identity: ExchangeRateLimit;
  /** Per client address (IPv6 by /64): a brake on garbage, counting only the tokens that did not verify. Not the budget of a login. */
  readonly address: ExchangeRateLimit;
}

const MAX_KEYS = 10_000;

/** docs/07: the token lasts 15 minutes, so an agent exchanges a handful of times an hour; 30 a minute leaves room for retries and tests. 600 garbage tokens a minute from one address is a flood. */
export const DEFAULT_EXCHANGE_RATE_LIMITS: ExchangeRateLimits = {
  identity: { limit: 30, windowSeconds: 60, maxKeys: MAX_KEYS },
  address: { limit: 600, windowSeconds: 60, maxKeys: MAX_KEYS },
};

/**
 * F67: the per-address limit of the login page's sign-in options, apart from the sign-in brake. Lenient: public data, cached 60 s, read through the panel's server for
 * every visitor; only a flood guard.
 */
export const SIGN_IN_OPTIONS_RATE_LIMIT: ExchangeRateLimit = { limit: 1200, windowSeconds: 60, maxKeys: MAX_KEYS };

const VARIABLE = {
  identityLimit: 'EXCHANGE_RATE_LIMIT_IDENTITY',
  identityWindow: 'EXCHANGE_RATE_LIMIT_IDENTITY_WINDOW_SECONDS',
  addressLimit: 'EXCHANGE_RATE_LIMIT_ADDRESS',
  addressWindow: 'EXCHANGE_RATE_LIMIT_ADDRESS_WINDOW_SECONDS',
} as const;

const count = z.coerce.number().int().min(1).max(1_000_000);
const seconds = z.coerce.number().int().min(1).max(86_400);

/** The value of a variable, or `undefined` when it is unset or blank (the default applies). */
const read = (env: NodeJS.ProcessEnv, name: string): string | undefined => {
  const value = env[name]?.trim();
  return value === undefined || value === '' ? undefined : value;
};

/** Optional variables with defaults; a malformed one fails the boot and the error names the variable only. */
export function parseExchangeRateLimitEnv(env: NodeJS.ProcessEnv): ExchangeRateLimits {
  const invalid: string[] = [];
  const number = (name: string, schema: z.ZodType<number>, fallback: number): number => {
    const raw = read(env, name);
    if (raw === undefined) return fallback;
    const parsed = schema.safeParse(raw);
    if (parsed.success) return parsed.data;
    invalid.push(name);
    return fallback;
  };
  const { identity, address } = DEFAULT_EXCHANGE_RATE_LIMITS;
  const limits: ExchangeRateLimits = {
    identity: { ...identity, limit: number(VARIABLE.identityLimit, count, identity.limit), windowSeconds: number(VARIABLE.identityWindow, seconds, identity.windowSeconds) },
    address: { ...address, limit: number(VARIABLE.addressLimit, count, address.limit), windowSeconds: number(VARIABLE.addressWindow, seconds, address.windowSeconds) },
  };
  if (invalid.length > 0) throw new InvalidEnvironmentError(invalid);
  return limits;
}

/** Typed `exchangeRateLimit` namespace. The factory runs when the app is created, so a bad value fails the boot. */
export const exchangeRateLimitConfig = registerAs('exchangeRateLimit', (): ExchangeRateLimits => parseExchangeRateLimitEnv(process.env));
