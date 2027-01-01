import { describe, expect, it } from 'vitest';
import { identityEventSchemas } from '../index.js';

const AGENT = '00000000-0000-7000-8000-0000000000a1';

/**
 * The payload contracts of the events the token exchange records (ADR-0016, ADR-0021). They are STRICT, so a key that is not declared (a token, the subject at a provider, an
 * e-mail, a name, a claim) makes the outbox mapper refuse the event: personal data cannot be recorded (golden rule 7).
 */
describe('identity.token-exchanged (an active agent was let in)', () => {
  const schema = identityEventSchemas['identity.token-exchanged'];

  it('is the agent and the provider it came through', () => {
    expect(schema.parse({ agentId: AGENT, provider: 'google' })).toEqual({ agentId: AGENT, provider: 'google' });
  });

  it.each([
    ['a token', { token: 'a.b.c' }],
    ['the subject at the provider', { subject: 'user-17' }],
    ['an e-mail', { email: 'ada@example.test' }],
    ['a claim', { claims: { name: 'Ada' } }],
  ])('refuses %s: the keys are exactly the ones it declares', (_, extra) => {
    expect(schema.safeParse({ agentId: AGENT, provider: 'google', ...extra }).success).toBe(false);
  });

  it.each([
    ['an agent that is not an id', { agentId: 'ada', provider: 'google' }],
    ['a provider that is not a slug (it could be a name or an address)', { agentId: AGENT, provider: 'Ada Lovelace' }],
    ['no provider', { agentId: AGENT }],
  ])('refuses %s', (_, payload) => {
    expect(schema.safeParse(payload).success).toBe(false);
  });
});

// A verified identity that no active agent holds is logged (a provider and a constant reason), never audited: the provider's accounts are not Tasuke's, so a row per
// attempt would let any ordinary account of the provider grow the outbox and the audit trail (ADR-0021). The event type does not exist.
describe('identity.token-exchange-rejected', () => {
  it('is not an event: a refused exchange is logged, not audited', () => {
    expect(Object.keys(identityEventSchemas)).not.toContain('identity.token-exchange-rejected');
    expect(Object.keys(identityEventSchemas)).toContain('identity.token-exchanged');
  });
});

const SESSION = '00000000-0000-7000-8000-0000000000b1';

/**
 * The session of the panel BFF (ADR-0040): its start and its end are audited, a refresh is not. Ids, the provider's name and the reason only: never a token, a hash, the subject
 * at the provider or an address.
 */
describe('identity.agent-session-started', () => {
  const schema = identityEventSchemas['identity.agent-session-started'];

  it('is the session, the agent and the provider it came through', () => {
    expect(schema.parse({ sessionId: SESSION, agentId: AGENT, provider: 'google' })).toEqual({ sessionId: SESSION, agentId: AGENT, provider: 'google' });
  });

  it.each([
    ['a refresh token', { refreshToken: 'tsr_x' }],
    ['a hash', { tokenHash: 'a'.repeat(64) }],
    ['the subject at the provider', { subject: 'user-17' }],
    ['an address', { address: '203.0.113.7' }],
  ])('refuses %s', (_, extra) => {
    expect(schema.safeParse({ sessionId: SESSION, agentId: AGENT, provider: 'google', ...extra }).success).toBe(false);
  });

  it.each([
    ['a session that is not an id', { sessionId: 's', agentId: AGENT, provider: 'google' }],
    ['a provider that is not a slug', { sessionId: SESSION, agentId: AGENT, provider: 'Ada Lovelace' }],
    ['no agent', { sessionId: SESSION, provider: 'google' }],
  ])('refuses %s', (_, payload) => {
    expect(schema.safeParse(payload).success).toBe(false);
  });
});

