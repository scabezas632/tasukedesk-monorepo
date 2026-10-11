import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { parseSecretSealingEnv } from '../secret-sealing.config.js';

const A = randomBytes(32);
const B = randomBytes(32);

function failure(env: NodeJS.ProcessEnv): InvalidEnvironmentError {
  try {
    parseSecretSealingEnv(env);
  } catch (error) {
    if (error instanceof InvalidEnvironmentError) return error;
    throw error;
  }
  throw new Error('expected parseSecretSealingEnv to throw');
}

describe('parseSecretSealingEnv (SECRET_SEALING_KEYS, SECRET_SEALING_ACTIVE_KEY_ID)', () => {
  it('configures nothing when neither variable is set, or both are blank: every existing installation keeps working', () => {
    expect(parseSecretSealingEnv({})).toEqual({ keyring: undefined });
    expect(parseSecretSealingEnv({ SECRET_SEALING_KEYS: ' ', SECRET_SEALING_ACTIVE_KEY_ID: '' })).toEqual({ keyring: undefined });
  });

  it('reads the keyring: ids with their base64 (or base64url) 256-bit keys, and the active one', () => {
    const env = { SECRET_SEALING_KEYS: `2026-a:${A.toString('base64')}, 2025:${B.toString('base64url')}`, SECRET_SEALING_ACTIVE_KEY_ID: '2026-a' };
    expect(parseSecretSealingEnv(env)).toEqual({ keyring: { activeKeyId: '2026-a', keys: [{ id: '2026-a', key: A }, { id: '2025', key: B }] } });
  });

  it.each([
    ['only the keys', { SECRET_SEALING_KEYS: `a:${A.toString('base64')}` }, ['SECRET_SEALING_ACTIVE_KEY_ID']],
    ['only the active id', { SECRET_SEALING_ACTIVE_KEY_ID: 'a' }, ['SECRET_SEALING_KEYS']],
    ['an active id not in the keyring', { SECRET_SEALING_KEYS: `a:${A.toString('base64')}`, SECRET_SEALING_ACTIVE_KEY_ID: 'b' }, ['SECRET_SEALING_ACTIVE_KEY_ID']],
    ['a key of 128 bits', { SECRET_SEALING_KEYS: `a:${randomBytes(16).toString('base64')}`, SECRET_SEALING_ACTIVE_KEY_ID: 'a' }, ['SECRET_SEALING_KEYS']],
    ['an entry without an id', { SECRET_SEALING_KEYS: A.toString('base64'), SECRET_SEALING_ACTIVE_KEY_ID: 'a' }, ['SECRET_SEALING_KEYS']],
    ['a duplicated id', { SECRET_SEALING_KEYS: `a:${A.toString('base64')},a:${B.toString('base64')}`, SECRET_SEALING_ACTIVE_KEY_ID: 'a' }, ['SECRET_SEALING_KEYS']],
    ['an id with a dot', { SECRET_SEALING_KEYS: `a.b:${A.toString('base64')}`, SECRET_SEALING_ACTIVE_KEY_ID: 'a.b' }, ['SECRET_SEALING_KEYS']],
    ['a key that is not base64', { SECRET_SEALING_KEYS: 'a:not*base64', SECRET_SEALING_ACTIVE_KEY_ID: 'a' }, ['SECRET_SEALING_KEYS']],
    ['a key still holding the placeholder of a copied template', { SECRET_SEALING_KEYS: `a:${A.toString('base64')}, dev:<base64 of 32 random bytes>`, SECRET_SEALING_ACTIVE_KEY_ID: 'a' }, ['SECRET_SEALING_KEYS']],
  ])('fails the boot with %s, naming the variable and never a key', (_, env, variables) => {
    const error = failure(env);
    expect(error.variables).toEqual(variables);
    expect(error.message).not.toContain(A.toString('base64'));
  });
});
