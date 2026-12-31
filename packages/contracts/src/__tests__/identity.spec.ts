import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  agentCreatedSchema,
  agentInvitationIssuedSchema,
  issueAgentInvitationRequestSchema,
  agentListSchema,
  agentProfileIdentitySchema,
  agentSchema,
  apiKeyCreatedSchema,
  apiKeyListSchema,
  apiKeySchema,
  createApiKeyRequestSchema,
  grantProductRoleRequestSchema,
  linkIdentityRequestSchema,
  listAgentsQuerySchema,
  listApiKeysQuerySchema,
  listProductAgentsQuerySchema,
  meSchema,
  meTenantSchema,
  productAgentListSchema,
  productAgentSchema,
  registerAgentRequestSchema,
  searchAgentsRequestSchema,
} from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

const anAgent = {
  id: ID,
  displayName: 'Ada Lovelace',
  active: true,
  platformAdmin: false,
  bulletinPublisher: false,
  memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }],
  identities: [{ provider: 'google' }],
  invitation: null,
};

// ADR-0069 §11: the agent read says when its live invitation expires; the link value is answered once, by the issue, and never read again.
describe('agent invitations', () => {
  const EXPIRES = '2026-01-04T00:00:00.000Z';

  it('reads the live invitation of an agent as its expiry only, never a value', () => {
    expect(agentSchema.parse({ ...anAgent, invitation: { expiresAt: EXPIRES } }).invitation).toEqual({ expiresAt: EXPIRES });
    expect(JSON.stringify(agentSchema.parse({ ...anAgent, invitation: { expiresAt: EXPIRES, invitation: 'secret-value', digest: 'abc' } }))).not.toMatch(/secret-value|digest/);
    expect(agentSchema.safeParse({ ...anAgent, invitation: undefined }).success).toBe(false);
  });

  it('issues for a provider named by its slug, and nothing else', () => {
    expect(issueAgentInvitationRequestSchema.parse({ provider: 'google' })).toEqual({ provider: 'google' });
    expect(issueAgentInvitationRequestSchema.safeParse({ provider: 'google', agentId: ID }).success).toBe(false);
    expect(issueAgentInvitationRequestSchema.safeParse({ provider: '' }).success).toBe(false);
    expect(issueAgentInvitationRequestSchema.safeParse({ provider: 'x'.repeat(33) }).success).toBe(false);
  });

  it('answers the issued value once, with when it expires', () => {
    const issued = { invitation: 'Zm9vYmFyYmF6cXV4cXV1eGNvcmdlZ3JhdWx0Z2FycGx5', expiresAt: EXPIRES };
    expect(agentInvitationIssuedSchema.parse(issued)).toEqual(issued);
    expect(z.globalRegistry.get(agentInvitationIssuedSchema)?.id).toBe('AgentInvitationIssued');
    expect(z.globalRegistry.get(issueAgentInvitationRequestSchema)?.id).toBe('IssueAgentInvitationRequest');
  });
});

// ADR-0102 §4.2: when each linked identity last signed in. Always answered by the API; an answer of an API from before it still parses (the panel shows it as unknown).
describe('agentProfileIdentitySchema (a linked identity on the own profile)', () => {
  const identity = { provider: 'google', providerDisplayName: 'Google', kind: 'GOOGLE', accountManagementUrl: null, current: false };

  it('reads the last sign-in as an instant or null, and an answer without it', () => {
    expect(agentProfileIdentitySchema.parse({ ...identity, lastSignInAt: '2026-11-07T10:00:00.000Z' }).lastSignInAt).toBe('2026-11-07T10:00:00.000Z');
    expect(agentProfileIdentitySchema.parse({ ...identity, lastSignInAt: null }).lastSignInAt).toBeNull();
    expect(agentProfileIdentitySchema.parse(identity).lastSignInAt).toBeUndefined();
    expect(agentProfileIdentitySchema.safeParse({ ...identity, lastSignInAt: 'yesterday' }).success).toBe(false);
  });

  it('never carries the subject of the identity', () => {
    expect(JSON.stringify(agentProfileIdentitySchema.parse({ ...identity, lastSignInAt: null, subject: 'subject-canary' }))).not.toContain('subject-canary');
  });
});

