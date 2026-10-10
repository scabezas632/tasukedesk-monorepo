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
  /** Subdomains this installation reserves on top of the built-in list (decision of 2026-10-09): no tenant may take them. */
  readonly reservedSlugs: readonly string[];
}

const VARIABLE = { mode: 'TENANCY_MODE', reservedSlugs: 'TENANT_RESERVED_SLUGS' } as const;
const MODES: ReadonlySet<string> = new Set(Object.values(TenancyMode));
/** A lowercase DNS label (RFC 1123), the shape of a tenant slug. */
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Unset or empty: single. Anything that is not a known mode fails the boot, naming the variable only. */
function parseMode(env: NodeJS.ProcessEnv): TenancyMode {
  const raw = env[VARIABLE.mode]?.trim() ?? '';
  if (raw === '') return TenancyMode.SINGLE;
  if (!MODES.has(raw)) throw new InvalidEnvironmentError([VARIABLE.mode]);
  return raw as TenancyMode;
}

/** Comma-separated lowercase DNS labels; unset or empty: none. A bad entry fails the boot, naming its position, never its value. */
function parseReservedSlugs(env: NodeJS.ProcessEnv): readonly string[] {
  const raw = env[VARIABLE.reservedSlugs]?.trim() ?? '';
  if (raw === '') return [];
  const labels = raw.split(',').map((entry) => entry.trim());
  labels.forEach((label, index) => {
    if (!DNS_LABEL.test(label)) throw new InvalidEnvironmentError([VARIABLE.reservedSlugs], `entry ${index + 1}`);
  });
  return [...new Set(labels)];
}

export function parseTenancyEnv(env: NodeJS.ProcessEnv): TenancyConfig {
  return { mode: parseMode(env), reservedSlugs: parseReservedSlugs(env) };
}

/** Typed `tenancy` namespace. The factory runs when the app is created, so a bad value fails the boot. */
export const tenancyConfig = registerAs('tenancy', (): TenancyConfig => parseTenancyEnv(process.env));