describe('identity.agent-session-revoked', () => {
  const schema = identityEventSchemas['identity.agent-session-revoked'];

  it.each(['LOGOUT', 'AGENT_DEACTIVATED', 'REUSE_DETECTED', 'AGENT_UNAVAILABLE'])('accepts the reason %s', (reason) => {
    expect(schema.parse({ sessionId: SESSION, agentId: AGENT, reason })).toEqual({ sessionId: SESSION, agentId: AGENT, reason });
  });

  it.each([
    ['a reason outside the closed set', { sessionId: SESSION, agentId: AGENT, reason: 'because I said so' }],
    ['a refresh token', { sessionId: SESSION, agentId: AGENT, reason: 'LOGOUT', refreshToken: 'tsr_x' }],
    ['no reason', { sessionId: SESSION, agentId: AGENT }],
  ])('refuses %s', (_, payload) => {
    expect(schema.safeParse(payload).success).toBe(false);
  });

  it('has no event for a refresh or for an expiry: they are not audited', () => {
    expect(Object.keys(identityEventSchemas).filter((type) => /session/.test(type)).sort()).toEqual(['identity.agent-session-revoked', 'identity.agent-session-started']);
  });
});

const PROVIDER_ID = '00000000-0000-7000-8000-0000000000c1';

/** The agent identity providers of an organization (ADR-0046 §11): every change is audited with the id, the slug and facts. Never a URL, a secret or a person. */
describe('identity.identity-provider-* (the providers of an organization)', () => {
  it.each([
    ['identity.identity-provider-created', { providerId: PROVIDER_ID, slug: 'acme-sso', kind: 'BRIDGE', managedBy: 'TENANT' }],
    ['identity.identity-provider-created', { providerId: PROVIDER_ID, slug: 'dev-idp', kind: 'BRIDGE', managedBy: 'ENVIRONMENT' }],
    ['identity.identity-provider-updated', { providerId: PROVIDER_ID, slug: 'acme-sso', fields: ['displayName', 'jwksUri'] }],
    ['identity.identity-provider-enabled', { providerId: PROVIDER_ID, slug: 'acme-sso' }],
    ['identity.identity-provider-disabled', { providerId: PROVIDER_ID, slug: 'acme-sso' }],
    ['identity.identity-provider-deleted', { providerId: PROVIDER_ID, slug: 'acme-sso' }],
    ['identity.identity-provider-client-key-added', { providerId: PROVIDER_ID, slug: 'acme-okta', kid: 'Xf3k9_2' }],
    ['identity.identity-provider-client-key-removed', { providerId: PROVIDER_ID, slug: 'acme-okta', kid: 'Xf3k9_2' }],
    ['identity.identity-provider-created', { providerId: PROVIDER_ID, slug: 'google', kind: 'GOOGLE_WORKSPACE', managedBy: 'TENANT' }],
    ['identity.identity-provider-updated', { providerId: PROVIDER_ID, slug: 'acme-okta', fields: ['clientSecret', 'redirectUris', 'jit'] }],
    // ADR-0102 §4.3, §7.1: setting the account management link is recorded as an update of the provider.
    ['identity.identity-provider-updated', { providerId: PROVIDER_ID, slug: 'acme-sso', fields: ['accountManagementUrl'] }],
  ] as const)('%s takes %j', (type, payload) => {
    expect(identityEventSchemas[type].parse(payload)).toEqual(payload);
  });

  it.each([
    ['a url', 'identity.identity-provider-created', { providerId: PROVIDER_ID, slug: 'acme-sso', kind: 'BRIDGE', managedBy: 'TENANT', issuer: 'https://login.acme.example.com' }],
    ['the values of the changed fields', 'identity.identity-provider-updated', { providerId: PROVIDER_ID, slug: 'acme-sso', fields: ['jwksUri'], jwksUri: 'https://x.example.com' }],
    ['a changed field that is a value, not a name', 'identity.identity-provider-updated', { providerId: PROVIDER_ID, slug: 'acme-sso', fields: ['https://x.example.com'] }],
    ['an empty list of changed fields', 'identity.identity-provider-updated', { providerId: PROVIDER_ID, slug: 'acme-sso', fields: [] }],
    ['the value of a new client secret', 'identity.identity-provider-updated', { providerId: PROVIDER_ID, slug: 'acme-sso', fields: ['clientSecret'], clientSecret: 's3cr3t' }],
    ['a kind that does not exist', 'identity.identity-provider-created', { providerId: PROVIDER_ID, slug: 'acme-sso', kind: 'SAML', managedBy: 'TENANT' }],
    ['a slug that is not one', 'identity.identity-provider-deleted', { providerId: PROVIDER_ID, slug: 'Acme SSO' }],
    ['a key of a client key event', 'identity.identity-provider-client-key-added', { providerId: PROVIDER_ID, slug: 'acme-okta', kid: 'k', publicJwk: { n: 'x' } }],
  ] as const)('refuses %s', (_, type, payload) => {
    expect(identityEventSchemas[type].safeParse(payload).success).toBe(false);
  });

  // A rolling deploy or a rollback: an older instance dispatches an update a newer one recorded, naming a field it does not know.
  it('reads an update naming a field a newer release added, dropping that name instead of failing the event', () => {
    const payload = { providerId: PROVIDER_ID, slug: 'acme-sso', fields: ['displayName', 'logoutUrl'] };
    expect(identityEventSchemas['identity.identity-provider-updated'].parse(payload)).toEqual({ ...payload, fields: ['displayName'] });
    expect(identityEventSchemas['identity.identity-provider-updated'].parse({ ...payload, fields: ['logoutUrl'] })).toEqual({ ...payload, fields: [] });
  });

  it('records why a session ended when its provider was disabled (ADR-0046 §12)', () => {
    const payload = { sessionId: SESSION, agentId: AGENT, reason: 'PROVIDER_DISABLED' };
    expect(identityEventSchemas['identity.agent-session-revoked'].parse(payload)).toEqual(payload);
  });
});

