import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { agentCreatedSchema, agentListSchema, agentSchema, grantProductRoleRequestSchema, linkIdentityRequestSchema, listAgentsQuerySchema, registerAgentRequestSchema } from '../index.js';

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

describe('registerAgentRequestSchema (POST /v1/agents: a platform admin creates an agent, ADR-0017)', () => {
  it('takes a name and, when there is one, an address; the name is trimmed as the domain keeps it', () => {
    expect(registerAgentRequestSchema.parse({ displayName: 'Ada Lovelace' })).toEqual({ displayName: 'Ada Lovelace' });
    expect(registerAgentRequestSchema.parse({ displayName: '  Ada  ', email: 'ada@example.test' })).toEqual({ displayName: 'Ada', email: 'ada@example.test' });
  });

  // STRICT: the platform mark, the roles and the identities are NOT part of registering (ADR-0017: only the deployment seed creates a platform admin; a role is
  // granted afterwards, by a use case that bans self-grants), so a key that is not declared is refused instead of being quietly ignored.
  it.each([
    ['the platform mark', { platformAdmin: true }],
    ['a role', { role: 'PRODUCT_ADMIN' }],
    ['memberships', { memberships: [] }],
    ['an identity', { identities: [] }],
    ['an unknown key', { name: 'Ada' }],
  ])('refuses a body that carries %s', (_, extra) => {
    expect(registerAgentRequestSchema.safeParse({ displayName: 'Ada', ...extra }).success).toBe(false);
  });

  it.each([
    ['no name', {}],
    ['a blank name', { displayName: '   ' }],
    ['a name over 255 characters', { displayName: 'x'.repeat(256) }],
    ['a name that is not text', { displayName: 42 }],
    ['an address over 255 characters', { displayName: 'Ada', email: `${'a'.repeat(250)}@b.test` }],
    ['an address that is not text', { displayName: 'Ada', email: 1 }],
  ])('refuses %s', (_, body) => {
    expect(registerAgentRequestSchema.safeParse(body).success).toBe(false);
  });

  it('checks only the length of the address: what an address is belongs to the domain, which answers INVALID_AGENT_DATA', () => {
    expect(registerAgentRequestSchema.safeParse({ displayName: 'Ada', email: 'not an address' }).success).toBe(true);
  });
});

describe('agentCreatedSchema (what registering answers)', () => {
  it('is the id of the agent and nothing else: not the e-mail it was given', () => {
    expect(agentCreatedSchema.parse({ id: ID, email: 'ada@example.test', displayName: 'Ada' })).toEqual({ id: ID });
    expect(z.globalRegistry.get(agentCreatedSchema)?.id).toBe('AgentCreated');
  });
});

describe('linkIdentityRequestSchema (POST /v1/agents/:id/identities: who the agent is at an identity provider)', () => {
  it('takes the provider and the subject at it, which the schema does not trim: the domain keeps them as they are', () => {
    expect(linkIdentityRequestSchema.parse({ provider: 'google', subject: 'user-17' })).toEqual({ provider: 'google', subject: 'user-17' });
    expect(linkIdentityRequestSchema.parse({ provider: 'google', subject: ' user-17 ' }).subject).toBe(' user-17 ');
  });

  it.each([
    ['no provider', { subject: 's' }],
    ['no subject', { provider: 'google' }],
    ['an empty subject', { provider: 'google', subject: '' }],
    ['a subject over 255 characters', { provider: 'google', subject: 'x'.repeat(256) }],
    ['a provider over 32 characters', { provider: 'p'.repeat(33), subject: 's' }],
    ['an unknown key (an e-mail to match the identity by)', { provider: 'google', subject: 's', email: 'ada@example.test' }],
  ])('refuses %s', (_, body) => {
    expect(linkIdentityRequestSchema.safeParse(body).success).toBe(false);
  });
});

describe('grantProductRoleRequestSchema (PUT /v1/agents/:id/roles/:productId: the role the agent holds in the product, ADR-0017)', () => {
  it.each(['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'])('takes %s', (role) => {
    expect(grantProductRoleRequestSchema.parse({ role })).toEqual({ role });
  });

  it.each([
    ['no role', {}],
    ['a role that does not exist', { role: 'OWNER' }],
    ['the platform admin mark, which is not a product role', { role: 'PLATFORM_ADMIN' }],
    ['a role in lower case', { role: 'agent' }],
    ['another key next to the role (the product is the path\'s)', { role: 'AGENT', productId: PRODUCT }],
  ])('refuses %s: it is strict, and the platform mark has its own route', (_, body) => {
    expect(grantProductRoleRequestSchema.safeParse(body).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(grantProductRoleRequestSchema)?.id).toBe('GrantProductRoleRequest');
  });
});
