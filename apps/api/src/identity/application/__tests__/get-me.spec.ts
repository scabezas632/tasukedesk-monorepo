import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { DEFAULT_AGENT_PREFERENCES } from '../../domain/agent-preferences.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { Agent } from '../../domain/agent.js';
import { AuthenticationFailedError } from '../../domain/identity.errors.js';
import { GetMe } from '../get-me.js';
import type { ContactProfileReader } from '../ports/contact-profile.reader.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { TenantProfileReader } from '../ports/tenant-profile.reader.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const SECRET_EMAIL = 'canary.me@example.test';

/** The contacts context answers what a customer may read of themselves: their name. Faked here with the contacts that exist. */
class FakeContactProfiles implements ContactProfileReader {
  constructor(private readonly names: ReadonlyMap<string, string>) {}

  displayNameOf(contactId: string): Promise<Option<string>> {
    const name = this.names.get(contactId);
    return Promise.resolve(name === undefined ? None : Some(name));
  }
}

describe('GetMe (GET /v1/me: who is calling)', () => {
  let tenantsAsked: string[] = [];
  let tasuAsked = 0;
  /** The tenancy context answers what an agent reads of its organization (Q7): its id, slug and name. One tenant exists here. */
  const tenants: TenantProfileReader = {
    profileOf: (tenantId: string) => (tenantsAsked.push(tenantId), Promise.resolve(tenantId === TEST_TENANT_ID ? Some({ id: TEST_TENANT_ID, slug: 'default', name: 'Default organization' }) : None)),
  };
  let repository: InMemoryAgentRepository;
  let me: GetMe;
  let profiles: FakeContactProfiles;
  let ctx: ReturnType<DefaultDomainContextFactory['create']>;

  beforeEach(() => {
    repository = new InMemoryAgentRepository();
    profiles = new FakeContactProfiles(new Map([[CONTACT, 'Jane Doe']]));
    tenantsAsked = [];
    tasuAsked = 0;
    me = new GetMe(repository, profiles, tenants, { category: () => (tasuAsked++, Promise.resolve('construction')) });
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  });
  const stored = async (options: { active?: boolean } = {}): Promise<string> => {
    const agent = expectOk(Agent.register({ displayName: 'Ada Lovelace', email: SECRET_EMAIL }, ctx));
    expectOk(agent.linkIdentity({ provider: 'google', subject: 'subject-canary' }, ctx));
    if (options.active === false) expectOk(agent.deactivate(ctx));
    expectOk(await repository.save(agent));
    return agent.id;
  };
  const asAgent = (agentId: string, options: { tenantAdmin?: boolean } = {}): ActorRef => ({
    type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: options.tenantAdmin ?? false, memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }], knowledgeMemberships: [{ productId: OTHER_PRODUCT, role: 'AUTHOR' }], teamIds: [TEAM],
  });

  describe('an agent', () => {
    // The agent stored here has no role and is not a platform admin: what the answer says of roles, teams and the mark is the ACTOR's (what the guard loaded for this request), so
    // it cannot come from anything else.
    it('says who they are (the name and that they are active) and what Tasuke holds for this request: the platform mark, the roles and the teams of the actor', async () => {
      const id = await stored();
      expect(expectOk(await me.execute({ actor: asAgent(id, { tenantAdmin: true }) }))).toEqual({
        kind: 'AGENT',
        id,
        displayName: 'Ada Lovelace',
        tenantAdmin: true,
        active: true,
        memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }],
        knowledgeMemberships: [{ productId: OTHER_PRODUCT, role: 'AUTHOR' }],
        bulletinPublisher: false,
        privacyOfficer: false,
        teamIds: [TEAM],
        tenant: { id: TEST_TENANT_ID, slug: 'default', name: 'Default organization', tasuCategory: 'construction' }, // Q7: the organization of the actor, for agents only, with its Tasu (ADR-0185 §3)
        avatar: null, // ADR-0102 §8
        preferences: DEFAULT_AGENT_PREFERENCES,
      });
    });

    it('says that they attend the requests about personal data when the actor does (ADR-0191 §2)', async () => {
      const id = await stored();
      const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: id, tenantAdmin: false, memberships: [], teamIds: [], privacyOfficer: true };
      expect(expectOk(await me.execute({ actor }))).toMatchObject({ privacyOfficer: true, bulletinPublisher: false, memberships: [] });
    });

    it('says that they hold the role Publicador when the actor does, with no product role at all (ADR-0173 §9)', async () => {
      const id = await stored();
      const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: id, tenantAdmin: false, memberships: [], teamIds: [], bulletinPublisher: true };
      expect(expectOk(await me.execute({ actor }))).toMatchObject({ bulletinPublisher: true, memberships: [] });
    });

    it('is the generic authentication failure for an agent whose organization the directory no longer holds', async () => {
      const id = await stored();
      expect(expectErr(await me.execute({ actor: { ...asAgent(id), tenantId: OTHER_TENANT_ID } }), AuthenticationFailedError).reason).toBe('UNKNOWN_TENANT');
    });

    it('says nothing personal: no e-mail, no subject at a provider', async () => {
      const id = await stored();
      const text = JSON.stringify(expectOk(await me.execute({ actor: asAgent(id) })));
      expect(text).not.toMatch(new RegExp(`${SECRET_EMAIL}|subject-canary|google`));
    });

    it.each([['an agent that is gone', '00000000-0000-7000-8000-0000000000ff'], ['an agent deactivated since the guard let them in', 'inactive']])('is the generic authentication failure for %s', async (_, id) => {
      const target = id === 'inactive' ? await stored({ active: false }) : id;
      expect(expectErr(await me.execute({ actor: asAgent(target) }), AuthenticationFailedError).reason).toBe('AGENT_UNAVAILABLE');
    });
  });

  describe('a customer', () => {
    const asContact = (contactId = CONTACT): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId: PRODUCT, companyScope: true });

    it('says who they are (their own name) and the product of their token, and nothing else: no company, no scope, no e-mail', async () => {
      expect(expectOk(await me.execute({ actor: asContact() }))).toEqual({ kind: 'CONTACT', id: CONTACT, displayName: 'Jane Doe', productId: PRODUCT });
      expect([tenantsAsked, tasuAsked]).toEqual([[], 0]); // Q7: never the organization of a customer
    });

    it('is the generic authentication failure for a contact that does not exist', async () => {
      expect(expectErr(await me.execute({ actor: asContact('00000000-0000-7000-8000-0000000000ee') }), AuthenticationFailedError).reason).toBe('INVALID_TOKEN');
    });

    // ADR-0116 §9: a group's widget names no product: its customer is told who they are and the group of their token, never a product of it.
    describe('of a group', () => {
      const GROUP = '00000000-0000-7000-8000-0000000000f1';
      const ofGroup = (contactId = CONTACT): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, groupId: GROUP, companyScope: false, memberProductIds: [PRODUCT] });

      it('says who they are and the group of their token, and nothing else: no product, no members', async () => {
        const answer = expectOk(await me.execute({ actor: ofGroup() }));
        expect(answer).toEqual({ kind: 'CONTACT', id: CONTACT, displayName: 'Jane Doe', groupId: GROUP });
        expect(JSON.stringify(answer)).not.toContain(PRODUCT);
        expect(tenantsAsked).toEqual([]);
      });

      it('is the generic authentication failure for a contact that does not exist', async () => {
        expect(expectErr(await me.execute({ actor: ofGroup('00000000-0000-7000-8000-0000000000ee') }), AuthenticationFailedError).reason).toBe('INVALID_TOKEN');
      });
    });
  });

  it.each<[string, ActorRef]>([
    ['a service (an API key)', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: 'k', scopes: ['tickets:create', 'tickets:read', 'analytics:read'] }],
    ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }],
    ['an integration (ADR-0126: never an agent)', { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'LINEAR', productId: PRODUCT, connectionId: '00000000-0000-7000-8000-00000000c0c1' }],
  ])('is the generic authentication failure for %s, which is not a person: nothing is read', async (_, actor) => {
    const asked = [vi.spyOn(profiles, 'displayNameOf')];
    expect(expectErr(await me.execute({ actor }), AuthenticationFailedError).reason).toBe('INVALID_TOKEN');
    for (const spy of asked) expect(spy).not.toHaveBeenCalled();
  });
});