describe('identity.agent-provisioned (JIT, ADR-0046 §13)', () => {
  const schema = identityEventSchemas['identity.agent-provisioned'];

  it('is the agent and the provider it was provisioned through', () => {
    expect(schema.parse({ agentId: AGENT, provider: 'acme-entra' })).toEqual({ agentId: AGENT, provider: 'acme-entra' });
  });

  it.each([
    ['the e-mail', { email: 'grace@acme.example.com' }],
    ['the name', { name: 'Grace Hopper' }],
    ['the subject at the provider', { subject: 'user-17' }],
    ['the verified domain', { domain: 'acme.example.com' }],
  ])('refuses %s: nothing of the person', (_, extra) => {
    expect(schema.safeParse({ agentId: AGENT, provider: 'acme-entra', ...extra }).success).toBe(false);
  });
});

const INVITATION = '00000000-0000-7000-8000-0000000000c1';
const ADMIN = '00000000-0000-7000-8000-0000000000d1';

/** ADR-0069 §9: the life of an agent invitation. Ids, the provider's slug, the expiry and a reason only: never the link value, its digest, a subject, an e-mail or a name. */
describe('agent invitation events', () => {
  const issued = identityEventSchemas['identity.agent-invitation-issued'];
  const revoked = identityEventSchemas['identity.agent-invitation-revoked'];
  const redeemed = identityEventSchemas['identity.agent-invitation-redeemed'];
  const anIssue = { agentId: AGENT, invitationId: INVITATION, provider: 'google', expiresAt: '2026-01-04T00:00:00.000Z' };
  const aRedeem = { agentId: AGENT, invitationId: INVITATION, provider: 'google', issuedBy: ADMIN };

  it('accepts what they declare', () => {
    expect(issued.parse(anIssue)).toEqual(anIssue);
    for (const reason of ['REVOKED', 'REPLACED', 'IDENTITY_LINKED', 'AGENT_DEACTIVATED']) expect(revoked.parse({ agentId: AGENT, invitationId: INVITATION, reason }).reason).toBe(reason);
    expect(redeemed.parse(aRedeem)).toEqual(aRedeem);
  });

  it.each([
    ['the link value', { invitation: 'secret' }],
    ['its digest', { digest: 'abc' }],
    ['the subject at the provider', { subject: 'user-17' }],
    ['an e-mail', { email: 'ada@example.test' }],
  ])('refuses %s', (_, extra) => {
    expect(issued.safeParse({ ...anIssue, ...extra }).success).toBe(false);
    expect(revoked.safeParse({ agentId: AGENT, invitationId: INVITATION, reason: 'REVOKED', ...extra }).success).toBe(false);
    expect(redeemed.safeParse({ ...aRedeem, ...extra }).success).toBe(false);
  });

  it('refuses a reason it does not know, an invitation that is not an id and an expiry that is not an instant', () => {
    expect(revoked.safeParse({ agentId: AGENT, invitationId: INVITATION, reason: 'EXPIRED' }).success).toBe(false);
    expect(issued.safeParse({ ...anIssue, invitationId: 'digest-like' }).success).toBe(false);
    expect(issued.safeParse({ ...anIssue, expiresAt: 'in three days' }).success).toBe(false);
  });
});

