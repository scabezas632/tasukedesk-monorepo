import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Agent } from '../agent.js';
import { DEFAULT_AGENT_PREFERENCES } from '../agent-preferences.js';
import {
  IdentityAlreadyLinkedError,
  IdentityNotLinkedError,
  InvalidAgentDataError,
  MembershipAlreadyExistsError,
  MembershipNotFoundError,
} from '../identity.errors.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

describe('Agent', () => {
  let ctx: DomainContext;
  beforeEach(() => {
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  });
  const registered = (): Agent => {
    const agent = expectOk(Agent.register({ displayName: 'Ada', email: 'Ada@Example.test' }, ctx));
    agent.acknowledgeEvents(agent.peekEvents());
    return agent;
  };
  const events = (agent: Agent) => agent.peekEvents().map((e) => [e.type, e.payload]);

  describe('register', () => {
    it('starts active, without identities, memberships or platform admin, and records one event without personal data', () => {
      const agent = expectOk(Agent.register({ displayName: ' Ada ', email: 'Ada@Example.test' }, ctx));
      expect(agent.toSnapshot()).toEqual({
        id: agent.id, version: 0, displayName: 'Ada', email: 'ada@example.test', active: true, tenantAdmin: false, identities: [], memberships: [], knowledgeMemberships: [], bulletinPublisher: false, privacyOfficer: false,
        avatar: null, preferences: DEFAULT_AGENT_PREFERENCES,
      });
      expect(events(agent)).toEqual([['identity.agent-registered', { agentId: agent.id, platformAdmin: false }]]);
      expect(JSON.stringify(agent.peekEvents())).not.toMatch(/ada|example/i);
    });

    it('accepts no e-mail, and can create the bootstrap platform admin', () => {
      const agent = expectOk(Agent.register({ displayName: 'Root', tenantAdmin: true }, ctx));
      expect(agent.toSnapshot()).toMatchObject({ email: null, tenantAdmin: true });
      expect(events(agent)[0]![1]).toMatchObject({ platformAdmin: true });
    });

    it.each([
      ['blank name', { displayName: '  ' }, 'displayName'],
      ['malformed e-mail', { displayName: 'Ada', email: 'not-an-email' }, 'email'],
    ])('rejects a %s', (_, input, field) => {
      expect(expectErr(Agent.register(input, ctx), InvalidAgentDataError).field).toBe(field);
    });
  });

  describe('identities', () => {
    it('links an identity and records only the provider, never the subject', () => {
      const agent = registered();
      expectOk(agent.linkIdentity({ provider: 'google', subject: 'sub-123' }, ctx));
      expect(agent.toSnapshot().identities).toEqual([{ provider: 'google', subject: 'sub-123' }]);
      expect(events(agent)).toEqual([['identity.identity-linked', { agentId: agent.id, provider: 'google' }]]);
    });

    it('rejects the same identity twice, and invalid provider or subject, recording nothing', () => {
      const agent = registered();
      expectOk(agent.linkIdentity({ provider: 'google', subject: 's' }, ctx));
      agent.acknowledgeEvents(agent.peekEvents());
      expectErr(agent.linkIdentity({ provider: 'google', subject: 's' }, ctx), IdentityAlreadyLinkedError);
      expect(expectErr(agent.linkIdentity({ provider: 'Bad Provider', subject: 's' }, ctx), InvalidAgentDataError).field).toBe('provider');
      expect(expectErr(agent.linkIdentity({ provider: 'google', subject: ' ' }, ctx), InvalidAgentDataError).field).toBe('subject');
      expect(agent.peekEvents()).toEqual([]);
    });

    it('allows several identities and unlinks one', () => {
      const agent = registered();
      expectOk(agent.linkIdentity({ provider: 'google', subject: 'a' }, ctx));
      expectOk(agent.linkIdentity({ provider: 'product-bridge', subject: 'a' }, ctx));
      agent.acknowledgeEvents(agent.peekEvents());
      expectOk(agent.unlinkIdentity({ provider: 'google', subject: 'a' }, ctx));
      expect(agent.toSnapshot().identities).toEqual([{ provider: 'product-bridge', subject: 'a' }]);
      expect(events(agent)).toEqual([['identity.identity-unlinked', { agentId: agent.id, provider: 'google' }]]);
      expectErr(agent.unlinkIdentity({ provider: 'google', subject: 'a' }, ctx), IdentityNotLinkedError);
    });
  });

  describe('product roles', () => {
    it('grants, changes and revokes a role, scoping each event to the product', () => {
      const agent = registered();
      expectOk(agent.grantProductRole(PRODUCT, 'AGENT', ctx));
      expectOk(agent.changeProductRole(PRODUCT, 'SUPERVISOR', ctx));
      expectOk(agent.revokeProductRole(PRODUCT, ctx));
      expect(events(agent)).toEqual([
        ['identity.product-role-granted', { agentId: agent.id, productId: PRODUCT, role: 'AGENT' }],
        ['identity.product-role-changed', { agentId: agent.id, productId: PRODUCT, from: 'AGENT', to: 'SUPERVISOR' }],
        ['identity.product-role-revoked', { agentId: agent.id, productId: PRODUCT, role: 'SUPERVISOR' }],
      ]);
      expect(agent.peekEvents().every((e) => e.productId === PRODUCT)).toBe(true);
      expect(agent.toSnapshot().memberships).toEqual([]);
    });

    it('keeps one membership per product', () => {
      const agent = registered();
      expectOk(agent.grantProductRole(PRODUCT, 'AGENT', ctx));
      expectErr(agent.grantProductRole(PRODUCT, 'PRODUCT_ADMIN', ctx), MembershipAlreadyExistsError);
      expect(agent.toSnapshot().memberships).toEqual([{ productId: PRODUCT, role: 'AGENT' }]);
    });

    it('cannot change or revoke a membership that does not exist; an unchanged role records nothing', () => {
      const agent = registered();
      expectErr(agent.changeProductRole(PRODUCT, 'AGENT', ctx), MembershipNotFoundError);
      expectErr(agent.revokeProductRole(PRODUCT, ctx), MembershipNotFoundError);
      expectOk(agent.grantProductRole(PRODUCT, 'AGENT', ctx));
      agent.acknowledgeEvents(agent.peekEvents());
      expectOk(agent.changeProductRole(PRODUCT, 'AGENT', ctx));
      expect(agent.peekEvents()).toEqual([]);
    });
  });

  // ADR-0170 §9: one role per application and product; the ones of Dojo are a separate list with events of their own.
  describe('Dojo roles', () => {
    it('grants, changes and revokes a role with its own events, scoped to the product, and never touches the Desk roles', () => {
      const agent = registered();
      expectOk(agent.grantProductRole(PRODUCT, 'AGENT', ctx));
      agent.acknowledgeEvents(agent.peekEvents());
      expectOk(agent.grantKnowledgeRole(PRODUCT, 'AUTHOR', ctx));
      expect(agent.toSnapshot()).toMatchObject({ memberships: [{ productId: PRODUCT, role: 'AGENT' }], knowledgeMemberships: [{ productId: PRODUCT, role: 'AUTHOR' }] });
      expectOk(agent.changeKnowledgeRole(PRODUCT, 'EDITOR', ctx));
      expect(agent.toSnapshot().knowledgeMemberships).toEqual([{ productId: PRODUCT, role: 'EDITOR' }]);
      expectOk(agent.revokeKnowledgeRole(PRODUCT, ctx));
      expect(agent.toSnapshot()).toMatchObject({ memberships: [{ productId: PRODUCT, role: 'AGENT' }], knowledgeMemberships: [] });
      expect(events(agent)).toEqual([
        ['identity.knowledge-role-granted', { agentId: agent.id, productId: PRODUCT, role: 'AUTHOR' }],
        ['identity.knowledge-role-changed', { agentId: agent.id, productId: PRODUCT, from: 'AUTHOR', to: 'EDITOR' }],
        ['identity.knowledge-role-revoked', { agentId: agent.id, productId: PRODUCT, role: 'EDITOR' }],
      ]);
      expect(agent.peekEvents().every((event) => event.productId === PRODUCT)).toBe(true);
    });

    it('keeps one role per product, and cannot change or revoke one that does not exist, not even with a Desk role there', () => {
      const agent = registered();
      expectOk(agent.grantProductRole(PRODUCT, 'PRODUCT_ADMIN', ctx));
      expectErr(agent.changeKnowledgeRole(PRODUCT, 'EDITOR', ctx), MembershipNotFoundError);
      expectErr(agent.revokeKnowledgeRole(PRODUCT, ctx), MembershipNotFoundError);
      expectOk(agent.grantKnowledgeRole(PRODUCT, 'AUTHOR', ctx));
      agent.acknowledgeEvents(agent.peekEvents());
      expectErr(agent.grantKnowledgeRole(PRODUCT, 'EDITOR', ctx), MembershipAlreadyExistsError);
      expectOk(agent.changeKnowledgeRole(PRODUCT, 'AUTHOR', ctx)); // the same role changes and records nothing
      expect(events(agent)).toEqual([]);
    });

    it('reads an agent stored before Dojo existed as one without a role in it', () => {
      const before: Partial<ReturnType<Agent['toSnapshot']>> = { ...registered().toSnapshot() };
      delete before.knowledgeMemberships;
      expect(Agent.fromSnapshot(before as ReturnType<Agent['toSnapshot']>).toSnapshot().knowledgeMemberships).toEqual([]);
    });
  });

  describe('the permission «Responsable de privacidad» (ADR-0191 §2)', () => {
    it('is granted and revoked, each with its event, and repeating either changes and records nothing', () => {
      const agent = registered();
      expectOk(agent.grantPrivacyOfficer(ctx));
      expectOk(agent.grantPrivacyOfficer(ctx));
      expect(agent.toSnapshot().privacyOfficer).toBe(true);
      expectOk(agent.revokePrivacyOfficer(ctx));
      expectOk(agent.revokePrivacyOfficer(ctx));
      expect(agent.toSnapshot().privacyOfficer).toBe(false);
      expect(events(agent)).toEqual([
        ['identity.privacy-officer-granted', { agentId: agent.id }],
        ['identity.privacy-officer-revoked', { agentId: agent.id }],
      ]);
    });

    it('is not held by the administrator of the organization, nor by an agent stored before it existed', () => {
      expect(expectOk(Agent.register({ displayName: 'Root', tenantAdmin: true }, ctx)).toSnapshot().privacyOfficer).toBe(false);
      const before: Partial<ReturnType<Agent['toSnapshot']>> = { ...registered().toSnapshot() };
      delete before.privacyOfficer;
      expect(Agent.fromSnapshot(before as ReturnType<Agent['toSnapshot']>).toSnapshot().privacyOfficer).toBe(false);
    });
  });

  describe('the role Publicador (ADR-0173 §9)', () => {
    it('is granted and revoked, each with its event, and repeating either changes and records nothing', () => {
      const agent = registered();
      expectOk(agent.grantBulletinPublisher(ctx));
      expectOk(agent.grantBulletinPublisher(ctx));
      expect(agent.toSnapshot().bulletinPublisher).toBe(true);
      expectOk(agent.revokeBulletinPublisher(ctx));
      expectOk(agent.revokeBulletinPublisher(ctx));
      expect(agent.toSnapshot().bulletinPublisher).toBe(false);
      expect(events(agent)).toEqual([
        ['identity.bulletin-publisher-granted', { agentId: agent.id }],
        ['identity.bulletin-publisher-revoked', { agentId: agent.id }],
      ]);
    });

    it('is given to and taken from a deactivated agent, as the other roles are', () => {
      const agent = registered();
      expectOk(agent.deactivate(ctx));
      expectOk(agent.grantBulletinPublisher(ctx));
      expect(agent.toSnapshot().bulletinPublisher).toBe(true);
      expectOk(agent.revokeBulletinPublisher(ctx));
      expect(agent.toSnapshot().bulletinPublisher).toBe(false);
    });

    it('stays through a deactivation and a reactivation, as the other roles do', () => {
      const agent = registered();
      expectOk(agent.grantBulletinPublisher(ctx));
      expectOk(agent.deactivate(ctx));
      expectOk(agent.reactivate(ctx));
      expect(agent.toSnapshot().bulletinPublisher).toBe(true);
    });

    it('is not held by an agent stored before it existed', () => {
      const before: Partial<ReturnType<Agent['toSnapshot']>> = { ...registered().toSnapshot() };
      delete before.bulletinPublisher;
      expect(Agent.fromSnapshot(before as ReturnType<Agent['toSnapshot']>).toSnapshot().bulletinPublisher).toBe(false);
    });
  });

  describe('platform admin and activity (idempotent: no change, no event)', () => {
    it('toggles the platform admin flag', () => {
      const agent = registered();
      expectOk(agent.grantTenantAdmin(ctx));
      expectOk(agent.grantTenantAdmin(ctx));
      expectOk(agent.revokeTenantAdmin(ctx));
      expect(events(agent)).toEqual([
        ['identity.platform-admin-granted', { agentId: agent.id }],
        ['identity.platform-admin-revoked', { agentId: agent.id }],
      ]);
    });

    it('deactivates and reactivates', () => {
      const agent = registered();
      expectOk(agent.deactivate(ctx));
      expectOk(agent.deactivate(ctx));
      expect(agent.toSnapshot().active).toBe(false);
      expectOk(agent.reactivate(ctx));
      expect(events(agent).map(([type]) => type)).toEqual(['identity.agent-deactivated', 'identity.agent-reactivated']);
    });
  });

  it('rebuilds from a snapshot without recording events and keeps the stored version', () => {
    const agent = Agent.fromSnapshot({ ...registered().toSnapshot(), version: 4 });
    expect(agent.version).toBe(4);
    expect(agent.peekEvents()).toEqual([]);
  });
});
