import { registerAs } from '@nestjs/config';
import { z } from 'zod';
import { InvalidEnvironmentError } from '../../../config/env.js';
import type { AgentSessionPolicy } from '../../domain/agent-session.js';
import type { ExchangeRateLimit } from './exchange-rate-limit.config.js';

export interface AgentSessionConfig {
  /** The life of a session: `maxSeconds` from its opening at the most, `idleSeconds` without a refresh at the most. */
  readonly policy: AgentSessionPolicy;
  /** The refreshes of one session, counted once its token is found (the brake per address is the exchange's). */
  readonly refreshBudget: ExchangeRateLimit;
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
} as const;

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
  const config: AgentSessionConfig = {
    policy: { maxSeconds: number(VARIABLE.max, lifetime, policy.maxSeconds), idleSeconds: number(VARIABLE.idle, lifetime, policy.idleSeconds) },
    refreshBudget: { ...refreshBudget, limit: number(VARIABLE.refreshLimit, count, refreshBudget.limit), windowSeconds: number(VARIABLE.refreshWindow, seconds, refreshBudget.windowSeconds) },
  };
  if (invalid.length > 0) throw new InvalidEnvironmentError(invalid);
  return config;
}

/** Typed `agentSession` namespace. The factory runs when the app is created, so a bad value fails the boot. */
export const agentSessionConfig = registerAs('agentSession', (): AgentSessionConfig => parseAgentSessionEnv(process.env));
