import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { agentListSchema, agentSchema, listAgentsQuerySchema } from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

const anAgent = {
  id: ID,
  displayName: 'Ada Lovelace',
  active: true,
  platformAdmin: false,
  memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }],
  identities: [{ provider: 'google' }],
};

describe('agentSchema (what a platform admin reads of an agent)', () => {
  it('accepts an agent with its roles and the providers it is linked at', () => {
    expect(agentSchema.parse(anAgent)).toEqual(anAgent);
    expect(agentSchema.parse({ ...anAgent, memberships: [], identities: [] }).memberships).toEqual([]);
  });

  // A response schema is an allowlist (golden rule 7): the e-mail and the subject at a provider never leave, even if a use case handed them over by mistake.
  it('strips what it does not declare: the e-mail, and the subject at a provider', () => {
    const parsed = agentSchema.parse({ ...anAgent, email: 'ada@example.test', identities: [{ provider: 'google', subject: 'subject-123' }] });
    expect(JSON.stringify(parsed)).not.toMatch(/ada@example|subject-123/);
    expect(parsed.identities).toEqual([{ provider: 'google' }]);
  });

  it.each([
    ['an id that is not a UUID', { id: 'ada' }],
    ['a role that does not exist', { memberships: [{ productId: PRODUCT, role: 'OWNER' }] }],
    ['a product that is not a UUID', { memberships: [{ productId: 'ibu', role: 'AGENT' }] }],
    ['a platform mark that is not a flag', { platformAdmin: 'yes' }],
  ])('refuses %s', (_, change) => {
    expect(agentSchema.safeParse({ ...anAgent, ...change }).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(agentSchema)?.id).toBe('Agent');
  });
});

describe('agentListSchema (one page of GET /v1/agents)', () => {
  it('is the agents and where the next page begins, null on the last', () => {
    expect(agentListSchema.parse({ items: [anAgent], nextCursor: 'abc' })).toEqual({ items: [anAgent], nextCursor: 'abc' });
    expect(agentListSchema.parse({ items: [], nextCursor: null }).nextCursor).toBeNull();
    expect(agentListSchema.safeParse({ items: [] }).success).toBe(false); // the cursor is always said, null or not
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(agentListSchema)?.id).toBe('AgentList');
  });
});

describe('listAgentsQuerySchema (the product filter and the page)', () => {
  it('takes a product, a limit of 1 to 100 (a query string is text) and a cursor, all optional', () => {
    expect(listAgentsQuerySchema.parse({})).toEqual({});
    expect(listAgentsQuerySchema.parse({ productId: PRODUCT, limit: '25', cursor: 'abc' })).toEqual({ productId: PRODUCT, limit: 25, cursor: 'abc' });
  });

  it.each([
    ['a limit of zero', { limit: '0' }],
    ['a limit over 100', { limit: '101' }],
    ['a limit that is not a number', { limit: 'many' }],
    ['a product that is not a UUID', { productId: 'ibu' }],
    ['an empty cursor', { cursor: '' }],
    ['a cursor over 200 characters', { cursor: 'x'.repeat(201) }],
    ['a parameter nobody declared', { sort: 'asc' }],
    ['a filter of the tickets list', { statusCategory: 'OPEN' }],
  ])('refuses %s: it is strict, a parameter nobody declared is not ignored', (_, query) => {
    expect(listAgentsQuerySchema.safeParse(query).success).toBe(false);
  });
});
