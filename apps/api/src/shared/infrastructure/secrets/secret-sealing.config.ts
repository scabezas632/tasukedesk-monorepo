import { registerAs } from '@nestjs/config';
import { InvalidEnvironmentError } from '../../../config/env.js';
import { isTemplatePlaceholder } from '../../../config/template-placeholder.js';
import { KEY_ID } from './local-keyring.js';
import type { KeyringConfig } from './local-keyring.js';

/** Named in errors and logs, never their values: they hold the master keys. */
export const SECRET_SEALING_KEYS_VARIABLE = 'SECRET_SEALING_KEYS';
export const SECRET_SEALING_ACTIVE_KEY_ID_VARIABLE = 'SECRET_SEALING_ACTIVE_KEY_ID';

const KEY_BYTES = 32;
const BASE64 = /^[A-Za-z0-9+/_-]+={0,2}$/;

export interface SecretSealingConfig {
  /** `undefined`: no master key, the installation keeps no recoverable secret (OIDC providers are refused; everything else works). */
  readonly keyring: KeyringConfig | undefined;
}

const read = (env: NodeJS.ProcessEnv, name: string): string | undefined => {
  const value = env[name]?.trim();
  return value === undefined || value === '' ? undefined : value;
};

function parseKeys(raw: string): KeyringConfig['keys'] {
  const keys: Array<{ id: string; key: Buffer }> = [];
  for (const entry of raw.split(',')) {
    const separator = entry.indexOf(':');
    const id = entry.slice(0, separator).trim();
    const encoded = entry.slice(separator + 1).trim();
    if (separator < 0 || !KEY_ID.test(id) || isTemplatePlaceholder(encoded) || !BASE64.test(encoded) || keys.some((key) => key.id === id)) throw new InvalidEnvironmentError([SECRET_SEALING_KEYS_VARIABLE]);
    const key = Buffer.from(encoded.replaceAll('-', '+').replaceAll('_', '/'), 'base64');
    if (key.length !== KEY_BYTES) throw new InvalidEnvironmentError([SECRET_SEALING_KEYS_VARIABLE]);
    keys.push({ id, key });
  }
  return keys;
}

/**
 * The master keys that seal recoverable secrets at rest (ADR-0046 §4): `SECRET_SEALING_KEYS` is a comma-separated list of `<id>:<base64 of 32 random bytes>`
 * (generate one with `openssl rand -base64 32`), and `SECRET_SEALING_ACTIVE_KEY_ID` names the one new secrets are sealed with. To rotate: add a new key, make it
 * the active one, and keep the old one listed while a secret sealed with it exists. Both unset: no master key. One without the other fails the boot, and errors
 * name variables only.
 */
export function parseSecretSealingEnv(env: NodeJS.ProcessEnv): SecretSealingConfig {
  const rawKeys = read(env, SECRET_SEALING_KEYS_VARIABLE);
  const activeKeyId = read(env, SECRET_SEALING_ACTIVE_KEY_ID_VARIABLE);
  if (rawKeys === undefined && activeKeyId === undefined) return { keyring: undefined };
  if (rawKeys === undefined) throw new InvalidEnvironmentError([SECRET_SEALING_KEYS_VARIABLE]);
  if (activeKeyId === undefined) throw new InvalidEnvironmentError([SECRET_SEALING_ACTIVE_KEY_ID_VARIABLE]);
  const keys = parseKeys(rawKeys);
  if (!keys.some((key) => key.id === activeKeyId)) throw new InvalidEnvironmentError([SECRET_SEALING_ACTIVE_KEY_ID_VARIABLE]);
  return { keyring: { activeKeyId, keys } };
}

/** Typed `secretSealing` namespace. The factory runs when the app is created, so a bad value fails the boot. */
export const secretSealingConfig = registerAs('secretSealing', (): SecretSealingConfig => parseSecretSealingEnv(process.env));
