import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAgentProductAccess } from '../../../../../test/fakes/fake-products-ports.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryTeamRepository } from '../../../../../test/in-memory/in-memory-team.repository.js';
import { InMemoryUnitOfWork } from '../../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../../test/support/result.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { Err } from '../../../../shared/kernel/result.js';
import { RemoveAgentFromProductTeams } from '../../../application/remove-agent-from-product-teams.js';
import { Team } from '../../../domain/team.js';
import { ProductRoleRevokedHandler } from '../product-role-revoked.handler.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ADA = '00000000-0000-7000-8000-00000000a001';

const revoked = (payload: Record<string, unknown> = { agentId: ADA, productId: PRODUCT, role: 'AGENT' }): EventEnvelope => ({
  id: '00000000-0000-7000-8000-0000000000e1',
  type: 'identity.product-role-revoked',
  schemaVersion: 1,
  occurredAt: new Date('2026-06-01T12:00:00.000Z'),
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

describe('ProductRoleRevokedHandler (the products side of identity.product-role-revoked)', () => {
  let teams: InMemoryTeamRepository;
  let handler: ProductRoleRevokedHandler;
  let teamId: string;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());

  beforeEach(async () => {
    teams = new InMemoryTeamRepository();
    handler = new ProductRoleRevokedHandler(new RemoveAgentFromProductTeams(teams, new FakeAgentProductAccess(), new InMemoryUnitOfWork(), contexts));
    const team = expectOk(Team.create({ productId: PRODUCT, name: 'Help desk', level: 1 }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
    expectOk(team.addMember(ADA, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
    expectOk(await teams.save(team));
    teamId = team.id;
    teams.outbox.length = 0;
  });

  it('is a stable consumer of exactly this event (the consumer name is part of the inbox key)', () => {
    expect(handler.consumer).toBe('products-team-membership');
    expect(handler.eventTypes).toEqual(['identity.product-role-revoked']);
  });

  it('removes the agent from the product teams, as the system, keeping the correlation and naming the event as the cause', async () => {
    await handler.handle(revoked());
    expect((await teams.findById(teamId)).unwrap().toSnapshot().members).toEqual([]);
    expect(teams.outbox.map((e) => [e.type, e.actor, e.correlationId, e.causationId])).toEqual([
      ['products.team-member-removed', { type: 'SYSTEM', id: 'product-role-revoked' }, 'corr-1', '00000000-0000-7000-8000-0000000000e1'],
    ]);
  });

  it.each([
    ['a payload without the product', { agentId: ADA, role: 'AGENT' }],
    ['an agent that is not an id', { agentId: 'ada', productId: PRODUCT, role: 'AGENT' }],
    ['a payload with a key the contract does not know', { agentId: ADA, productId: PRODUCT, role: 'AGENT', email: 'ada@example.test' }],
  ])('refuses %s for good: no retry can repair it', async (_, payload) => {
    await expect(handler.handle(revoked(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
    expect((await teams.findById(teamId)).unwrap().toSnapshot().members).toEqual([ADA]);
  });

  it('lets a concurrency conflict through, so the dispatcher retries the event', async () => {
    const conflict = new ConcurrencyError('Team', teamId);
    vi.spyOn(teams, 'save').mockResolvedValue(Err(conflict));
    await expect(handler.handle(revoked())).rejects.toBe(conflict);
  });
});
