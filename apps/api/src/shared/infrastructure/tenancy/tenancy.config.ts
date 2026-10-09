import { registerAs } from '@nestjs/config';
import { InvalidEnvironmentError } from '../../../config/env.js';

/**
 * How requests are resolved to a tenant (ADR-0030). `single`, the default, is the self-hosted installation: one hidden default tenant, so today's
 * environment keeps working unchanged. The hosted mode arrives with the global directory that resolves a tenant per request.
 */
export const TenancyMode = {
  SINGLE: 'single',
} as const;
export type TenancyMode = (typeof TenancyMode)[keyof typeof TenancyMode];

export interface TenancyConfig {
  readonly mode: TenancyMode;
}

const VARIABLE = 'TENANCY_MODE';
const MODES: ReadonlySet<string> = new Set(Object.values(TenancyMode));

/** Unset or empty: single. Anything that is not a known mode fails the boot, naming the variable only. */
export function parseTenancyEnv(env: NodeJS.ProcessEnv): TenancyConfig {
  const raw = env[VARIABLE]?.trim() ?? '';
  if (raw === '') return { mode: TenancyMode.SINGLE };
  if (!MODES.has(raw)) throw new InvalidEnvironmentError([VARIABLE]);
  return { mode: raw as TenancyMode };
}

/** Typed `tenancy` namespace. The factory runs when the app is created, so a bad value fails the boot. */
export const tenancyConfig = registerAs('tenancy', (): TenancyConfig => parseTenancyEnv(process.env));
