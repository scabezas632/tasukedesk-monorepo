import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import { LINEAR_ISSUE_CREATED, LINEAR_ISSUE_DETACHED, LinearTicketIssue } from '../../../domain/linear-ticket-issue.js';
import type { LinearTicketIssueRepository } from '../../../domain/linear-ticket-issue.repository.js';

export interface LinearTicketIssueRepositoryWorld {
  readonly repository: LinearTicketIssueRepository;
  reset(): Promise<void>;
  /** The events written with the links, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const TICKET_A = '00000000-0000-7000-8000-0000000000c1';
const TICKET_B = '00000000-0000-7000-8000-0000000000c2';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const ISSUE_ID = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const created = { id: ISSUE_ID, identifier: 'ENG-123', url: 'https://linear.app/acme/issue/ENG-123' };

/** The suite both the in-memory and the Mongo ticket issue repository must pass (ADR-0124 §2). */
export function linearTicketIssueRepositoryContract(make: () => Promise<LinearTicketIssueRepositoryWorld>): void {
  let world: LinearTicketIssueRepositoryWorld;
  const clock = new FakeClock(new Date('2026-11-27T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [], teamIds: [] } }));
  const reserved = (ticketId = TICKET_A, projectId: string | null = 'project-1'): LinearTicketIssue =>
    expectOk(LinearTicketIssue.reserve({ ticketId, productId: PRODUCT, linearIssueId: ISSUE_ID, target: { workspaceId: 'org-1', teamId: 'team-1', projectId } }, ctx()));
  const reload = async (ticketId = TICKET_A): Promise<LinearTicketIssue> => (await world.repository.findByTicket(ticketId)).unwrap();

  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  it('answers None for a ticket without an issue, and for a value that is no id', async () => {
    expect((await world.repository.findByTicket(TICKET_A)).isNone()).toBe(true);
    expect((await world.repository.findByTicket('not-an-id')).isNone()).toBe(true);
  });

  it('stores a pending reservation without an event and reads it back whole, by any letter case of the ticket id', async () => {
    const issue = reserved();
    const expected = { ...issue.toSnapshot(), version: 1 };
    expectOk(await world.repository.save(issue));

    expect((await reload(TICKET_A.toUpperCase())).toSnapshot()).toEqual(expected);
    expect(await world.events()).toEqual([]);
  });

  it('keeps the created issue with its event, and a reservation without a project', async () => {
    expectOk(await world.repository.save(reserved(TICKET_A, null)));
    const issue = await reload();
    expectOk(issue.markCreated(created, ctx()));
    expectOk(await world.repository.save(issue));

    expect((await reload()).toSnapshot()).toMatchObject({ status: 'CREATED', identifier: 'ENG-123', url: created.url, projectId: null, createdAt: clock.now(), version: 2 });
    expect((await world.events()).map((event) => event.type)).toEqual([LINEAR_ISSUE_CREATED]);
  });

  it('keeps one that was removed from Linear, created or detached before, without its place', async () => {
    for (const [ticketId, before] of [[TICKET_A, 'CREATED'], [TICKET_B, 'DETACHED']] as const) {
      await world.reset();
      const issue = reserved(ticketId);
      expectOk(issue.markCreated(created, ctx()));
      if (before === 'DETACHED') expectOk(issue.detach(ctx()));
      expect(issue.markRemoved()).toBe(true);
      const expected = { ...issue.toSnapshot(), version: 1 };
      expectOk(await world.repository.save(issue));

      expect((await reload(ticketId)).toSnapshot()).toEqual(expected);
      expect(expected).toMatchObject({ status: 'REMOVED', identifier: null, url: null });
    }
  });

  // ADR-0124 §8: the link of a moved ticket is kept, detached, and still found by either key (every path then sees it is no longer the ticket's issue).
  it('keeps a detached link whole, with its event, found by its ticket and by its Linear issue', async () => {
    expectOk(await world.repository.save(reserved()));
    const issue = await reload();
    expectOk(issue.markCreated(created, ctx()));
    expectOk(await world.repository.save(issue));
    const stored = await reload();
    expectOk(stored.detach(ctx()));
    const expected = { ...stored.toSnapshot(), version: 3 };
    expectOk(await world.repository.save(stored));

    expect((await reload()).toSnapshot()).toEqual(expected);
    expect(expected).toMatchObject({ status: 'DETACHED', detachedAt: clock.now(), identifier: 'ENG-123' });
    expect((await world.repository.findByLinearIssue(ISSUE_ID)).unwrap().toSnapshot()).toEqual(expected);
    expect((await world.events()).map((event) => event.type)).toEqual([LINEAR_ISSUE_CREATED, LINEAR_ISSUE_DETACHED]);
  });

  it('refuses a second reservation of the same ticket, and a write of a stale version', async () => {
    expectOk(await world.repository.save(reserved()));
    expectErr(await world.repository.save(reserved()), ConcurrencyError);

    const first = await reload();
    const second = await reload();
    expectOk(first.markCreated(created, ctx()));
    expectOk(await world.repository.save(first));
    expectOk(second.markCreated(created, ctx()));
    expectErr(await world.repository.save(second), ConcurrencyError);
    expect((await world.events()).map((event) => event.type)).toEqual([LINEAR_ISSUE_CREATED]);
  });

  it('finds a ticket\'s issue by the Linear issue, in any letter case, only in its organization, and answers None for an unknown one or no id', async () => {
    const other = '4a3c2d1e-6f70-4b8c-9d0e-1f2a3b4c5d6e';
    expectOk(await world.repository.save(reserved(TICKET_A)));
    expectOk(await world.repository.save(expectOk(LinearTicketIssue.reserve({ ticketId: TICKET_B, productId: PRODUCT, linearIssueId: other, target: { workspaceId: 'org-1', teamId: 'team-1', projectId: null } }, ctx()))));

    expect((await world.repository.findByLinearIssue(ISSUE_ID)).unwrap().ticketId).toBe(TICKET_A);
    expect((await world.repository.findByLinearIssue(other.toUpperCase())).unwrap().ticketId).toBe(TICKET_B);
    expect((await world.repository.findByLinearIssue('5b4d3e2f-7081-4c9d-8e1f-2a3b4c5d6e7f')).isNone()).toBe(true);
    expect((await world.repository.findByLinearIssue('not an id!')).isNone()).toBe(true);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.repository.findByLinearIssue(ISSUE_ID)).isNone()).toBe(true);
    });
  });

  it('keeps each ticket apart, and each organization apart', async () => {
    expectOk(await world.repository.save(reserved(TICKET_A)));
    expectOk(await world.repository.save(reserved(TICKET_B)));

    expect((await reload(TICKET_B)).ticketId).toBe(TICKET_B);
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.repository.findByTicket(TICKET_A)).isNone()).toBe(true);
    });
  });
}