/** ADR-0102 §7.2: the agent profile. Ids, the provider, the image version and the changed keys only: never the name, the e-mail, the image or a preference value. */
describe('identity.agent-* of the agent profile (ADR-0102)', () => {
  const ADMIN = '00000000-0000-7000-8000-0000000000a2';

  it.each([
    ['identity.agent-avatar-changed', { agentId: AGENT, avatarVersion: 3, source: 'UPLOAD' }],
    ['identity.agent-avatar-changed', { agentId: AGENT, avatarVersion: 4, source: 'PROVIDER', provider: 'acme-sso' }],
    ['identity.agent-avatar-removed', { agentId: AGENT, avatarVersion: 4 }],
    ['identity.agent-avatar-removed', { agentId: AGENT, avatarVersion: 4, reason: 'INAPPROPRIATE', removedBy: ADMIN }],
    ['identity.agent-renamed', { agentId: AGENT, renamedBy: ADMIN }],
    ['identity.agent-renamed', { agentId: AGENT, provider: 'acme-sso' }],
    ['identity.agent-preferences-updated', { agentId: AGENT, keys: ['theme', 'timeZone', 'notifications'] }],
  ] as const)('%s takes %j', (type, payload) => {
    expect(identityEventSchemas[type].parse(payload)).toEqual(payload);
  });

  it.each([
    ['the new name', 'identity.agent-renamed', { agentId: AGENT, renamedBy: ADMIN, displayName: 'Ada Lovelace' }],
    ['no origin', 'identity.agent-renamed', { agentId: AGENT }],
    ['both origins', 'identity.agent-renamed', { agentId: AGENT, renamedBy: ADMIN, provider: 'acme-sso' }],
    ['a free-text removal reason', 'identity.agent-avatar-removed', { agentId: AGENT, avatarVersion: 1, reason: 'Jane said it was rude', removedBy: ADMIN }],
    ['a reason without the admin', 'identity.agent-avatar-removed', { agentId: AGENT, avatarVersion: 1, reason: 'OTHER' }],
    ['a version that is not a positive integer', 'identity.agent-avatar-changed', { agentId: AGENT, avatarVersion: 0, source: 'UPLOAD' }],
    ['an unknown source', 'identity.agent-avatar-changed', { agentId: AGENT, avatarVersion: 1, source: 'URL' }],
    ['a provider picture without the provider', 'identity.agent-avatar-changed', { agentId: AGENT, avatarVersion: 1, source: 'PROVIDER' }],
    ['the image or its URL', 'identity.agent-avatar-changed', { agentId: AGENT, avatarVersion: 1, source: 'PROVIDER', provider: 'acme-sso', url: 'https://x.example.com/p.jpg' }],
    ['a preference value', 'identity.agent-preferences-updated', { agentId: AGENT, keys: ['timeZone'], timeZone: 'America/Santiago' }],
    ['an unknown key name', 'identity.agent-preferences-updated', { agentId: AGENT, keys: ['email'] }],
    ['no changed key', 'identity.agent-preferences-updated', { agentId: AGENT, keys: [] }],
  ] as const)('refuses %s', (_, type, payload) => {
    expect(identityEventSchemas[type].safeParse(payload).success).toBe(false);
  });
});

