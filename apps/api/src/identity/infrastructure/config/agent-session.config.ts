import { registerAs } from '@nestjs/config';
import { z } from 'zod';
import { InvalidEnvironmentError } from '../../../config/env.js';
import { isTemplatePlaceholder } from '../../../config/template-placeholder.js';
import type { AgentSessionPolicy } from '../../domain/agent-session.js';
import type { ExchangeRateLimit } from './exchange-rate-limit.config.js';

export interface AgentSessionConfig {
  /** The life of a session: `maxSeconds` from its opening at the most, `idleSeconds` without a refresh at the most. */
  readonly policy: AgentSessionPolicy;
  /** The refreshes of one session, counted once its token is found (the brake per address is the exchange's). */
  readonly refreshBudget: ExchangeRateLimit;
  /**
   * The server secret the successor of a refresh token is derived from (`AGENT_SESSION_TOKEN_SECRET`, at least 32 random bytes). Unset only where sessions are not served; the module
   * refuses to boot without it where they are. Changing it ends only the retry of a refresh that was in flight at that moment: the hashes already stored still match.
   */
  readonly tokenSecret?: Buffer | undefined;
}

/** ADR-0040: 10 hours is a long working day; 2 idle hours is a lunch break and a meeting, not a night. A session refreshes about every 14 minutes, so 10 a minute leaves room for retries only. */
export const DEFAULT_AGENT_SESSION_CONFIG: AgentSessionConfig = {
  policy: { maxSeconds: 36_000, idleSeconds: 7_200 },
  refreshBudget: { limit: 10, windowSeconds: 60, maxKeys: 10_000 },
};

const VARIABLE = {
  max: 'AGENT_SESSION_MAX_SECONDS',
  idle: 'AGENT_SESSION_IDLE_SECONDS',
  refreshLimit: 'AGENT_SESSION_REFRESH_LIMIT',
  refreshWindow: 'AGENT_SESSION_REFRESH_WINDOW_SECONDS',
  secret: 'AGENT_SESSION_TOKEN_SECRET',
} as const;

const MIN_SECRET_BYTES = 32;

/** Hex (an even number of digits) or base64url, decoded; `undefined` for anything else or for fewer than 32 bytes. Never echoes the input. */
function decodeSecret(text: string): Buffer | undefined {
  let bytes: Buffer | undefined;
  if (/^(?:[0-9a-fA-F]{2})+$/.test(text)) bytes = Buffer.from(text, 'hex');
  else if (/^[A-Za-z0-9_-]+$/.test(text)) bytes = Buffer.from(text, 'base64url');
  return bytes !== undefined && bytes.length >= MIN_SECRET_BYTES ? bytes : undefined;
}

/** From the lifetime of an access token (15 minutes) to 30 days: a session shorter than a token could never be refreshed in time. */
const lifetime = z.coerce.number().int().min(900).max(2_592_000);
const count = z.coerce.number().int().min(1).max(1_000_000);
const seconds = z.coerce.number().int().min(1).max(86_400);

const read = (env: NodeJS.ProcessEnv, name: string): string | undefined => {
  const value = env[name]?.trim();
  return value === undefined || value === '' ? undefined : value;
};

/** Optional variables with defaults; a malformed one fails the boot and the error names the variable only. */
export function parseAgentSessionEnv(env: NodeJS.ProcessEnv): AgentSessionConfig {
  const invalid: string[] = [];
  const number = (name: string, schema: z.ZodType<number>, fallback: number): number => {
    const raw = read(env, name);
    if (raw === undefined) return fallback;
    const parsed = schema.safeParse(raw);
    if (parsed.success) return parsed.data;
    invalid.push(name);
    return fallback;
  };
  const { policy, refreshBudget } = DEFAULT_AGENT_SESSION_CONFIG;
  const rawSecret = read(env, VARIABLE.secret);
  const tokenSecret = rawSecret === undefined || isTemplatePlaceholder(rawSecret) ? undefined : decodeSecret(rawSecret);
  if (rawSecret !== undefined && tokenSecret === undefined) invalid.push(VARIABLE.secret);
  const config: AgentSessionConfig = {
    policy: { maxSeconds: number(VARIABLE.max, lifetime, policy.maxSeconds), idleSeconds: number(VARIABLE.idle, lifetime, policy.idleSeconds) },
    refreshBudget: { ...refreshBudget, limit: number(VARIABLE.refreshLimit, count, refreshBudget.limit), windowSeconds: number(VARIABLE.refreshWindow, seconds, refreshBudget.windowSeconds) },
    ...(tokenSecret === undefined ? {} : { tokenSecret }),
  };
  if (invalid.length > 0) throw new InvalidEnvironmentError(invalid);
  return config;
}

/** Typed `agentSession` namespace. The factory runs when the app is created, so a bad value fails the boot. */
export const agentSessionConfig = registerAs('agentSession', (): AgentSessionConfig => parseAgentSessionEnv(process.env));
