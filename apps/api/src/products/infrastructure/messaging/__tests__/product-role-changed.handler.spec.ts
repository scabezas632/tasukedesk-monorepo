import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAgentProductAccess } from '../../../../../test/fakes/fake-products-ports.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryTeamRepository } from '../../../../../test/in-memory/in-memory-team.repository.js';
import { InMemoryUnitOfWork } from '../../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { Err } from '../../../../shared/kernel/result.js';
import { RemoveAgentFromProductTeams } from '../../../application/remove-agent-from-product-teams.js';
import { Team } from '../../../domain/team.js';
import { ProductRoleChangedHandler } from '../product-role-changed.handler.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ADA = '00000000-0000-7000-8000-00000000a001';
const EVENT = '00000000-0000-7000-8000-0000000000e1';

const changed = (payload: Record<string, unknown> = { agentId: ADA, productId: PRODUCT, from: 'AGENT', to: 'VIEWER' }): EventEnvelope => ({
  id: EVENT,
  type: 'identity.product-role-changed',
  schemaVersion: 1,
  occurredAt: new Date('2026-11-25T12:00:00.000Z'),
  aggregateType: 'Agent',
  aggregateId: ADA,
  aggregateVersion: 3,
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  actor: { type: 'AGENT', id: '00000000-0000-7000-8000-00000000ad01' },
  correlationId: 'corr-1',
  causationId: 'cause-1',
  payload,
});

describe('ProductRoleChangedHandler (ADR-0121 §4: an agent downgraded to VIEWER leaves the product teams)', () => {
  let teams: InMemoryTeamRepository;
  let access: FakeAgentProductAccess;
  let handler: ProductRoleChangedHandler;
  let teamId: string;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());

  beforeEach(async () => {
    teams = new InMemoryTeamRepository();
    access = new FakeAgentProductAccess();
    handler = new ProductRoleChangedHandler(new RemoveAgentFromProductTeams(teams, access, new InMemoryUnitOfWork(), contexts));
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const team = expectOk(Team.create({ productId: PRODUCT, name: 'Help desk', level: 1 }, ctx));
    expectOk(team.addMember(ADA, ctx));
    expectOk(await teams.save(team));
    teamId = team.id;
    teams.outbox.length = 0;
  });

  const membersOf = async (): Promise<string[]> => (await teams.findById(teamId)).unwrap().toSnapshot().members;

  it('is a consumer of its own, apart from the revocation one (the consumer name is part of the inbox key)', () => {
    expect(handler.consumer).toBe('products-team-membership-role-changed');
    expect(handler.eventTypes).toEqual(['identity.product-role-changed']);
  });

  it('removes the agent now a VIEWER from the product teams, as the system, keeping the correlation and naming the event as the cause', async () => {
    access.give(ADA, PRODUCT, 'VIEWER');
    await handler.handle(changed());
    expect(await membersOf()).toEqual([]);
    expect(teams.outbox.map((e) => [e.type, e.actor, e.correlationId, e.causationId])).toEqual([
      ['products.team-member-removed', { type: 'SYSTEM', id: 'product-role-changed' }, 'corr-1', EVENT],
    ]);
  });

  it('leaves the teams alone for a change that keeps at least AGENT', async () => {
    access.give(ADA, PRODUCT, 'AGENT');
    await handler.handle(changed({ agentId: ADA, productId: PRODUCT, from: 'SUPERVISOR', to: 'AGENT' }));
    expect(await membersOf()).toEqual([ADA]);
    expect(teams.outbox).toEqual([]);
  });

  it('keeps the agent when it holds at least AGENT again by the time the downgrade is processed (the current role decides)', async () => {
    access.give(ADA, PRODUCT, 'AGENT');
    await handler.handle(changed());
    expect(await membersOf()).toEqual([ADA]);
  });

  it.each([
    ['a payload without the new role', { agentId: ADA, productId: PRODUCT, from: 'AGENT' }],
    ['an agent that is not an id', { agentId: 'ada', productId: PRODUCT, from: 'AGENT', to: 'VIEWER' }],
    ['a payload with a key the contract does not know', { agentId: ADA, productId: PRODUCT, from: 'AGENT', to: 'VIEWER', email: 'ada@example.test' }],
  ])('refuses %s for good: no retry can repair it', async (_, payload) => {
    await expect(handler.handle(changed(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
    expect(await membersOf()).toEqual([ADA]);
  });

  it('lets a concurrency conflict through, so the dispatcher retries the event', async () => {
    access.give(ADA, PRODUCT, 'VIEWER');
    const conflict = new ConcurrencyError('Team', teamId);
    vi.spyOn(teams, 'save').mockResolvedValue(Err(conflict));
    await expect(handler.handle(changed())).rejects.toBe(conflict);
  });
});
