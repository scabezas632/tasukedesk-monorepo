import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import { isPersonalAccessTokenActor } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Agent } from '../../domain/agent.js';
import { ActorRefAssembler } from '../actor-ref.assembler.js';
import type { TeamMembershipReader } from '../ports/team-membership.reader.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

function anAgent(tenantAdmin = false): Agent {
  const agent = expectOk(Agent.register({ displayName: 'Ada Lovelace', email: 'ada@example.test', tenantAdmin }, ctx));
  expectOk(agent.linkIdentity({ provider: 'google', subject: 'subject-123' }, ctx));
  expectOk(agent.grantProductRole(PRODUCT, 'SUPERVISOR', ctx));
  return agent;
}

class FixedTeams implements TeamMembershipReader {
  readonly asked: string[] = [];
  constructor(private readonly ids: readonly string[]) {}
  teamIdsOf(agentId: string): Promise<readonly string[]> {
    this.asked.push(agentId);
    return Promise.resolve(this.ids);
  }
}

describe('ActorRefAssembler', () => {
  it('builds the AGENT actor from the agent and its team ids, in the tenant the guard resolved', async () => {
    const agent = anAgent(true);
    const teams = new FixedTeams(['team-1', 'team-2']);
    const actor = (await new ActorRefAssembler(teams).forAgent(agent, OTHER_TENANT_ID)).unwrap();
    expect(actor).toEqual({
      type: 'AGENT',
      tenantId: OTHER_TENANT_ID,
      agentId: agent.id,
      tenantAdmin: true,
      memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }],
      teamIds: ['team-1', 'team-2'],
    });
    expect(teams.asked).toEqual([agent.id]);
  });

  it('carries the role Publicador only when held, for the panel and an external identity (ADR-0173 §9)', async () => {
    const agent = anAgent();
    const assembler = new ActorRefAssembler(new FixedTeams([]));
    expect((await assembler.forAgent(agent, TEST_TENANT_ID)).unwrap()).not.toHaveProperty('bulletinPublisher');
    const access = { agentId: agent.id, tenantAdmin: false, memberships: [] };
    expect((await assembler.forActiveAccess({ ...access, bulletinPublisher: false }, TEST_TENANT_ID)).unwrap()).not.toHaveProperty('bulletinPublisher');
    expectOk(agent.grantBulletinPublisher(ctx));
    expect((await assembler.forAgent(agent, TEST_TENANT_ID)).unwrap().bulletinPublisher).toBe(true);
    expect((await assembler.forActiveAccess({ ...access, bulletinPublisher: true }, TEST_TENANT_ID)).unwrap().bulletinPublisher).toBe(true);
  });

  it('carries the privacy permission only when held, and never for a personal access token (ADR-0191 §2)', async () => {
    const agent = anAgent();
    const assembler = new ActorRefAssembler(new FixedTeams([]));
    const access = { agentId: agent.id, tenantAdmin: true, memberships: [] };
    expect((await assembler.forAgent(agent, TEST_TENANT_ID)).unwrap()).not.toHaveProperty('privacyOfficer');
    expect((await assembler.forActiveAccess({ ...access, privacyOfficer: false }, TEST_TENANT_ID)).unwrap()).not.toHaveProperty('privacyOfficer');
    expectOk(agent.grantPrivacyOfficer(ctx));
    expect((await assembler.forAgent(agent, TEST_TENANT_ID)).unwrap().privacyOfficer).toBe(true);
    expect((await assembler.forActiveAccess({ ...access, privacyOfficer: true }, TEST_TENANT_ID)).unwrap().privacyOfficer).toBe(true);
    expect((await assembler.forPersonalAccessToken(agent, TEST_TENANT_ID)).unwrap()).not.toHaveProperty('privacyOfficer');
  });

  it('never gives the role Publicador to a personal access token (ADR-0173 §9, ADR-0131 §1)', async () => {
    const agent = anAgent();
    expectOk(agent.grantBulletinPublisher(ctx));
    const actor = (await new ActorRefAssembler(new FixedTeams([])).forPersonalAccessToken(agent, TEST_TENANT_ID)).unwrap();
    expect(actor).not.toHaveProperty('bulletinPublisher');
  });

  it('carries the Dojo roles apart from the Desk ones, for the panel, an external identity and a personal access token (ADR-0170 §9)', async () => {
    const agent = anAgent();
    expectOk(agent.grantKnowledgeRole(PRODUCT, 'EDITOR', ctx));
    const assembler = new ActorRefAssembler(new FixedTeams([]));
    const { id, memberships, knowledgeMemberships } = agent.toSnapshot();
    const actors = [
      await assembler.forAgent(agent, TEST_TENANT_ID),
      await assembler.forPersonalAccessToken(agent, TEST_TENANT_ID),
      await assembler.forActiveAccess({ agentId: id, tenantAdmin: false, memberships, knowledgeMemberships }, TEST_TENANT_ID),
    ];
    for (const actor of actors) {
      expect(actor.unwrap()).toMatchObject({ memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }], knowledgeMemberships: [{ productId: PRODUCT, role: 'EDITOR' }] });
    }
  });

  it('carries ids and roles only: no name, e-mail or subject (golden rule 7)', async () => {
    const actor = (await new ActorRefAssembler(new FixedTeams([])).forAgent(anAgent(), TEST_TENANT_ID)).unwrap();
    const text = JSON.stringify(actor);
    expect(text).not.toMatch(/Ada|example\.test|subject-123/);
  });

  it('answers None for an inactive agent and does not even ask for its teams', async () => {
    const agent = anAgent(true);
    expectOk(agent.deactivate(ctx));
    const teams = new FixedTeams(['team-1']);
    expect((await new ActorRefAssembler(teams).forAgent(agent, TEST_TENANT_ID)).isNone()).toBe(true);
    expect(teams.asked).toEqual([]);
  });

  it('assembles from the access the identity query returns, with the same rules', async () => {
    const assembler = new ActorRefAssembler(new FixedTeams(['team-1']));
    const access = { agentId: 'agent-1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' as const }] };
    expect((await assembler.forActiveAccess(access, TEST_TENANT_ID)).unwrap()).toEqual({ type: 'AGENT', tenantId: TEST_TENANT_ID, ...access, teamIds: ['team-1'] });
  });

  describe('forPersonalAccessToken (ADR-0131 §1: the same agent, never the administrator of the organization)', () => {
    it('builds the AGENT actor of the agent with the credential marker, whose roles and teams are read now, and tenantAdmin false even for an administrator', async () => {
      const agent = anAgent(true);
      const teams = new FixedTeams(['team-1']);
      const actor = (await new ActorRefAssembler(teams).forPersonalAccessToken(agent, OTHER_TENANT_ID)).unwrap();
      expect(actor).toEqual({
        type: 'AGENT',
        tenantId: OTHER_TENANT_ID,
        agentId: agent.id,
        tenantAdmin: false,
        memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }],
        teamIds: ['team-1'],
        credential: 'PERSONAL_ACCESS_TOKEN',
      });
      expect(teams.asked).toEqual([agent.id]);
      expect(isPersonalAccessTokenActor(actor)).toBe(true);
    });

    it('answers None for an inactive agent and does not ask for its teams', async () => {
      const agent = anAgent();
      expectOk(agent.deactivate(ctx));
      const teams = new FixedTeams(['team-1']);
      expect((await new ActorRefAssembler(teams).forPersonalAccessToken(agent, TEST_TENANT_ID)).isNone()).toBe(true);
      expect(teams.asked).toEqual([]);
    });

    it('leaves the actors of the session and the exchange without the marker', async () => {
      const assembler = new ActorRefAssembler(new FixedTeams([]));
      const actor = (await assembler.forAgent(anAgent(true), TEST_TENANT_ID)).unwrap();
      expect('credential' in actor).toBe(false);
      expect(isPersonalAccessTokenActor(actor)).toBe(false);
      expect(isPersonalAccessTokenActor({ type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' })).toBe(false);
    });
  });
});
