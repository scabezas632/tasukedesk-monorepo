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

  it('reads the clients of the OIDC flow, each with a secret or the URL of its public keys', () => {
    const clients = [{ clientId: 'tasuke', secret: 's', redirectUris: ['https://acme.desk.example.com/cb'] }, { clientId: 'pkj', jwksUri: 'http://127.0.0.1:3000/jwks', redirectUris: ['http://localhost:3001/cb'] }];
    expect(parseDevIdpEnv({ DEV_IDP_OIDC_CLIENTS: JSON.stringify(clients) }).oidcClients).toEqual(clients);
    expect(parseDevIdpEnv({}).oidcClients).toBeUndefined(); // the flow refuses every client
  });

  it.each([
    ['not JSON', '{'],
    ['a client without redirect URIs', JSON.stringify([{ clientId: 'c', secret: 's', redirectUris: [] }])],
    ['a client with neither a secret nor keys', JSON.stringify([{ clientId: 'c', redirectUris: ['https://a.example.com/cb'] }])],
    ['a redirect URI that is not a URL', JSON.stringify([{ clientId: 'c', secret: 's', redirectUris: ['nope'] }])],
    ['a secret still holding the placeholder of a copied template', JSON.stringify([{ clientId: 'c', secret: ' <shared dev OIDC client secret> ', redirectUris: ['http://localhost:3001/cb'] }])],
  ])('refuses DEV_IDP_OIDC_CLIENTS that is %s, naming the variable only', (_, raw) => {
    expect(() => parseDevIdpEnv({ DEV_IDP_OIDC_CLIENTS: raw })).toThrow('Invalid environment: DEV_IDP_OIDC_CLIENTS');
  });
});
