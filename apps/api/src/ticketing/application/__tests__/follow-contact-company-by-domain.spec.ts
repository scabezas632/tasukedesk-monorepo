import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSlaTermsDirectory, FakeStatusDirectory, slaKeeper, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { Result } from '../../../shared/kernel/result.js';
import { Err } from '../../../shared/kernel/result.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { TicketAlreadyExistsError } from '../../domain/ticketing.errors.js';
import { FollowContactCompanyByDomain } from '../follow-contact-company-by-domain.js';
import type { FollowContactCompanyByDomainCommand } from '../follow-contact-company-by-domain.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const SOLVED = '00000000-0000-7000-8000-0000000000c5';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const JOHN = '00000000-0000-7000-8000-0000000000ca';
const ACME = '00000000-0000-7000-8000-0000000000d1';
const GLOBEX = '00000000-0000-7000-8000-0000000000d2';
const PREMIUM = '00000000-0000-7000-8000-00000000f0a1';
const SECRET_EMAIL = 'jane@acme.example.com';

const system = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'company-domain' } as const;
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };
const DISCARDED = { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-06-01T12:00:00.000Z'), previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } } as const;
const inCategory = (statusCategory: StatusCategory) => ({ type: 'PRODUCT', statusId: STATUS, statusCategory, workflowVersion: 1 }) as const;
const TRIAGE = { type: 'PENDING_TRIAGE' } as const;

/**
 * A store whose save fails once for the ticket named: with a conflict (another writer changed it between the load and the save), or with a duplicate (a unique
 * key of another ticket, which no retry of the event solves).
 */
class ConflictingTickets extends InMemoryTicketRepository {
  conflictOn: string | undefined;
  duplicateOn: string | undefined;

  override save(ticket: Ticket): Promise<Result<void, ConcurrencyError | TicketAlreadyExistsError>> {
    if (ticket.id === this.duplicateOn) {
      this.duplicateOn = undefined;
      return Promise.resolve(Err(new TicketAlreadyExistsError('EXTERNAL_ID')));
    }
    if (ticket.id !== this.conflictOn) return super.save(ticket);
    this.conflictOn = undefined;
    return Promise.resolve(Err(new ConcurrencyError('Ticket', ticket.id)));
  }
}

/** ADR-0092 §2, §5: a company added by domain reaches the contact's tickets without a company, as the system, by the path of ADR-0041 and ADR-0060 §5. */
describe('FollowContactCompanyByDomain', () => {
  let tickets: ConflictingTickets;
  let statuses: FakeStatusDirectory;
  let terms: FakeSlaTermsDirectory;
  let logger: FakeAppLogger;
  let follow: FollowContactCompanyByDomain;
  let clock: FakeClock;
  let contexts: DefaultDomainContextFactory;
  const ids = new FakeIdGenerator();
  let sequence = 0;

  /** Stores a ticket of Jane without a company, with its clocks started, unless the test overrides something of its snapshot. */
  const store = async (override: Partial<TicketSnapshot> = {}): Promise<string> => {
    const ctx = contexts.create({ actor: customer });
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', (sequence += 1))),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: SECRET_EMAIL, companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My invoice is wrong',
        },
        ctx,
      ),
    );
    await slaKeeper(terms).start(opened, ctx);
    const snapshot = { ...opened.toSnapshot(), ...override, version: 0 };
    expectOk(await tickets.save(Ticket.fromSnapshot(snapshot)));
    tickets.outbox.length = 0;
    return snapshot.id;
  };
  const companyOf = async (id: string): Promise<string | null> => (await tickets.findById(id)).unwrap().companyId;
  const versionOf = async (id: string): Promise<number> => (await tickets.findById(id)).unwrap().toSnapshot().version;
  const changes = () => tickets.outbox.filter((e) => e.type === 'ticketing.ticket-company-changed');
  const command = (override: Partial<FollowContactCompanyByDomainCommand> = {}): FollowContactCompanyByDomainCommand => ({
    actor: system, contactId: JANE, companyId: ACME, correlationId: 'corr', causationId: 'cause', ...override,
  });

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-10-15T09:00:00Z'));
    contexts = new DefaultDomainContextFactory(clock, ids);
    tickets = new ConflictingTickets();
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    statuses.set(OTHER_PRODUCT, STATUS, StatusCategory.OPEN);
    terms = new FakeSlaTermsDirectory();
    for (const product of [PRODUCT, OTHER_PRODUCT]) {
      terms.configure(product, slaOn());
      terms.configureCompany(product, ACME, slaOn({ policyId: PREMIUM, targets: { ...slaOn().targets, NORMAL: { firstResponseMinutes: 60, resolutionMinutes: 240 } } }));
    }
    logger = new FakeAppLogger();
    follow = new FollowContactCompanyByDomain(tickets, statuses, new InMemoryUnitOfWork(), contexts, slaKeeper(terms), logger, 2);
  });

  it('puts the company in every ticket of the contact without one, in every product, each with its event from none, as the system', async () => {
    const here = await store();
    const there = await store({ productId: OTHER_PRODUCT });

    expect(expectOk(await follow.execute(command()))).toEqual({ changed: 2 });

    for (const id of [here, there]) expect(await companyOf(id)).toBe(ACME);
    expect(changes().map((e) => [e.aggregateId, e.payload, e.actor, e.correlationId, e.causationId]).sort()).toEqual(
      [[here, PRODUCT], [there, OTHER_PRODUCT]].sort().map(([id, productId]) => [id, { ticketId: id, productId, from: null, to: ACME }, { type: 'SYSTEM', id: 'company-domain' }, 'corr', 'cause']),
    );
    expect(JSON.stringify(tickets.outbox)).not.toContain(SECRET_EMAIL);
  });

  it('recomputes the running clocks from their start with the policy of the company, keeping the elapsed time (ADR-0060 §5)', async () => {
    const id = await store();
    clock.advance({ minutes: 30 });
    expectOk(await follow.execute(command()));
    expect((await tickets.findById(id)).unwrap().slaClocks).toMatchObject({
      policyId: PREMIUM,
      firstResponse: { state: 'RUNNING', targetMinutes: 60, elapsedMinutes: 30, dueAt: new Date('2026-10-15T10:00:00Z') },
      resolution: { targetMinutes: 240 },
    });
  });

  it('also reaches a SOLVED ticket: its stopped resolution takes the policy, a met first response does not change (ADR-0060 §8.9)', async () => {
    const id = await store();
    const ticket = (await tickets.findById(id)).unwrap();
    clock.advance({ minutes: 20 });
    ticket.replyDelivered(clock.now(), StatusCategory.OPEN);
    clock.advance({ minutes: 280 });
    const ctx = contexts.create({ actor: customer }); // its instant is the clock's now
    expectOk(ticket.transitionTo({ statusId: SOLVED, statusCategory: StatusCategory.SOLVED }, ctx));
    await slaKeeper(terms).keep(ticket, ctx);
    expectOk(await tickets.save(ticket));
    statuses.set(PRODUCT, SOLVED, StatusCategory.SOLVED);
    const firstResponse = (await tickets.findById(id)).unwrap().slaClocks?.firstResponse;

    expect(expectOk(await follow.execute(command()))).toEqual({ changed: 1 });

    const clocks = (await tickets.findById(id)).unwrap().slaClocks;
    expect(clocks?.firstResponse).toEqual(firstResponse);
    expect(clocks).toMatchObject({ policyId: PREMIUM, resolution: { state: 'STOPPED', targetMinutes: 240, elapsedMinutes: 300 } });
  });

  it('also reaches a ticket in triage, which has no clocks to recompute', async () => {
    const id = await store({ state: TRIAGE, productId: null, ownerTeamId: null, sla: null });
    expect(expectOk(await follow.execute(command()))).toEqual({ changed: 1 });
    expect(await companyOf(id)).toBe(ACME);
    expect(changes().map((e) => e.payload)).toEqual([{ ticketId: id, productId: null, from: null, to: ACME }]);
  });

  it('leaves alone a ticket that has a company, even another one, a CLOSED one, a discarded one and another contact\'s', async () => {
    const other = await store({ contact: { companyId: GLOBEX, displayName: 'Jane Doe', email: SECRET_EMAIL } });
    const closed = await store({ state: inCategory(StatusCategory.CLOSED) });
    const discarded = await store({ state: DISCARDED });
    const johns = await store({ contactId: JOHN });

    expect(expectOk(await follow.execute(command()))).toEqual({ changed: 0 });

    expect(await companyOf(other)).toBe(GLOBEX);
    for (const id of [closed, discarded, johns]) expect(await companyOf(id)).toBeNull();
    for (const id of [other, closed, discarded, johns]) expect(await versionOf(id)).toBe(1);
    expect(changes()).toEqual([]);
  });

  it('is idempotent: a replay changes nothing, because a ticket with the company no longer has none', async () => {
    const id = await store();
    expectOk(await follow.execute(command()));
    tickets.outbox.length = 0;
    expect(expectOk(await follow.execute(command()))).toEqual({ changed: 0 });
    expect(await versionOf(id)).toBe(2);
    expect(changes()).toEqual([]);
  });

  it('walks more than one page of the contact\'s tickets', async () => {
    const many = [] as string[];
    for (let i = 0; i < 5; i += 1) many.push(await store());
    expect(expectOk(await follow.execute(command()))).toEqual({ changed: 5 });
    for (const id of many) expect(await companyOf(id)).toBe(ACME);
  });

  it('returns a conflict so that the event is retried, and the retry finishes what was left', async () => {
    const [first, second] = [await store(), await store()].sort() as [string, string];
    tickets.conflictOn = second;
    expectErr(await follow.execute(command()), ConcurrencyError);
    expect(await companyOf(first)).toBe(ACME);
    expect(expectOk(await follow.execute(command()))).toEqual({ changed: 1 });
    expect(await companyOf(second)).toBe(ACME);
  });

  it('logs and skips a ticket whose save answers a duplicate, and keeps walking the rest of the contact\'s tickets', async () => {
    const [first, second, third] = [await store(), await store(), await store()].sort() as [string, string, string];
    tickets.duplicateOn = second;
    expect(expectOk(await follow.execute(command()))).toEqual({ changed: 2 });
    expect(await companyOf(first)).toBe(ACME);
    expect(await companyOf(second)).toBeNull();
    expect(await companyOf(third)).toBe(ACME);
    expect(logger.warnings).toEqual([{ event: 'ticket_domain_company_skipped', fields: { code: 'TICKET_ALREADY_EXISTS', ticketId: second, companyId: ACME } }]);
    expect(JSON.stringify(logger.lines())).not.toContain('jane');
  });

  it('logs the contact, the company and how many tickets changed, never an address', async () => {
    await store();
    expectOk(await follow.execute(command()));
    expect(logger.infos).toEqual([{ event: 'tickets_company_followed_by_domain', fields: { contactId: JANE, companyId: ACME, changed: 1 } }]);
    expect(JSON.stringify(logger.lines())).not.toContain('jane');
  });

  it.each([
    ['a contact', { contactId: 'not-an-id' }],
    ['a company', { companyId: 'Acme' }],
  ])('changes nothing for %s that is not an id', async (_, override) => {
    const id = await store();
    expect(expectOk(await follow.execute(command(override)))).toEqual({ changed: 0 });
    expect(await companyOf(id)).toBeNull();
  });
});
