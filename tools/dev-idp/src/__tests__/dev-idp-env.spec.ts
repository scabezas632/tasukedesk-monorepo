import { describe, expect, it } from 'vitest';
import { parseDevIdpEnv } from '../dev-idp-env.js';

describe('parseDevIdpEnv', () => {
  it('defaults to port 4010 on loopback, with no issuer override and no ready identities', () => {
    expect(parseDevIdpEnv({})).toEqual({ port: 4010, identities: [] });
  });

  it('reads the port, the issuer and the ready identities', () => {
    const env = {
      DEV_IDP_PORT: '4999',
      DEV_IDP_ISSUER: 'http://127.0.0.1:4999',
      DEV_IDP_IDENTITIES: JSON.stringify([{ label: 'Admin', subject: 'dev-admin', email: 'a@example.test' }]),
    };
    expect(parseDevIdpEnv(env)).toEqual({ port: 4999, issuer: 'http://127.0.0.1:4999', identities: [{ label: 'Admin', subject: 'dev-admin', email: 'a@example.test' }] });
  });

  it.each([
    ['a port that is not a number', { DEV_IDP_PORT: 'abc' }],
    ['a port out of range', { DEV_IDP_PORT: '70000' }],
    ['identities that are not JSON', { DEV_IDP_IDENTITIES: '{' }],
    ['identities that are not a list', { DEV_IDP_IDENTITIES: '{}' }],
    ['an identity without an email', { DEV_IDP_IDENTITIES: '[{"label":"x","subject":"s"}]' }],
    ['an issuer that is not a URL', { DEV_IDP_ISSUER: 'nope' }],
  ])('refuses %s, naming only the variable', (_label, env) => {
    expect(() => parseDevIdpEnv(env)).toThrow(/^Invalid environment: DEV_IDP_[A-Z]+$/);
  });
});
