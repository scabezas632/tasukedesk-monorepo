import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { accessTokenSchema, exchangeTokenRequestSchema } from '../index.js';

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