describe('agentSchema (what a platform admin reads of an agent)', () => {
  it('accepts an agent with its roles and the providers it is linked at', () => {
    expect(agentSchema.parse(anAgent)).toEqual(anAgent);
    expect(agentSchema.parse({ ...anAgent, memberships: [], identities: [] }).memberships).toEqual([]);
  });

  it('accepts the read-only role VIEWER in a membership (ADR-0121)', () => {
    expect(agentSchema.parse({ ...anAgent, memberships: [{ productId: PRODUCT, role: 'VIEWER' }] }).memberships).toEqual([{ productId: PRODUCT, role: 'VIEWER' }]);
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
  it.each(['VIEWER', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'])('takes %s', (role) => {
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

const WHEN = '2026-06-01T12:00:00.000Z';
const aKey = {
  id: ID,
  productId: PRODUCT,
  label: 'iBuilder backoffice',
  scopes: ['tickets:read', 'analytics:read'],
  prefix: '0123456789abcdef',
  createdBy: '00000000-0000-7000-8000-00000000ad01',
  createdAt: WHEN,
  lastUsedAt: null,
  revokedAt: null,
};

describe('apiKeySchema (what a platform admin reads of an API key, golden rule 10)', () => {
  it('accepts a key with its scopes, the prefix that identifies it and when it was last used and revoked', () => {
    expect(apiKeySchema.parse(aKey)).toEqual(aKey);
    expect(apiKeySchema.parse({ ...aKey, lastUsedAt: WHEN, revokedAt: WHEN })).toMatchObject({ lastUsedAt: WHEN, revokedAt: WHEN });
  });

  // A response schema is an allowlist: the secret, its hash and the plaintext key are not declared, so they never leave, whatever a use case hands over.
  it('strips what it does not declare: the hash of the secret, the secret and the plaintext key', () => {
    const parsed = apiKeySchema.parse({ ...aKey, secretHash: 'ab'.repeat(32), secret: 'S3CRET', key: 'tsk_0123456789abcdef_S3CRET' });
    expect(Object.keys(parsed).sort()).toEqual(['createdAt', 'createdBy', 'id', 'label', 'lastUsedAt', 'prefix', 'productId', 'revokedAt', 'scopes']);
    expect(JSON.stringify(parsed)).not.toMatch(/S3CRET|abab/);
  });

  it.each([
    ['a scope that does not exist', { scopes: ['tickets:delete'] }],
    ['an id that is not a UUID', { id: 'key-1' }],
    ['a date that is not an instant', { createdAt: 'yesterday' }],
    ['a last use that is not an instant or null', { lastUsedAt: 'never' }],
  ])('refuses %s', (_, change) => {
    expect(apiKeySchema.safeParse({ ...aKey, ...change }).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation, and so does the page', () => {
    expect(z.globalRegistry.get(apiKeySchema)?.id).toBe('ApiKey');
    expect(z.globalRegistry.get(apiKeyListSchema)?.id).toBe('ApiKeyList');
    expect(apiKeyListSchema.parse({ items: [aKey], nextCursor: null })).toEqual({ items: [aKey], nextCursor: null });
  });
});

describe('listApiKeysQuerySchema (the product filter and the page)', () => {
  it('takes a product, a limit of 1 to 100 and a cursor, all optional', () => {
    expect(listApiKeysQuerySchema.parse({ productId: PRODUCT, limit: '25', cursor: 'abc' })).toEqual({ productId: PRODUCT, limit: 25, cursor: 'abc' });
  });

  it.each([['a limit over 100', { limit: '101' }], ['a product that is not a UUID', { productId: 'ibu' }], ['a parameter nobody declared', { scope: 'tickets:read' }]])('refuses %s', (_, query) => {
    expect(listApiKeysQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe('createApiKeyRequestSchema (POST /v1/api-keys: a key of one product with scopes from the closed catalog, ADR-0016)', () => {
  const request = { productId: PRODUCT, label: 'iBuilder backoffice', scopes: ['tickets:read'] };

  it('takes the product, a label and one to three scopes of the catalog; the label is trimmed as the domain keeps it', () => {
    expect(createApiKeyRequestSchema.parse(request)).toEqual(request);
    expect(createApiKeyRequestSchema.parse({ ...request, label: '  Backoffice  ', scopes: ['tickets:create', 'tickets:read', 'analytics:read'] }).label).toBe('Backoffice');
  });

  // STRICT: what the key looks like is the system's (its prefix and its secret come from the generator), so a client cannot choose it, and nothing else rides along.
  it.each([
    ['no scopes', { scopes: [] }],
    ['a scope that is not in the catalog', { scopes: ['tickets:delete'] }],
    ['a scope in upper case', { scopes: ['TICKETS:READ'] }],
    ['more scopes than there are', { scopes: ['tickets:create', 'tickets:read', 'analytics:read', 'tickets:read'] }],
    ['a scope twice', { scopes: ['tickets:read', 'tickets:read'] }],
    ['a blank label', { label: '   ' }],
    ['a label over 100 characters', { label: 'x'.repeat(101) }],
    ['a product that is not a UUID', { productId: 'ibu' }],
    ['a prefix of one\'s choosing', { prefix: '0123456789abcdef' }],
    ['a secret of one\'s choosing', { secret: 'chosen' }],
    ['an expiry (not part of a key: it is revoked, never edited)', { expiresAt: WHEN }],
  ])('refuses %s', (_, change) => {
    expect(createApiKeyRequestSchema.safeParse({ ...request, ...change }).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(createApiKeyRequestSchema)?.id).toBe('CreateApiKeyRequest');
  });
});

describe('apiKeyCreatedSchema (what creating a key answers: the ONLY time its plaintext exists)', () => {
  it('is the id and the plaintext key, and strips whatever else a use case hands over', () => {
    const created = { id: ID, key: 'tsk_0123456789abcdef_S3CRETvalue' };
    expect(apiKeyCreatedSchema.parse({ ...created, secretHash: 'ab'.repeat(32), label: 'x' })).toEqual(created);
    expect(z.globalRegistry.get(apiKeyCreatedSchema)?.id).toBe('ApiKeyCreated');
  });
});

describe('meSchema (GET /v1/me: who is calling, told by kind)', () => {
  const tenant = { id: PRODUCT, slug: 'acme', name: 'Acme Corp' };
  const agent = { kind: 'AGENT', id: ID, displayName: 'Ada Lovelace', platformAdmin: false, bulletinPublisher: false, active: true, memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }], teamIds: [PRODUCT], tenant };
  const contact = { kind: 'CONTACT', id: ID, displayName: 'Jane Doe', productId: PRODUCT };

  it('is the agent with its roles and teams, or the customer with the product of their token', () => {
    expect(meSchema.parse(agent)).toEqual(agent);
    expect(meSchema.parse(contact)).toEqual(contact);
  });

  // A response schema is an allowlist (golden rule 7): the e-mail of either kind of caller is not declared, so it never leaves, whatever a use case hands over.
  it('strips what it does not declare: no e-mail of an agent, no e-mail or company of a customer', () => {
    expect(JSON.stringify(meSchema.parse({ ...agent, email: 'ada@example.test' }))).not.toContain('ada@example');
    expect(meSchema.parse({ ...contact, email: 'jane@acme.example.com', companyId: PRODUCT, companyScope: true })).toEqual(contact);
  });

  it('tells the two apart by kind: a customer has no roles, and an agent has no product of its own', () => {
    expect(meSchema.safeParse({ ...contact, kind: 'SERVICE' }).success).toBe(false);
    expect(meSchema.safeParse({ kind: 'AGENT', id: ID, displayName: 'Ada' }).success).toBe(false); // an agent says its roles, even when there are none
    expect(meSchema.safeParse({ ...agent, memberships: [{ productId: PRODUCT, role: 'OWNER' }] }).success).toBe(false);
    expect(meSchema.safeParse({ ...contact, productId: 'ibu' }).success).toBe(false);
  });

  // ADR-0116 §9: a customer of a group's widget is told the group of their token in place of a product; a product's customer keeps the shape of before.
  it('is the customer of a group with the group of their token, never a product, and nothing it does not declare', () => {
    const ofGroup = { kind: 'CONTACT', id: ID, displayName: 'Jane Doe', groupId: PRODUCT };
    expect(meSchema.parse(ofGroup)).toEqual(ofGroup);
    expect(meSchema.parse({ ...ofGroup, memberProductIds: [ID], email: 'jane@acme.example.com' })).toEqual(ofGroup);
    expect(meSchema.parse(contact)).toEqual(contact); // a product's customer is read as before, without a group
    expect(meSchema.safeParse({ ...ofGroup, groupId: 'portal' }).success).toBe(false);
    expect(meSchema.safeParse({ kind: 'CONTACT', id: ID, displayName: 'Jane Doe' }).success).toBe(false); // a customer says the product or the group of their token
  });

  // Q7 (ADR-0030): an agent is told its organization; a customer never is, whatever a use case hands over.
  it('tells an agent its organization (id, slug, name) and strips it from a customer', () => {
    const withoutTenant = Object.fromEntries(Object.entries(agent).filter(([key]) => key !== 'tenant'));
    expect(meSchema.safeParse(withoutTenant).success).toBe(false);
    expect(meSchema.safeParse({ ...agent, tenant: { ...tenant, id: 'acme' } }).success).toBe(false);
    expect(meSchema.parse({ ...contact, tenant })).toEqual(contact);
    // ADR-0185 §3: the Tasu of the organization, which its panel shows
    const inConstruction = { ...agent, tenant: { ...tenant, tasuCategory: 'construction' } };
    expect(meSchema.parse(inConstruction)).toEqual(inConstruction);
    expect(z.globalRegistry.get(meTenantSchema)?.id).toBe('MeTenant');
  });

  it('is named, with a named component for each kind, for OpenAPI generation', () => {
    expect(z.globalRegistry.get(meSchema)?.id).toBe('Me');
  });
});

// ADR-0038: the directory of the agents of a product, for everybody who works in it. A reduced view on purpose: `agentSchema` carries administration data.
describe('productAgentSchema (what a member of a product reads of the agents of that product)', () => {
  it('is the id, the display name and whether the agent is active, and nothing else', () => {
    const member = { id: ID, displayName: 'Ada Lovelace', active: true };
    expect(productAgentSchema.parse(member)).toEqual(member);
    expect(productAgentSchema.parse({ ...member, active: false }).active).toBe(false);
  });

  it('strips everything an administrator reads: roles, the platform mark, identities, and the e-mail', () => {
    const parsed = productAgentSchema.parse({ ...anAgent, email: 'ada@example.test', identities: [{ provider: 'google', subject: 'subject-123' }] });
    expect(parsed).toEqual({ id: ID, displayName: 'Ada Lovelace', active: true });
    expect(JSON.stringify(parsed)).not.toMatch(/ada@example|subject-123|google|SUPERVISOR|platformAdmin/);
  });

  it.each([
    ['an id that is not a UUID', { id: 'ada' }],
    ['a name that is not text', { displayName: 3 }],
    ['an active mark that is not a flag', { active: 'yes' }],
  ])('refuses %s', (_, change) => {
    expect(productAgentSchema.safeParse({ id: ID, displayName: 'Ada', active: true, ...change }).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(productAgentSchema)?.id).toBe('ProductAgent');
    expect(z.globalRegistry.get(productAgentListSchema)?.id).toBe('ProductAgentList');
  });
});

describe('productAgentListSchema and listProductAgentsQuerySchema (one page of GET /v1/products/:productId/agents)', () => {
  it('is the agents and where the next page begins, null on the last', () => {
    const member = { id: ID, displayName: 'Ada Lovelace', active: true };
    expect(productAgentListSchema.parse({ items: [member], nextCursor: 'abc' })).toEqual({ items: [member], nextCursor: 'abc' });
    expect(productAgentListSchema.safeParse({ items: [] }).success).toBe(false);
  });

  it('takes only a limit and a cursor: the product is the path\'s, and a parameter nobody declared is refused', () => {
    expect(listProductAgentsQuerySchema.parse({ limit: '10', cursor: 'abc' })).toEqual({ limit: 10, cursor: 'abc' });
    expect(listProductAgentsQuerySchema.parse({})).toEqual({});
    expect(listProductAgentsQuerySchema.safeParse({ productId: PRODUCT }).success).toBe(false);
    expect(listProductAgentsQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(listProductAgentsQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
  });
});

// `POST /v1/agents/search` (ADR-0170 §9): a read whose text travels in the body, never in the URL.
describe('searchAgentsRequestSchema', () => {
  it('takes a text, an application, a product and a page, each optional, and trims the text', () => {
    expect(searchAgentsRequestSchema.parse({})).toEqual({});
    expect(searchAgentsRequestSchema.parse({ q: '  Ana ', application: 'KNOWLEDGE', productId: PRODUCT, limit: 100, cursor: 'abc' })).toEqual({ q: 'Ana', application: 'KNOWLEDGE', productId: PRODUCT, limit: 100, cursor: 'abc' });
  });

  it.each([{ q: '' }, { q: '   ' }, { q: 'a'.repeat(101) }, { application: 'ALL' }, { productId: 'x' }, { limit: 0 }, { limit: 101 }, { cursor: '' }, { name: 'Ana' }])('refuses %j', (body) => {
    expect(searchAgentsRequestSchema.safeParse(body).success).toBe(false);
  });
});

describe('the privacy permission on the wire (ADR-0191 §2)', () => {
  it('is told of an agent', () => {
    expect(agentSchema.parse({ ...anAgent, privacyOfficer: true }).privacyOfficer).toBe(true);
  });
});

describe('the role Publicador on the wire (ADR-0173 §9)', () => {
  it('is told of an agent and of who is calling, and what a client wrote before it still reads', () => {
    expect(agentSchema.parse({ ...anAgent, bulletinPublisher: true }).bulletinPublisher).toBe(true);
    // Optional for the clients written before it, as the roles in Dojo are.
    expect(agentSchema.safeParse({ ...anAgent, bulletinPublisher: undefined }).success).toBe(true);
    expect(agentSchema.safeParse({ ...anAgent, bulletinPublisher: 'yes' }).success).toBe(false);
    const me = { kind: 'AGENT', id: ID, displayName: 'Ada', platformAdmin: false, active: true, memberships: [], teamIds: [], tenant: { id: PRODUCT, slug: 'acme', name: 'Acme Corp' } };
    expect(meSchema.parse({ ...me, bulletinPublisher: true })).toMatchObject({ bulletinPublisher: true });
    expect(meSchema.safeParse(me).success).toBe(true);
  });

  it('is an application the listing and the search filter by', () => {
    expect(listAgentsQuerySchema.parse({ application: 'BULLETINS' })).toEqual({ application: 'BULLETINS' });
    expect(searchAgentsRequestSchema.parse({ application: 'BULLETINS' })).toEqual({ application: 'BULLETINS' });
    expect(listAgentsQuerySchema.safeParse({ application: 'SHIRASE' }).success).toBe(false);
  });
});
