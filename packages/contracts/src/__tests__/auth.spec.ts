import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { accessTokenSchema, agentSessionSchema, exchangeTokenRequestSchema, openSessionRequestSchema, refreshSessionRequestSchema, revokeSessionRequestSchema, startOidcSignInRequestSchema } from '../index.js';

describe('exchangeTokenRequestSchema', () => {
  it('accepts a token and strips undeclared keys', () => {
    expect(exchangeTokenRequestSchema.parse({ subjectToken: 'a.b.c', provider: 'x' })).toEqual({ subjectToken: 'a.b.c' });
  });

  it.each([{}, { subjectToken: '' }, { subjectToken: 1 }, { subjectToken: 'x'.repeat(8193) }])('rejects %j', (input) => {
    expect(exchangeTokenRequestSchema.safeParse(input).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(exchangeTokenRequestSchema)?.id).toBe('ExchangeTokenRequest');
  });
});

describe('accessTokenSchema', () => {
  it('accepts the Bearer response and strips undeclared keys (no roles, no refresh token)', () => {
    expect(accessTokenSchema.parse({ accessToken: 't', tokenType: 'Bearer', expiresIn: 900, roles: ['x'] })).toEqual({ accessToken: 't', tokenType: 'Bearer', expiresIn: 900 });
  });

  it.each([{ accessToken: 't', tokenType: 'MAC', expiresIn: 1 }, { accessToken: 't', tokenType: 'Bearer', expiresIn: 0 }])('rejects %j', (input) => {
    expect(accessTokenSchema.safeParse(input).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(accessTokenSchema)?.id).toBe('AccessToken');
  });
});

// ADR-0040: the server-side session of the panel BFF. The body that opens one is the exchange's; the refresh token is opaque and only ever travels between the BFF and the API.
describe('openSessionRequestSchema', () => {
  it('is the body of the exchange: a provider token, undeclared keys stripped', () => {
    expect(openSessionRequestSchema.parse({ subjectToken: 'a.b.c', provider: 'x' })).toEqual({ subjectToken: 'a.b.c' });
  });

  it.each([{}, { subjectToken: '' }, { subjectToken: 1 }, { subjectToken: 'x'.repeat(8193) }])('rejects %j', (input) => {
    expect(openSessionRequestSchema.safeParse(input).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(openSessionRequestSchema)?.id).toBe('OpenSessionRequest');
  });
});

describe.each([
  ['refreshSessionRequestSchema', refreshSessionRequestSchema, 'RefreshSessionRequest'],
  ['revokeSessionRequestSchema', revokeSessionRequestSchema, 'RevokeSessionRequest'],
])('%s', (_, schema, id) => {
  it('is a refresh token, undeclared keys stripped', () => {
    expect(schema.parse({ refreshToken: `tsr_${'a'.repeat(43)}`, agentId: 'x' })).toEqual({ refreshToken: `tsr_${'a'.repeat(43)}` });
  });

  it.each([{}, { refreshToken: '' }, { refreshToken: 7 }, { refreshToken: 'x'.repeat(2049) }])('rejects %j', (input) => {
    expect(schema.safeParse(input).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(schema)?.id).toBe(id);
  });
});

describe('agentSessionSchema', () => {
  const session = { accessToken: 't', tokenType: 'Bearer', expiresIn: 900, refreshToken: `tsr_${'a'.repeat(43)}`, sessionExpiresAt: '2026-06-01T22:00:00.000Z' };

  it('accepts the answer of opening or refreshing a session and strips undeclared keys (no roles, no agent)', () => {
    expect(agentSessionSchema.parse({ ...session, roles: ['x'], agentId: 'a' })).toEqual(session);
  });

  it.each([{ tokenType: 'MAC' }, { expiresIn: 0 }, { refreshToken: undefined }, { sessionExpiresAt: 'tomorrow' }])('rejects %j', (override) => {
    expect(agentSessionSchema.safeParse({ ...session, ...override }).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(agentSessionSchema)?.id).toBe('AgentSession');
  });
});

// ADR-0046 §8: until the panel's subdomain names it, a sign-in may name its organization by slug. Optional: single mode signs in to the default one without it.
describe.each([
  ['exchangeTokenRequestSchema', exchangeTokenRequestSchema],
  ['openSessionRequestSchema', openSessionRequestSchema],
] as const)('the organization a sign-in names (%s)', (_, schema) => {
  it('takes an optional slug of the organization', () => {
    expect(schema.parse({ subjectToken: 'a.b.c', tenant: 'acme' })).toEqual({ subjectToken: 'a.b.c', tenant: 'acme' });
    expect(schema.parse({ subjectToken: 'a.b.c' })).toEqual({ subjectToken: 'a.b.c' });
  });

  it.each([{ tenant: '' }, { tenant: 1 }, { tenant: 'x'.repeat(64) }])('rejects %j: never a value that no organization could have', (extra) => {
    expect(schema.safeParse({ subjectToken: 'a.b.c', ...extra }).success).toBe(false);
  });
});

// ADR-0069 §6: a sign-in may start with an agent invitation (a 256-bit base64url value, 43 characters), never together with a setup code.
describe('startOidcSignInRequestSchema', () => {
  const start = { provider: 'acme-entra', redirectUri: 'https://acme.desk.example.com/auth/callback' };
  const INVITATION = 'Zm9vYmFyYmF6cXV4cXV1eGNvcmdlZ3JhdWx0Z2FycGx5';

  it('accepts a start with an invitation, or with a setup code', () => {
    expect(startOidcSignInRequestSchema.parse({ ...start, invitation: INVITATION })).toEqual({ ...start, invitation: INVITATION });
    expect(startOidcSignInRequestSchema.parse({ ...start, setupCode: 'ABCD-EFGH' })).toEqual({ ...start, setupCode: 'ABCD-EFGH' });
  });

  it.each(['', 'x'.repeat(42), 'x'.repeat(129)])('rejects an invitation of %s characters', (invitation) => {
    expect(startOidcSignInRequestSchema.safeParse({ ...start, invitation }).success).toBe(false);
  });

  it('takes the account chooser as a yes or no only (T4): never a prompt value of its own', () => {
    expect(startOidcSignInRequestSchema.parse({ ...start, selectAccount: true })).toEqual({ ...start, selectAccount: true });
    expect(startOidcSignInRequestSchema.parse(start)).toEqual(start);
    for (const selectAccount of ['select_account', 'login', 1, null]) expect(startOidcSignInRequestSchema.safeParse({ ...start, selectAccount }).success).toBe(false);
    expect(startOidcSignInRequestSchema.parse({ ...start, prompt: 'none' })).toEqual(start); // an unknown field is dropped, as before
  });

  it('rejects a setup code and an invitation together, on the invitation field', () => {
    const parsed = startOidcSignInRequestSchema.safeParse({ ...start, setupCode: 'ABCD-EFGH', invitation: INVITATION });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([['invitation']]);
  });
});
