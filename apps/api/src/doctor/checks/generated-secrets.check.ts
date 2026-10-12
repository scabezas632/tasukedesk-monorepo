import { InvalidEnvironmentError } from '../../config/env.js';
import { isTemplatePlaceholder } from '../../config/template-placeholder.js';
import { parseAgentAuthEnv } from '../../identity/infrastructure/config/agent-auth.config.js';
import { parseAgentSessionEnv } from '../../identity/infrastructure/config/agent-session.config.js';
import { parseSecretSealingEnv } from '../../shared/infrastructure/secrets/secret-sealing.config.js';
import { DoctorStatus, finding } from '../doctor-finding.js';
import type { DoctorFinding } from '../doctor-finding.js';

/** ADR-0052 §3: the keys the chart (`<release>-generated`) and the Compose kit (`api.secrets.env`) generate for the API. */
export const GENERATED_API_KEYS = ['AGENT_TOKEN_SIGNING_KEY', 'AGENT_TOKEN_KEY_ID', 'AGENT_SESSION_TOKEN_SECRET', 'SECRET_SEALING_KEYS', 'SECRET_SEALING_ACTIVE_KEY_ID'] as const;
type Key = (typeof GENERATED_API_KEYS)[number];

/** A stand-in for a missing partner, so the format of the key that is present is still judged (a missing key is reported as missing, not twice). */
const STAND_IN: Partial<Record<Key, (env: Readonly<Partial<Record<Key, string>>>) => string>> = {
  AGENT_TOKEN_KEY_ID: () => 'doctor',
  SECRET_SEALING_ACTIVE_KEY_ID: (env) => env.SECRET_SEALING_KEYS?.split(',')[0]?.split(':')[0]?.trim() ?? 'doctor',
};

/** The boot's own parsers, each given only its keys: whatever they refuse is malformed. They name variables, never values. */
export interface KeyValidator {
  readonly keys: readonly Key[];
  readonly parse: (env: NodeJS.ProcessEnv) => unknown;
}

const VALIDATORS: readonly KeyValidator[] = [
  { keys: ['AGENT_TOKEN_SIGNING_KEY', 'AGENT_TOKEN_KEY_ID'], parse: parseAgentAuthEnv },
  { keys: ['AGENT_SESSION_TOKEN_SECRET'], parse: parseAgentSessionEnv },
  { keys: ['SECRET_SEALING_KEYS', 'SECRET_SEALING_ACTIVE_KEY_ID'], parse: parseSecretSealingEnv },
];

const valueOf = (env: NodeJS.ProcessEnv, key: Key): string | undefined => {
  const value = env[key]?.trim();
  return value === undefined || value === '' || isTemplatePlaceholder(value) ? undefined : value;
};

/** The generated keys are present and well formed (formats only: a value is never printed nor compared with anything). */
export function checkGeneratedSecrets(env: NodeJS.ProcessEnv, validators: readonly KeyValidator[] = VALIDATORS): DoctorFinding[] {
  const present: Partial<Record<Key, string>> = {};
  for (const key of GENERATED_API_KEYS) {
    const value = valueOf(env, key);
    if (value !== undefined) present[key] = value;
  }
  const missing = GENERATED_API_KEYS.filter((key) => present[key] === undefined);
  const malformed = new Set<string>();
  for (const { keys, parse } of validators) {
    if (keys.every((key) => present[key] === undefined)) continue;
    const subset = Object.fromEntries(keys.map((key) => [key, present[key] ?? STAND_IN[key]?.(present) ?? '']));
    try {
      parse(subset);
    } catch (error) {
      // A parser that fails otherwise than by naming variables refused the keys it was given all the same: they are malformed, never a crash.
      const refused = error instanceof InvalidEnvironmentError ? error.variables : keys;
      for (const variable of refused) if (present[variable as Key] !== undefined) malformed.add(variable);
    }
  }
  const findings: DoctorFinding[] = [];
  if (missing.length > 0) findings.push(finding('secrets', DoctorStatus.FAIL, 'SECRET_MISSING', { variables: missing }));
  if (malformed.size > 0) findings.push(finding('secrets', DoctorStatus.FAIL, 'SECRET_MALFORMED', { variables: GENERATED_API_KEYS.filter((key) => malformed.has(key)) }));
  return findings.length > 0 ? findings : [finding('secrets', DoctorStatus.OK, 'SECRETS_PRESENT', { keys: [...GENERATED_API_KEYS] })];
}
