import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import type { AgentByIdentityQuery } from '../../../application/ports/agent-by-identity.query.js';
import { Agent } from '../../../domain/agent.js';
import type { AgentRepository } from '../../../domain/agent.repository.js';
import { IdentityAlreadyLinkedError } from '../../../domain/identity.errors.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

export interface AgentRepositoryWorld {
  readonly repository: AgentRepository;
  readonly query: AgentByIdentityQuery;
  reset(): Promise<void>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function agentRepositoryContract(make: () => Promise<AgentRepositoryWorld>): void {
  let world: AgentRepositoryWorld;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });
  const anAgent = (name = 'Ada', tenantAdmin = false): Agent => expectOk(Agent.register({ displayName: name, email: `${name}@example.test`, tenantAdmin }, ctx));
  const stored = async (agent: Agent): Promise<Agent> => (await world.repository.findById(agent.id)).unwrap();

  describe('AgentRepository contract', () => {
    it('persists and reloads every field with the version', async () => {
      const agent = anAgent();
      expectOk(agent.linkIdentity({ provider: 'google', subject: 's-1' }, ctx));
      expectOk(agent.grantProductRole(PRODUCT, 'SUPERVISOR', ctx));
      expectOk(await world.repository.save(agent));
      expect((await stored(agent)).toSnapshot()).toEqual({ ...agent.toSnapshot(), version: 1 });
    });

    it('persists and reloads the read-only VIEWER role (ADR-0121)', async () => {
      const agent = anAgent();
      expectOk(agent.grantProductRole(PRODUCT, 'VIEWER', ctx));
      expectOk(await world.repository.save(agent));
      expect((await stored(agent)).toSnapshot().memberships).toEqual([{ productId: PRODUCT, role: 'VIEWER' }]);
    });

    it('persists and reloads the Dojo roles apart from the Desk ones, and gives them to the guards (ADR-0170 §9)', async () => {
      const agent = anAgent();
      expectOk(agent.linkIdentity({ provider: 'google', subject: 's-dojo' }, ctx));
      expectOk(agent.grantKnowledgeRole(PRODUCT, 'AUTHOR', ctx));
      expectOk(await world.repository.save(agent));
      expect((await stored(agent)).toSnapshot()).toMatchObject({ memberships: [], knowledgeMemberships: [{ productId: PRODUCT, role: 'AUTHOR' }] });
      expect((await world.query.findActive('google', 's-dojo')).unwrap()).toMatchObject({ memberships: [], knowledgeMemberships: [{ productId: PRODUCT, role: 'AUTHOR' }] });
    });

    it('persists and reloads the privacy permission and gives it to the guards, and its withdrawal (ADR-0191 §2)', async () => {
      const agent = anAgent();
      expectOk(agent.linkIdentity({ provider: 'google', subject: 's-privacy' }, ctx));
      expectOk(agent.grantPrivacyOfficer(ctx));
      expectOk(await world.repository.save(agent));
      const loaded = await stored(agent);
      expect(loaded.toSnapshot().privacyOfficer).toBe(true);
      expect((await world.query.findActive('google', 's-privacy')).unwrap().privacyOfficer).toBe(true);
      expectOk(loaded.revokePrivacyOfficer(ctx));
      expectOk(await world.repository.save(loaded));
      expect((await stored(agent)).toSnapshot().privacyOfficer).toBe(false);
      expect((await world.query.findActive('google', 's-privacy')).unwrap().privacyOfficer).toBe(false);
    });

    it('persists and reloads the role Publicador and gives it to the guards, and its withdrawal (ADR-0173 §9)', async () => {
      const agent = anAgent();
      expectOk(agent.linkIdentity({ provider: 'google', subject: 's-shirase' }, ctx));
      expectOk(agent.grantBulletinPublisher(ctx));
      expectOk(await world.repository.save(agent));
      const loaded = await stored(agent);
      expect(loaded.toSnapshot().bulletinPublisher).toBe(true);
      expect((await world.query.findActive('google', 's-shirase')).unwrap().bulletinPublisher).toBe(true);
      expectOk(loaded.revokeBulletinPublisher(ctx));
      expectOk(await world.repository.save(loaded));
      expect((await stored(agent)).toSnapshot().bulletinPublisher).toBe(false);
      expect((await world.query.findActive('google', 's-shirase')).unwrap().bulletinPublisher).toBe(false);
    });

    it('persists and reloads the profile of ADR-0102: the avatar version and the preferences, notification choices included', async () => {
      const agent = anAgent();
      expectOk(await world.repository.save(agent));
      const loaded = await stored(agent);
      expectOk(loaded.changeAvatar({ kind: 'UPLOAD' }, ctx));
      expectOk(loaded.updatePreferences({ theme: 'dark', locale: 'en', timeZone: 'America/Santiago', inboxLayout: 'kanban', initialView: 'unassigned', slaTimeFormat: 'auto', notifications: { CUSTOMER_MESSAGE: { PANEL: false } } }, ctx));
      expectOk(loaded.rename('Ada Lovelace', { renamedBy: '00000000-0000-7000-8000-0000000000ad' }, ctx));
      expectOk(await world.repository.save(loaded));
      const reloaded = (await stored(agent)).toSnapshot();
      expect(reloaded).toEqual({ ...loaded.toSnapshot(), version: 2 });
      expect(reloaded).toMatchObject({ displayName: 'Ada Lovelace', avatar: { version: 2 }, preferences: { theme: 'dark', notifications: { CUSTOMER_MESSAGE: { PANEL: false } } } });
    });

    it('stores a removed avatar as none and preferences put back to their defaults', async () => {
      const agent = anAgent();
      expectOk(agent.changeAvatar({ kind: 'UPLOAD' }, ctx));
      expectOk(agent.updatePreferences({ notifications: { CUSTOMER_MESSAGE: { PANEL: false } } }, ctx));
      expectOk(await world.repository.save(agent));
      const loaded = await stored(agent);
      expectOk(loaded.removeAvatar(ctx));
      expectOk(loaded.updatePreferences({ notifications: { CUSTOMER_MESSAGE: { PANEL: true } } }, ctx));
      expectOk(await world.repository.save(loaded));
      expect((await stored(agent)).toSnapshot()).toMatchObject({ avatar: null, preferences: { notifications: {} } });
    });

    it('answers None for an unknown id', async () => {
      expect((await world.repository.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
    });

    it('returns Err(ConcurrencyError) on a stale write and keeps the stored state', async () => {
      const agent = anAgent();
      await world.repository.save(agent);
      const [a, b] = [await stored(agent), await stored(agent)];
      expectOk(a.deactivate(ctx));
      expectOk(b.grantTenantAdmin(ctx));
      expectOk(await world.repository.save(a));
      expectErr(await world.repository.save(b), ConcurrencyError);
      expect((await stored(agent)).toSnapshot()).toMatchObject({ active: false, tenantAdmin: false });
    });

    it('lets agents without identities coexist', async () => {
      expectOk(await world.repository.save(anAgent('Ada')));
      expectOk(await world.repository.save(anAgent('Grace')));
    });

    it('keeps an identity unique across agents, answering Err and storing nothing of the second save', async () => {
      const first = anAgent('Ada');
      expectOk(first.linkIdentity({ provider: 'google', subject: 'same' }, ctx));
      expectOk(await world.repository.save(first));
      const second = anAgent('Grace');
      expectOk(second.linkIdentity({ provider: 'google', subject: 'same' }, ctx));
      expect(expectErr(await world.repository.save(second), IdentityAlreadyLinkedError).provider).toBe('google');
      expect((await world.repository.findById(second.id)).isNone()).toBe(true);
    });

    // R3-001: the identity stays its holder's while the holder is DEACTIVATED, so nobody else can take it and a reactivation can never meet a second active
    // holder. The index covers every agent of the tenant, active or not.
    it('keeps an identity unique when its holder is deactivated, and reactivating the holder stores it again', async () => {
      const first = anAgent('Ada');
      expectOk(first.linkIdentity({ provider: 'google', subject: 'kept' }, ctx));
      expectOk(first.deactivate(ctx));
      expectOk(await world.repository.save(first));
      const second = anAgent('Grace');
      expectOk(second.linkIdentity({ provider: 'google', subject: 'kept' }, ctx));
      expect(expectErr(await world.repository.save(second), IdentityAlreadyLinkedError).provider).toBe('google');
      const loaded = await stored(first);
      expectOk(loaded.reactivate(ctx));
      expectOk(await world.repository.save(loaded));
      expect((await world.query.findActive('google', 'kept')).unwrap().agentId).toBe(first.id);
    });

    it('allows the same subject at another provider, and another subject at the same one', async () => {
      const first = anAgent('Ada');
      expectOk(first.linkIdentity({ provider: 'google', subject: 'a' }, ctx));
      expectOk(await world.repository.save(first));
      const second = anAgent('Grace');
      expectOk(second.linkIdentity({ provider: 'product-bridge', subject: 'a' }, ctx));
      expectOk(second.linkIdentity({ provider: 'google', subject: 'b' }, ctx));
      expectOk(await world.repository.save(second));
    });

    it('frees an identity when it is unlinked', async () => {
      const first = anAgent('Ada');
      expectOk(first.linkIdentity({ provider: 'google', subject: 'a' }, ctx));
      await world.repository.save(first);
      const loaded = await stored(first);
      expectOk(loaded.unlinkIdentity({ provider: 'google', subject: 'a' }, ctx));
      expectOk(await world.repository.save(loaded));
      const second = anAgent('Grace');
      expectOk(second.linkIdentity({ provider: 'google', subject: 'a' }, ctx));
      expectOk(await world.repository.save(second));
    });

    it('finds only the ACTIVE agent behind an identity, with ids and roles but no personal data', async () => {
      const agent = anAgent();
      expectOk(agent.linkIdentity({ provider: 'google', subject: 'a' }, ctx));
      expectOk(agent.grantProductRole(PRODUCT, 'AGENT', ctx));
      await world.repository.save(agent);
      const access = (await world.query.findActive('google', 'a')).unwrap();
      expect(access).toEqual({ agentId: agent.id, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], knowledgeMemberships: [], bulletinPublisher: false, privacyOfficer: false });
      expect((await world.query.findActive('google', 'other')).isNone()).toBe(true);
      expect((await world.query.findActive('product-bridge', 'a')).isNone()).toBe(true);

      const loaded = await stored(agent);
      expectOk(loaded.deactivate(ctx));
      await world.repository.save(loaded);
      expect((await world.query.findActive('google', 'a')).isNone()).toBe(true);
    });

    it('counts the ACTIVE platform admins only', async () => {
      expect(await world.repository.countActiveTenantAdmins()).toBe(0);
      await world.repository.save(anAgent('Ada'));
      expect(await world.repository.countActiveTenantAdmins()).toBe(0);
      const root = anAgent('Root', true);
      await world.repository.save(root);
      await world.repository.save(anAgent('Boss', true));
      expect(await world.repository.countActiveTenantAdmins()).toBe(2);

      const loaded = await stored(root);
      expectOk(loaded.deactivate(ctx));
      await world.repository.save(loaded);
      expect(await world.repository.countActiveTenantAdmins()).toBe(1);

      const inactive = await stored(root);
      expectOk(inactive.revokeTenantAdmin(ctx));
      await world.repository.save(inactive);
      expect(await world.repository.countActiveTenantAdmins()).toBe(1); // already inactive: no change
    });

    it('answers the providers through which an ACTIVE tenant admin can sign in, once each (ADR-0046 §11)', async () => {
      expect(await world.repository.signInProvidersOfActiveTenantAdmins()).toEqual([]);
      const root = anAgent('Root', true);
      expectOk(root.linkIdentity({ provider: 'acme-sso', subject: 'root' }, ctx));
      expectOk(root.linkIdentity({ provider: 'google', subject: 'root' }, ctx));
      const boss = anAgent('Boss', true);
      expectOk(boss.linkIdentity({ provider: 'acme-sso', subject: 'boss' }, ctx));
      const gone = anAgent('Gone', true);
      expectOk(gone.linkIdentity({ provider: 'legacy', subject: 'gone' }, ctx));
      expectOk(gone.deactivate(ctx));
      const ada = anAgent('Ada');
      expectOk(ada.linkIdentity({ provider: 'ada-only', subject: 'ada' }, ctx));
      for (const agent of [root, boss, gone, ada]) expectOk(await world.repository.save(agent));
      expect((await world.repository.signInProvidersOfActiveTenantAdmins()).sort()).toEqual(['acme-sso', 'google']);
      expect(await inTenant(OTHER_TENANT_ID, () => world.repository.signInProvidersOfActiveTenantAdmins())).toEqual([]);
      expect(await world.repository.signInProvidersOfActiveTenantAdmins(root.id)).toEqual(['acme-sso']); // everybody but that agent (F23)
      expect(await world.repository.signInProvidersOfActiveTenantAdmins(boss.id)).toEqual(expect.arrayContaining(['acme-sso', 'google']));
    });
  });

  describe('AgentRepository isolation between tenants (ADR-0030)', () => {
    const inOther = <T>(work: () => Promise<T>): Promise<T> => inTenant(OTHER_TENANT_ID, work);

    it('never reads, finds, counts or updates an agent of another tenant', async () => {
      const agent = anAgent('Root', true);
      expectOk(agent.linkIdentity({ provider: 'google', subject: 'root' }, ctx));
      expectOk(await world.repository.save(agent));
      const loaded = await stored(agent);

      expect((await inOther(() => world.repository.findById(agent.id))).isNone()).toBe(true);
      expect((await inOther(() => world.query.findActive('google', 'root'))).isNone()).toBe(true);
      expect(await inOther(() => world.repository.countActiveTenantAdmins())).toBe(0);
      expectErr(await inOther(() => { expectOk(loaded.deactivate(ctx)); return world.repository.save(loaded); }), ConcurrencyError); // changed by an actor of that tenant
      expect((await stored(agent)).toSnapshot()).toMatchObject({ active: true, version: 1 });
    });

    it('keeps an identity unique per tenant only: the same account is a separate agent in each tenant', async () => {
      const here = anAgent('Ada');
      expectOk(here.linkIdentity({ provider: 'google', subject: 'same' }, ctx));
      expectOk(await world.repository.save(here));
      const there = inTenant(OTHER_TENANT_ID, () => anAgent('Grace')); // built by an actor of that tenant
      inTenant(OTHER_TENANT_ID, () => expectOk(there.linkIdentity({ provider: 'google', subject: 'same' }, ctx)));
      expectOk(await inOther(() => world.repository.save(there)));

      expect((await world.query.findActive('google', 'same')).unwrap().agentId).toBe(here.id);
      expect((await inOther(() => world.query.findActive('google', 'same'))).unwrap().agentId).toBe(there.id);
    });
  });
}

export { describe };
