import { describe, expect, it } from 'vitest';
import { checkGeneratedSecrets } from '../checks/generated-secrets.check.js';
import { generatedKeys } from './doctor-env.fixture.js';

describe('the generated secrets check', () => {
  it('passes when every key is present and well formed, without printing a value', () => {
    const keys = generatedKeys();

    const findings = checkGeneratedSecrets(keys);

    expect(findings).toEqual([{ check: 'secrets', status: 'ok', code: 'SECRETS_PRESENT', facts: { keys: Object.keys(keys) } }]);
    for (const value of Object.values(keys)) expect(JSON.stringify(findings)).not.toContain(value);
  });

  it('names the missing keys, a placeholder counting as missing', () => {
    const findings = checkGeneratedSecrets({ ...generatedKeys(), AGENT_SESSION_TOKEN_SECRET: '', SECRET_SEALING_KEYS: '<generated sealing keys>' });

    expect(findings).toEqual([{ check: 'secrets', status: 'fail', code: 'SECRET_MISSING', facts: { variables: ['AGENT_SESSION_TOKEN_SECRET', 'SECRET_SEALING_KEYS'] } }]);
  });

  it.each([
    ['a signing key that is not an Ed25519 PKCS8 key', { AGENT_TOKEN_SIGNING_KEY: 'not-a-key' }, 'AGENT_TOKEN_SIGNING_KEY'],
    ['a key id with spaces', { AGENT_TOKEN_KEY_ID: 'my key' }, 'AGENT_TOKEN_KEY_ID'],
    ['a session secret shorter than 32 bytes', { AGENT_SESSION_TOKEN_SECRET: 'abcd' }, 'AGENT_SESSION_TOKEN_SECRET'],
    ['a sealing key that is not 32 bytes', { SECRET_SEALING_KEYS: 'k1:c2hvcnQ=' }, 'SECRET_SEALING_KEYS'],
    ['an active key id the keyring lacks', { SECRET_SEALING_ACTIVE_KEY_ID: 'k9' }, 'SECRET_SEALING_ACTIVE_KEY_ID'],
  ])('names %s as malformed, never its value', (_, override, variable) => {
    const findings = checkGeneratedSecrets({ ...generatedKeys(), ...override });

    expect(findings).toEqual([{ check: 'secrets', status: 'fail', code: 'SECRET_MALFORMED', facts: { variables: [variable] } }]);
    expect(JSON.stringify(findings)).not.toContain(Object.values(override)[0]);
  });

  it('counts a validator that fails unexpectedly as malformed keys, never as a crash', () => {
    const throwing = [{ keys: ['AGENT_SESSION_TOKEN_SECRET'] as const, parse: (): never => { throw new TypeError('unexpected'); } }];

    expect(checkGeneratedSecrets(generatedKeys(), throwing)).toEqual([{ check: 'secrets', status: 'fail', code: 'SECRET_MALFORMED', facts: { variables: ['AGENT_SESSION_TOKEN_SECRET'] } }]);
  });

  it('reports missing and malformed keys together', () => {
    const findings = checkGeneratedSecrets({ ...generatedKeys(), AGENT_TOKEN_KEY_ID: '', AGENT_SESSION_TOKEN_SECRET: 'abcd' });

    expect(findings.map((item) => [item.code, item.facts?.['variables']])).toEqual([
      ['SECRET_MISSING', ['AGENT_TOKEN_KEY_ID']],
      ['SECRET_MALFORMED', ['AGENT_SESSION_TOKEN_SECRET']],
    ]);
  });
});