// ADR-0121: VIEWER, the read-only role, is granted, changed and revoked like any product role, with the same audit.
describe('the product role events carry VIEWER', () => {
  const PRODUCT = '00000000-0000-7000-8000-0000000000b1';

  it('grants, changes and revokes VIEWER', () => {
    expect(identityEventSchemas['identity.product-role-granted'].parse({ agentId: AGENT, productId: PRODUCT, role: 'VIEWER' }).role).toBe('VIEWER');
    expect(identityEventSchemas['identity.product-role-changed'].parse({ agentId: AGENT, productId: PRODUCT, from: 'AGENT', to: 'VIEWER' }).to).toBe('VIEWER');
    expect(identityEventSchemas['identity.product-role-revoked'].parse({ agentId: AGENT, productId: PRODUCT, role: 'VIEWER' }).role).toBe('VIEWER');
  });

  it('still refuses a role that does not exist', () => {
    expect(identityEventSchemas['identity.product-role-granted'].safeParse({ agentId: AGENT, productId: PRODUCT, role: 'OWNER' }).success).toBe(false);
  });
});

describe('the personal access token events (ADR-0131 §7)', () => {
  const id = '00000000-0000-7000-8000-000000000001';
  const created = identityEventSchemas['identity.personal-access-token-created'];
  const revoked = identityEventSchemas['identity.personal-access-token-revoked'];

  it('carry ids and the expiry, and never a secret, a hash or a name', () => {
    expect(created.safeParse({ personalAccessTokenId: id, agentId: id, expiresAt: '2026-09-01T00:00:00.000Z' }).success).toBe(true);
    expect(created.safeParse({ personalAccessTokenId: id, agentId: id, expiresAt: null }).success).toBe(true);
    expect(created.safeParse({ personalAccessTokenId: id, agentId: id }).success).toBe(false);
    expect(created.safeParse({ personalAccessTokenId: id, agentId: id, expiresAt: null, name: 'script' }).success).toBe(false);
    expect(revoked.safeParse({ personalAccessTokenId: id, agentId: id }).success).toBe(true);
    expect(revoked.safeParse({ personalAccessTokenId: id, agentId: id, secretHash: 'x' }).success).toBe(false);
  });
});

// ADR-0170 §9: the Dojo roles have events of their own: `identity.product-role-*` makes the products context take the agent out of its teams.
describe('identity.privacy-officer-* («Responsable de privacidad», ADR-0191 §2)', () => {
  it.each(['identity.privacy-officer-granted', 'identity.privacy-officer-revoked'] as const)('%s carries the agent and nothing else', (type) => {
    expect(identityEventSchemas[type].parse({ agentId: AGENT })).toEqual({ agentId: AGENT });
    expect(identityEventSchemas[type].safeParse({ agentId: AGENT, displayName: 'Ada' }).success).toBe(false);
    expect(identityEventSchemas[type].safeParse({}).success).toBe(false);
  });
});

describe('identity.bulletin-publisher-* (the role Publicador, ADR-0173 §9)', () => {
  it.each(['identity.bulletin-publisher-granted', 'identity.bulletin-publisher-revoked'] as const)('%s carries the agent and nothing else', (type) => {
    expect(identityEventSchemas[type].parse({ agentId: AGENT })).toEqual({ agentId: AGENT });
    expect(identityEventSchemas[type].safeParse({ agentId: AGENT, displayName: 'Ada' }).success).toBe(false);
    expect(identityEventSchemas[type].safeParse({}).success).toBe(false);
  });
});

describe('identity.knowledge-role-* (a role in Dojo)', () => {
  const PRODUCT = '00000000-0000-7000-8000-0000000000c1';

  it('carries the agent, the product and the role', () => {
    const granted = { agentId: AGENT, productId: PRODUCT, role: 'AUTHOR' };
    expect(identityEventSchemas['identity.knowledge-role-granted'].parse(granted)).toEqual(granted);
    expect(identityEventSchemas['identity.knowledge-role-revoked'].parse(granted)).toEqual(granted);
    const changed = { agentId: AGENT, productId: PRODUCT, from: 'AUTHOR', to: 'EDITOR' };
    expect(identityEventSchemas['identity.knowledge-role-changed'].parse(changed)).toEqual(changed);
  });

  it('refuses a Desk role and a name', () => {
    expect(identityEventSchemas['identity.knowledge-role-granted'].safeParse({ agentId: AGENT, productId: PRODUCT, role: 'AGENT' }).success).toBe(false);
    expect(identityEventSchemas['identity.knowledge-role-granted'].safeParse({ agentId: AGENT, productId: PRODUCT, role: 'AUTHOR', displayName: 'Ada' }).success).toBe(false);
  });
});
