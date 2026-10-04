import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import {
  AgentNotFoundError,
  IdentityAlreadyLinkedError,
  InsufficientRoleError,
  InvalidAgentDataError,
  LastPlatformAdminError,
  MembershipNotFoundError,
  SelfAdministrationNotAllowedError,
} from '../../domain/identity.errors.js';
import { AgentAdministrationPolicy } from '../agent-administration.policy.js';
import { DeactivateAgent } from '../deactivate-agent.js';
import { GrantProductRole } from '../grant-product-role.js';
import { LinkAgentIdentity } from '../link-agent-identity.js';
import { RegisterAgent } from '../register-agent.js';
import { RevokeProductRole } from '../revoke-product-role.js';
import { SetPlatformAdmin } from '../set-platform-admin.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

describe('identity use cases', () => {
  let agents: InMemoryAgentRepository;
  let admin: ActorRef;
  let uses: ReturnType<typeof build>;

  function build(repo: InMemoryAgentRepository) {
    const args = [repo, new AgentAdministrationPolicy(), new InMemoryUnitOfWork(), new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator())] as const;
    return {
      register: new RegisterAgent(...args),
      link: new LinkAgentIdentity(...args),
      grant: new GrantProductRole(...args),
      revoke: new RevokeProductRole(...args),
      setAdmin: new SetPlatformAdmin(...args),
      deactivate: new DeactivateAgent(...args),
    };
  }
  const eventTypes = () => agents.outbox.map((e) => e.type);

  beforeEach(() => {
    agents = new InMemoryAgentRepository();
    uses = build(agents);
    admin = { type: 'AGENT', agentId: 'admin-1', platformAdmin: true, memberships: [], teamIds: [] };
  });
  const registerAgent = async (name = 'Ada') => expectOk(await uses.register.execute({ actor: admin, displayName: name, email: `${name}@example.test` })).agentId;

  it('RegisterAgent creates an agent with its event, stamped with the acting admin', async () => {
    const id = await registerAgent();
    expect(eventTypes()).toEqual(['identity.agent-registered']);
    expect(agents.outbox[0]).toMatchObject({ aggregateId: id, actor: { type: 'AGENT', id: 'admin-1' } });
    expect((await agents.findById(id)).unwrap().toSnapshot().email).toBe('ada@example.test');
  });

  it('RegisterAgent rejects invalid data', async () => {
    expectErr(await uses.register.execute({ actor: admin, displayName: ' ' }), InvalidAgentDataError);
    expect(agents.outbox).toEqual([]);
  });

  it('LinkAgentIdentity links, and rejects an identity another agent owns or an unknown agent', async () => {
    const [ada, grace] = [await registerAgent('Ada'), await registerAgent('Grace')];
    expectOk(await uses.link.execute({ actor: admin, agentId: ada, provider: 'google', subject: 's-1' }));
    expectErr(await uses.link.execute({ actor: admin, agentId: grace, provider: 'google', subject: 's-1' }), IdentityAlreadyLinkedError);
    expectErr(await uses.link.execute({ actor: admin, agentId: 'missing', provider: 'google', subject: 's-2' }), AgentNotFoundError);
    expect((await agents.findActive('google', 's-1')).unwrap().agentId).toBe(ada);
  });

  it('GrantProductRole grants, then changes the role of an existing membership', async () => {
    const id = await registerAgent();
    expectOk(await uses.grant.execute({ actor: admin, agentId: id, productId: PRODUCT, role: 'AGENT' }));
    expectOk(await uses.grant.execute({ actor: admin, agentId: id, productId: PRODUCT, role: 'SUPERVISOR' }));
    expect(eventTypes()).toEqual(['identity.agent-registered', 'identity.product-role-granted', 'identity.product-role-changed']);
    expect((await agents.findById(id)).unwrap().toSnapshot().memberships).toEqual([{ productId: PRODUCT, role: 'SUPERVISOR' }]);
  });

  it('RevokeProductRole revokes, and reports a missing membership', async () => {
    const id = await registerAgent();
    expectErr(await uses.revoke.execute({ actor: admin, agentId: id, productId: PRODUCT }), MembershipNotFoundError);
    await uses.grant.execute({ actor: admin, agentId: id, productId: PRODUCT, role: 'AGENT' });
    expectOk(await uses.revoke.execute({ actor: admin, agentId: id, productId: PRODUCT }));
    expect(eventTypes().at(-1)).toBe('identity.product-role-revoked');
  });

  it('SetPlatformAdmin grants and revokes the mark', async () => {
    const id = await registerAgent();
    expectOk(await uses.setAdmin.execute({ actor: admin, agentId: id, platformAdmin: true }));
    expect(await agents.countActivePlatformAdmins()).toBe(1);
    expectOk(await uses.setAdmin.execute({ actor: admin, agentId: id, platformAdmin: true })); // idempotent
    expect(await agents.countActivePlatformAdmins()).toBe(1);
  });

  describe('the last platform admin is protected (ADR-0026)', () => {
    const adminAgent = async (name: string) => {
      const id = await registerAgent(name);
      expectOk(await uses.setAdmin.execute({ actor: admin, agentId: id, platformAdmin: true }));
      return id;
    };

    it('rejects revoking the mark from the last active platform admin, writing nothing', async () => {
      const only = await adminAgent('Root');
      const before = agents.outbox.length;
      expectErr(await uses.setAdmin.execute({ actor: admin, agentId: only, platformAdmin: false }), LastPlatformAdminError);
      expect(agents.outbox).toHaveLength(before);
      expect(await agents.countActivePlatformAdmins()).toBe(1);
    });

    it('rejects deactivating the last active platform admin, writing nothing', async () => {
      const only = await adminAgent('Root');
      const before = agents.outbox.length;
      expectErr(await uses.deactivate.execute({ actor: admin, agentId: only }), LastPlatformAdminError);
      expect(agents.outbox).toHaveLength(before);
      expect((await agents.findById(only)).unwrap().toSnapshot().active).toBe(true);
    });

    it('allows both while another active platform admin remains', async () => {
      const [first, second, third] = [await adminAgent('One'), await adminAgent('Two'), await adminAgent('Three')];
      expectOk(await uses.setAdmin.execute({ actor: admin, agentId: first, platformAdmin: false }));
      expectOk(await uses.deactivate.execute({ actor: admin, agentId: second }));
      expect(await agents.countActivePlatformAdmins()).toBe(1);
      expectErr(await uses.deactivate.execute({ actor: admin, agentId: third }), LastPlatformAdminError);
    });

    it('does not count an inactive admin: the one that remains active is the last', async () => {
      const [first, second] = [await adminAgent('One'), await adminAgent('Two')];
      expectOk(await uses.deactivate.execute({ actor: admin, agentId: first }));
      expectErr(await uses.setAdmin.execute({ actor: admin, agentId: second, platformAdmin: false }), LastPlatformAdminError);
    });

    it('lets an already inactive admin lose the mark or be deactivated again (it changes nothing active)', async () => {
      const [first] = [await adminAgent('One'), await adminAgent('Two')];
      expectOk(await uses.deactivate.execute({ actor: admin, agentId: first }));
      expectOk(await uses.setAdmin.execute({ actor: admin, agentId: first, platformAdmin: false }));
      expectOk(await uses.deactivate.execute({ actor: admin, agentId: first }));
    });

    it('does not restrict agents that are not platform admins', async () => {
      await adminAgent('Root');
      const plain = await registerAgent('Plain');
      expectOk(await uses.deactivate.execute({ actor: admin, agentId: plain }));
      expectOk(await uses.setAdmin.execute({ actor: admin, agentId: plain, platformAdmin: false }));
    });
  });

  it('DeactivateAgent cuts the agent off from the identity query', async () => {
    const id = await registerAgent();
    await uses.link.execute({ actor: admin, agentId: id, provider: 'google', subject: 's-1' });
    expectOk(await uses.deactivate.execute({ actor: admin, agentId: id }));
    expect((await agents.findActive('google', 's-1')).isNone()).toBe(true);
  });

  describe('authorization (the policy runs in the use case, before anything is loaded or written)', () => {
    const supervisor: ActorRef = { type: 'AGENT', agentId: 'sup', platformAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] };

    it('refuses every administration to a non platform admin and writes nothing', async () => {
      const id = await registerAgent();
      const before = agents.outbox.length;
      expectErr(await uses.register.execute({ actor: supervisor, displayName: 'X' }), InsufficientRoleError);
      expectErr(await uses.link.execute({ actor: supervisor, agentId: id, provider: 'google', subject: 's' }), InsufficientRoleError);
      expectErr(await uses.grant.execute({ actor: supervisor, agentId: id, productId: PRODUCT, role: 'AGENT' }), InsufficientRoleError);
      expectErr(await uses.revoke.execute({ actor: supervisor, agentId: id, productId: PRODUCT }), InsufficientRoleError);
      expectErr(await uses.setAdmin.execute({ actor: supervisor, agentId: id, platformAdmin: true }), InsufficientRoleError);
      expectErr(await uses.deactivate.execute({ actor: supervisor, agentId: id }), InsufficientRoleError);
      expect(agents.outbox).toHaveLength(before);
    });

    it('bans self-grants, self-revocation, self platform admin changes and self-deactivation', async () => {
      const self = await registerAgent('Root');
      const actor: ActorRef = { ...(admin as Extract<ActorRef, { type: 'AGENT' }>), agentId: self };
      const before = agents.outbox.length;
      expectErr(await uses.grant.execute({ actor, agentId: self, productId: PRODUCT, role: 'PRODUCT_ADMIN' }), SelfAdministrationNotAllowedError);
      expectErr(await uses.revoke.execute({ actor, agentId: self, productId: PRODUCT }), SelfAdministrationNotAllowedError);
      expectErr(await uses.setAdmin.execute({ actor, agentId: self, platformAdmin: false }), SelfAdministrationNotAllowedError);
      expectErr(await uses.deactivate.execute({ actor, agentId: self }), SelfAdministrationNotAllowedError);
      expect(agents.outbox).toHaveLength(before);
    });
  });
});
