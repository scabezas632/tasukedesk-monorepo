import { describe, expect, it } from 'vitest';
import {
  adminPersonalAccessTokenListSchema,
  configurePersonalAccessTokensSettingRequestSchema,
  createPersonalAccessTokenRequestSchema,
  listMyPersonalAccessTokensQuerySchema,
  listPersonalAccessTokensQuerySchema,
  myPersonalAccessTokenListSchema,
  personalAccessTokenCreatedSchema,
  personalAccessTokensSettingSchema,
} from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000a1';
const AGENT = '00000000-0000-7000-8000-0000000000a2';
const row = { id: ID, name: 'ci', prefix: '0123456789abcdef', createdAt: '2026-12-02T10:00:00.000Z', expiresAt: null, lastUsedAt: null, revokedAt: null };

// ADR-0131 §8: the contract of the personal access tokens. A response schema is an allowlist: the secret and its hash are not declared, so they never leave.
describe('createPersonalAccessTokenRequestSchema', () => {
  it('trims the name, and takes 30, 90, 365 days, null (no expiry) or nothing (the default, decided by the use case)', () => {
    expect(createPersonalAccessTokenRequestSchema.parse({ name: '  ci  ' })).toEqual({ name: 'ci' });
    for (const expiresInDays of [30, 90, 365, null]) expect(createPersonalAccessTokenRequestSchema.parse({ name: 'ci', expiresInDays })).toEqual({ name: 'ci', expiresInDays });
  });

  it('refuses an empty or too long name, any other lifetime and anything else riding along', () => {
    for (const body of [{ name: '   ' }, { name: 'x'.repeat(101) }, { name: 'ci', expiresInDays: 7 }, { name: 'ci', expiresInDays: '30' }, { name: 'ci', prefix: 'tsp_x' }, {}]) {
      expect(createPersonalAccessTokenRequestSchema.safeParse(body).success).toBe(false);
    }
    expect(createPersonalAccessTokenRequestSchema.safeParse({ name: 'x'.repeat(100) }).success).toBe(true);
  });
});

describe('what the answers carry', () => {
  it('answers the creation with the id, the plaintext token, its prefix and its expiry', () => {
    const created = { id: ID, token: `tsp_0123456789abcdef_${'a'.repeat(43)}`, prefix: '0123456789abcdef', expiresAt: null };
    expect(personalAccessTokenCreatedSchema.parse(created)).toEqual(created);
    expect(personalAccessTokenCreatedSchema.parse({ ...created, expiresAt: '2027-03-02T10:00:00.000Z' }).expiresAt).toBe('2027-03-02T10:00:00.000Z');
  });

  it('lists the own tokens with whether the organization allows tokens, never a secret, a hash or the owner', () => {
    const page = { enabled: false, items: [{ ...row, secretHash: 'f'.repeat(64), token: 'tsp_x', agentId: AGENT }], nextCursor: null };
    const parsed = myPersonalAccessTokenListSchema.parse(page);
    expect(parsed).toEqual({ enabled: false, items: [row], nextCursor: null });
    expect(JSON.stringify(parsed)).not.toMatch(/secret|hash|token/);
  });

  it('lists every token of the organization with its owner, and still no secret', () => {
    const parsed = adminPersonalAccessTokenListSchema.parse({ items: [{ ...row, agentId: AGENT, secretHash: 'f'.repeat(64) }], nextCursor: 'abc' });
    expect(parsed).toEqual({ items: [{ ...row, agentId: AGENT }], nextCursor: 'abc' });
    expect(adminPersonalAccessTokenListSchema.safeParse({ items: [row], nextCursor: null }).success).toBe(false); // the owner is part of the row
  });
});

describe('the queries and the switch', () => {
  it('pages the own list, and the admin list can narrow to an agent (a canonical id)', () => {
    expect(listMyPersonalAccessTokensQuerySchema.parse({ limit: '10', cursor: 'c' })).toEqual({ limit: 10, cursor: 'c' });
    expect(listPersonalAccessTokensQuerySchema.parse({ agentId: AGENT, limit: '5' })).toEqual({ agentId: AGENT, limit: 5 });
    expect(listPersonalAccessTokensQuerySchema.safeParse({ agentId: 'not-an-id' }).success).toBe(false);
    expect(listMyPersonalAccessTokensQuerySchema.safeParse({ agentId: AGENT }).success).toBe(false); // an agent only ever lists its own
  });

  it('reads the switch with its last change (null: never set) and changes it with a boolean and nothing else', () => {
    expect(personalAccessTokensSettingSchema.parse({ enabled: false, updatedAt: null })).toEqual({ enabled: false, updatedAt: null });
    expect(configurePersonalAccessTokensSettingRequestSchema.parse({ enabled: true })).toEqual({ enabled: true });
    expect(configurePersonalAccessTokensSettingRequestSchema.safeParse({ enabled: 'yes' }).success).toBe(false);
    expect(configurePersonalAccessTokensSettingRequestSchema.safeParse({ enabled: true, extra: 1 }).success).toBe(false);
  });
});
