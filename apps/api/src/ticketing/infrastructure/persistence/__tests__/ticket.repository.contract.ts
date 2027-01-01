import type { TicketSplit, TicketSplitsReader } from '../../../application/ports/ticket-splits.reader.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { BusinessCalendar } from '../../../../shared/kernel/business-calendar.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { StatusCategory } from '../../../../shared/kernel/status-category.js';
import { Ticket } from '../../../domain/ticket.js';
import type { OpenTicketInput } from '../../../domain/ticket.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import type { TicketRepository } from '../../../domain/ticket.repository.js';
import type { TicketSlaTerms } from '../../../domain/ticket-sla.js';
import type { TicketCustomFieldValue } from '../../../domain/ticket-custom-fields.js';
import { TicketAlreadyExistsError } from '../../../domain/ticketing.errors.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

export interface TicketRepositoryWorld {
  readonly repository: TicketRepository & TicketSplitsReader;
  reset(): Promise<void>;
  /** How many outbox rows exist: what a failed save must not leave behind. */
  outboxRows(): Promise<number>;
}

export const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
export const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
export const TEAM = '00000000-0000-7000-8000-0000000000b1';
export const STATUS = '00000000-0000-7000-8000-0000000000c1';
export const NEXT_STATUS = '00000000-0000-7000-8000-0000000000c2';
export const CONTACT = '00000000-0000-7000-8000-0000000000cc';
export const COMPANY = '00000000-0000-7000-8000-0000000000dd';
export const TOPIC = '00000000-0000-7000-8000-0000000000f1';
export const AGENT = '00000000-0000-7000-8000-0000000000e1';

/** The suite both the in-memory and the Mongo ticket repository must pass (tdd-workflow, contract tests). */
export function ticketRepositoryContract(make: () => Promise<TicketRepositoryWorld>): void {
  let world: TicketRepositoryWorld;
  let ctx: DomainContext;
  let sequence = 0;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });
  const aTicket = (override: Partial<OpenTicketInput> = {}): Ticket => {
    sequence += 1;
    return expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', sequence)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'API',
          contactId: CONTACT,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: COMPANY },
          firstMessageId: ctx.nextId(),
          firstMessageBody: 'My invoice is wrong',
          ...override,
        },
        ctx,
      ),
    );
  };
  const stored = async (ticket: Ticket): Promise<Ticket> => (await world.repository.findById(ticket.id)).unwrap();

  describe('TicketRepository contract', () => {
    it('persists and reloads every field, the contact snapshot and the dates included, with the version', async () => {
      const ticket = aTicket({ topicId: TOPIC, externalId: 'ext-1', priority: 'HIGH' });
      expectOk(ticket.assign(AGENT, StatusCategory.NEW, ctx));
      expectOk(await world.repository.save(ticket));
      expect((await stored(ticket)).toSnapshot()).toEqual({ ...ticket.toSnapshot(), version: 1 });
    });

    // ADR-0039: what the ticket is about is personal data that must survive a reload exactly, and a rewrite or a clear is an update that must not be lost.
    it('persists the subject and the excerpt, then a rewritten subject, then a cleared one, each with its event', async () => {
      const ticket = aTicket({ subject: '  Factura duplicada ', firstMessageBody: 'Hola,\n  mi factura\testá mal' });
      expectOk(await world.repository.save(ticket));
      expect((await stored(ticket)).toSnapshot()).toMatchObject({ subject: 'Factura duplicada', originalSubject: 'Factura duplicada', excerpt: 'Hola, mi factura está mal' });
      const rewritten = await stored(ticket);
      expectOk(rewritten.changeSubject('Cobro doble', StatusCategory.NEW, ctx));
      expectOk(await world.repository.save(rewritten));
      expect(await world.outboxRows()).toBe(2); // ticket-opened + ticket-subject-changed
      expect((await stored(ticket)).toSnapshot()).toMatchObject({ version: 2, subject: 'Cobro doble', originalSubject: 'Factura duplicada', excerpt: 'Hola, mi factura está mal' }); // ADR-0043: the original never moves
      const cleared = await stored(ticket);
      expectOk(cleared.changeSubject(null, StatusCategory.NEW, ctx));
      expectOk(await world.repository.save(cleared));
      expect((await stored(ticket)).toSnapshot()).toMatchObject({ version: 3, subject: null, originalSubject: 'Factura duplicada' });
    });

    // ADR-0041: the company in the snapshot follows a link made from the ticket, to another company, to none and back; the name and the address stay.
    it('persists a changed company in the contact snapshot, to another one, to none and back, each with its event', async () => {
      const other = '00000000-0000-7000-8000-0000000000de';
      const ticket = aTicket();
      expectOk(await world.repository.save(ticket));
      for (const [version, companyId] of [[2, other], [3, null], [4, COMPANY]] as const) {
        const loaded = await stored(ticket);
        expectOk(loaded.changeContactCompany(companyId, StatusCategory.NEW, ctx));
        expectOk(await world.repository.save(loaded));
        expect((await stored(ticket)).toSnapshot()).toMatchObject({ version, contact: { companyId, displayName: 'Jane Doe', email: 'jane@acme.example.com' } });
      }
      expect(await world.outboxRows()).toBe(4); // ticket-opened + three ticket-company-changed
    });

    it('persists a changed priority, up and down, each with its event', async () => {
      const ticket = aTicket();
      expectOk(await world.repository.save(ticket));
      const raised = await stored(ticket);
      expectOk(raised.changePriority('URGENT', StatusCategory.NEW, ctx));
      expectOk(await world.repository.save(raised));
      const lowered = await stored(ticket);
      expectOk(lowered.changePriority('LOW', StatusCategory.NEW, ctx));
      expectOk(await world.repository.save(lowered));
      expect((await stored(ticket)).toSnapshot()).toMatchObject({ version: 3, priority: 'LOW' });
      expect(await world.outboxRows()).toBe(3); // ticket-opened + two priority changes
    });

    // ADR-0058: the clocks live in the ticket and must reload exactly (fractional minutes and every instant), running, paused and stopped.
    it('persists the SLA clocks: running with their due instants, then paused with none, with the pause of a marked reply, then met', async () => {
      const slaTerms: TicketSlaTerms = {
        policyId: '00000000-0000-7000-8000-00000000f0a1',
        calendar: BusinessCalendar.defaultIn('America/Santiago').unwrap(),
        pauseOnHold: false, measureFirstResponse: true,
        targets: { URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 }, HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 }, NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 }, LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 } },
      };
      const ticket = aTicket();
      expect(ticket.startSlaClocks(slaTerms, ctx)).toBe(true);
      expectOk(await world.repository.save(ticket));
      expect((await stored(ticket)).toSnapshot()).toEqual({ ...ticket.toSnapshot(), version: 1 });
      expect((await stored(ticket)).slaClocks?.resolution.dueAt).toBeInstanceOf(Date);

      const later = { ...ctx, now: new Date('2026-06-01T15:30:20.500Z') }; // a Monday, open in Santiago: 90 minutes and a fraction counted
      const waiting = await stored(ticket);
      expectOk(waiting.transitionTo({ statusId: NEXT_STATUS, statusCategory: StatusCategory.WAITING_CUSTOMER }, later));
      waiting.pauseSlaUntilCustomerWrites();
      waiting.keepSlaClocks(slaTerms, later);
      expectOk(await world.repository.save(waiting));
      expect((await stored(ticket)).toSnapshot()).toEqual({ ...waiting.toSnapshot(), version: 2 });
      expect((await stored(ticket)).slaClocks).toMatchObject({ pausedForCustomerReply: true, resolution: { state: 'PAUSED', dueAt: null } });

      const answered = await stored(ticket);
      answered.replyDelivered(new Date('2026-06-01T15:00:00.000Z'), StatusCategory.WAITING_CUSTOMER);
      answered.keepSlaClocks(slaTerms, later);
      expectOk(await world.repository.save(answered));
      expect((await stored(ticket)).slaClocks?.firstResponse).toMatchObject({ state: 'STOPPED', metAt: new Date('2026-06-01T15:00:00.000Z') });
      expect((await stored(ticket)).toSnapshot()).toEqual({ ...answered.toSnapshot(), version: 3 });
    });

    it('persists the SLA notices a ticket already handled, so a notice is never repeated after a reload (ADR-0058 §5)', async () => {
      const slaTerms: TicketSlaTerms = { policyId: null, calendar: BusinessCalendar.defaultIn('UTC').unwrap(), pauseOnHold: false, measureFirstResponse: true, targets: { URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 }, HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 }, NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 }, LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 } } };
      const ticket = aTicket();
      ticket.startSlaClocks(slaTerms, ctx);
      expectOk(await world.repository.save(ticket));
      const due = await stored(ticket);
      const at = { ...ctx, now: new Date('2026-06-30T12:00:00.000Z') }; // long past both targets
      expect(due.noteSlaNotice({ clock: 'RESOLUTION', kind: 'BREACHED' }, slaTerms, at)).toEqual({ outcome: 'SENT' });
      expectOk(await world.repository.save(due));
      expect((await stored(ticket)).slaClocks?.noticesSent).toEqual(['RESOLUTION.BREACHED']);
      expect((await stored(ticket)).noteSlaNotice({ clock: 'RESOLUTION', kind: 'BREACHED' }, slaTerms, at)).toEqual({ outcome: 'NONE' });
    });

    it('finds the ids of a product\'s tickets whose clocks do not follow its SLA switch yet, in id order (ADR-0058 §8)', async () => {
      const slaTerms: TicketSlaTerms = { policyId: null, calendar: BusinessCalendar.defaultIn('UTC').unwrap(), pauseOnHold: false, measureFirstResponse: true, targets: { URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 }, HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 }, NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 }, LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 } } };
      const [on, suspended, without, elsewhere] = [aTicket(), aTicket(), aTicket(), aTicket({ productId: OTHER_PRODUCT })];
      for (const ticket of [on, suspended, elsewhere]) ticket.startSlaClocks(slaTerms, ctx);
      suspended.followSlaSwitch(false);
      for (const ticket of [on, suspended, without, elsewhere]) expectOk(await world.repository.save(ticket));
      expect(await world.repository.findIdsWithSlaSwitchPending(PRODUCT, false, 10)).toEqual([on.id]);
      expect(await world.repository.findIdsWithSlaSwitchPending(PRODUCT, true, 10)).toEqual([suspended.id]);
      expect(await world.repository.findIdsWithSlaSwitchPending(PRODUCT, true, 10, suspended.id)).toEqual([]);
    });

    it('finds the tickets whose first-response clock does not follow the product switch yet, never those without one, page by page (ADR-0135 §3)', async () => {
      const slaTerms: TicketSlaTerms = { policyId: null, calendar: BusinessCalendar.defaultIn('UTC').unwrap(), pauseOnHold: false, measureFirstResponse: true, targets: { URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 }, HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 }, NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 }, LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 } } };
      const [on, suspended, none, noClocks, elsewhere] = [aTicket(), aTicket(), aTicket(), aTicket(), aTicket({ productId: OTHER_PRODUCT })];
      for (const ticket of [on, suspended, elsewhere]) ticket.startSlaClocks(slaTerms, ctx);
      none.startSlaClocks({ ...slaTerms, measureFirstResponse: false }, ctx);
      suspended.followFirstResponseSwitch(false);
      for (const ticket of [on, suspended, none, noClocks, elsewhere]) expectOk(await world.repository.save(ticket));
      expect(await world.repository.findIdsWithFirstResponseSwitchPending(PRODUCT, false, 10)).toEqual([on.id]);
      expect(await world.repository.findIdsWithFirstResponseSwitchPending(PRODUCT, true, 10)).toEqual([suspended.id]);
      expect(await world.repository.findIdsWithFirstResponseSwitchPending(PRODUCT, true, 10, suspended.id)).toEqual([]);
      expect(await world.repository.findIdsWithSlaSwitchPending(PRODUCT, false, 10)).toEqual([on.id, suspended.id, none.id].sort()); // the whole-SLA switch is untouched by it
    });

    it('finds the open tickets that do not follow the on-hold pause yet, and off also the ones paused without following it (ADR-0168)', async () => {
      const slaTerms: TicketSlaTerms = { policyId: null, calendar: BusinessCalendar.defaultIn('UTC').unwrap(), pauseOnHold: false, measureFirstResponse: true, targets: { URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 }, HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 }, NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 }, LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 } } };
      const [open, following, onHold, solved, without, elsewhere] = [aTicket(), aTicket(), aTicket(), aTicket(), aTicket(), aTicket({ productId: OTHER_PRODUCT })];
      for (const ticket of [open, onHold, solved, elsewhere]) ticket.startSlaClocks(slaTerms, ctx);
      following.startSlaClocks({ ...slaTerms, pauseOnHold: true }, ctx);
      const inCategory = (ticket: Ticket, statusCategory: 'ON_HOLD' | 'SOLVED', paused: boolean): Ticket => {
        const snapshot = ticket.toSnapshot();
        const sla = snapshot.sla!;
        const resolution = paused ? { ...sla.resolution, state: 'PAUSED' as const, dueAt: null } : sla.resolution;
        return Ticket.fromSnapshot({ ...snapshot, state: { ...(snapshot.state as Extract<typeof snapshot.state, { type: 'PRODUCT' }>), statusCategory }, sla: { ...sla, resolution } });
      };
      const [held, done] = [inCategory(onHold, 'ON_HOLD', true), inCategory(solved, 'SOLVED', false)];
      for (const ticket of [open, following, held, done, without, elsewhere]) expectOk(await world.repository.save(ticket));
      expect(await world.repository.findIdsWithHoldPauseSwitchPending(PRODUCT, true, 10)).toEqual([open.id, held.id].sort());
      expect(await world.repository.findIdsWithHoldPauseSwitchPending(PRODUCT, false, 10)).toEqual([following.id, held.id].sort());
      expect(await world.repository.findIdsWithHoldPauseSwitchPending(PRODUCT, false, 10, [following.id, held.id].sort()[1])).toEqual([]);
      expect((await stored(following)).slaClocks?.pauseOnHoldFollowed).toBe(true);
    });

    it('persists that the clocks of a ticket are suspended while its product has the SLA off (ADR-0058 §8)', async () => {
      const slaTerms: TicketSlaTerms = { policyId: null, calendar: BusinessCalendar.defaultIn('UTC').unwrap(), pauseOnHold: false, measureFirstResponse: true, targets: { URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 }, HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 }, NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 }, LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 } } };
      const ticket = aTicket();
      ticket.startSlaClocks(slaTerms, ctx);
      expect(ticket.followSlaSwitch(false)).toBe(true);
      expectOk(await world.repository.save(ticket));
      expect((await stored(ticket)).slaClocks?.suspended).toBe(true);
    });

    // ADR-0135 §5: a ticket without a first-response clock, or with it suspended on its own, is stored and read back as it is, with its derived fields.
    it.each([
      ['has no first-response clock', (sla: NonNullable<ReturnType<Ticket['toSnapshot']>['sla']>) => ({ ...sla, firstResponse: null })],
      ['has its first-response clock suspended', (sla: NonNullable<ReturnType<Ticket['toSnapshot']>['sla']>) => ({ ...sla, firstResponseSuspended: true })],
    ])('persists a ticket that %s (ADR-0135 §5)', async (_name, change) => {
      const slaTerms: TicketSlaTerms = { policyId: null, calendar: BusinessCalendar.defaultIn('UTC').unwrap(), pauseOnHold: false, measureFirstResponse: true, targets: { URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 }, HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 }, NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 }, LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 } } };
      const started = aTicket();
      started.startSlaClocks(slaTerms, ctx);
      const snapshot = started.toSnapshot();
      const ticket = Ticket.fromSnapshot({ ...snapshot, sla: change(snapshot.sla as NonNullable<typeof snapshot.sla>) });
      expectOk(await world.repository.save(ticket));
      expect((await stored(ticket)).slaClocks).toEqual(ticket.slaClocks);
      expect((await stored(ticket)).slaClocks?.resolution).toEqual(started.slaClocks?.resolution);
    });

    it('finds the ids of a product\'s tickets with a clock running since before an instant, in id order and up to a limit (ADR-0059 §3)', async () => {
      const slaTerms: TicketSlaTerms = { policyId: null, calendar: BusinessCalendar.defaultIn('UTC').unwrap(), pauseOnHold: false, measureFirstResponse: true, targets: { URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 }, HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 }, NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 }, LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 } } };
      const running = [aTicket(), aTicket(), aTicket()];
      for (const ticket of running) ticket.startSlaClocks(slaTerms, ctx); // running since their creation (ctx.now)
      const paused = aTicket();
      paused.startSlaClocks(slaTerms, ctx);
      expectOk(paused.transitionTo({ statusId: NEXT_STATUS, statusCategory: StatusCategory.WAITING_CUSTOMER }, ctx));
      paused.keepSlaClocks(slaTerms, ctx);
      const without = aTicket();
      const elsewhere = aTicket({ productId: OTHER_PRODUCT });
      elsewhere.startSlaClocks(slaTerms, ctx);
      for (const ticket of [...running, paused, without, elsewhere]) expectOk(await world.repository.save(ticket));

      const later = new Date(ctx.now.getTime() + 1);
      const ids = running.map((ticket) => ticket.id).sort();
      expect(await world.repository.findIdsWithSlaRunningSince(PRODUCT, later, 10)).toEqual(ids);
      expect(await world.repository.findIdsWithSlaRunningSince(PRODUCT, later, 2)).toEqual(ids.slice(0, 2));
      expect(await world.repository.findIdsWithSlaRunningSince(PRODUCT, later, 10, ids[0])).toEqual(ids.slice(1)); // after a cursor
      expect(await world.repository.findIdsWithSlaRunningSince(PRODUCT, ctx.now, 10)).toEqual([]); // running since exactly then: not before it
      expect(await world.repository.findIdsWithSlaRunningSince('not-an-id', later, 10)).toEqual([]);
    });

    // ADR-0065 §1: the tickets a deactivated agent is unassigned from: assigned to them, neither CLOSED nor discarded, newest first, a page after a position.
    it('finds the positions of the tickets assigned to an agent that are neither CLOSED nor discarded, newest first, up to a limit and after a position', async () => {
      const OTHER_AGENT = '00000000-0000-7000-8000-0000000000e2';
      const assigned = (category: StatusCategory = StatusCategory.NEW, agentId = AGENT, at = ctx.now): Ticket => {
        const ticket = aTicket();
        expectOk(ticket.assign(agentId, StatusCategory.NEW, ctx));
        if (category !== StatusCategory.NEW) expectOk(ticket.transitionTo({ statusId: NEXT_STATUS, statusCategory: category }, ctx));
        return Ticket.fromSnapshot({ ...ticket.toSnapshot(), createdAt: at });
      };
      const minute = (n: number) => new Date(ctx.now.getTime() + n * 60_000);
      const [oldest, solved, sameInstantA, sameInstantB] = [assigned(StatusCategory.NEW, AGENT, minute(0)), assigned(StatusCategory.SOLVED, AGENT, minute(1)), assigned(StatusCategory.OPEN, AGENT, minute(2)), assigned(StatusCategory.WAITING_CUSTOMER, AGENT, minute(2))];
      const closed = assigned(StatusCategory.CLOSED, AGENT, minute(3));
      const discarded = assigned(StatusCategory.NEW, AGENT, minute(4));
      expectOk(discarded.discard('SPAM', ctx));
      const someoneElses = assigned(StatusCategory.NEW, OTHER_AGENT, minute(5));
      const nobodys = aTicket();
      for (const ticket of [oldest, solved, sameInstantA, sameInstantB, closed, discarded, someoneElses, nobodys]) expectOk(await world.repository.save(ticket));

      const tied = [sameInstantA, sameInstantB].map((ticket) => ticket.id).sort().reverse(); // the same instant: the greater id first
      const expected = [...tied, solved.id, oldest.id];
      const positions = await world.repository.findPositionsAssignedTo(AGENT, 10);
      expect(positions.map((position) => position.id)).toEqual(expected);
      expect(positions[2]).toEqual({ id: solved.id, createdAt: minute(1) });
      expect((await world.repository.findPositionsAssignedTo(AGENT, 2)).map((position) => position.id)).toEqual(expected.slice(0, 2));
      for (let index = 0; index < expected.length; index += 1) {
        const after = positions[index] as (typeof positions)[number];
        expect((await world.repository.findPositionsAssignedTo(AGENT, 10, after)).map((position) => position.id)).toEqual(expected.slice(index + 1)); // after each position, the tie included
      }
      expect((await world.repository.findPositionsAssignedTo(AGENT.toUpperCase(), 10)).map((position) => position.id)).toEqual(expected);
      expect(await world.repository.findPositionsAssignedTo('not-an-id', 10)).toEqual([]);
      expect(await world.repository.findPositionsAssignedTo(AGENT, 10, { id: 'not-an-id', createdAt: minute(0) })).toEqual([]);
      expect(await inTenant(OTHER_TENANT_ID, () => world.repository.findPositionsAssignedTo(AGENT, 10))).toEqual([]);
    });

    // ADR-0092 §2: the tickets a company added by domain reaches: the contact's, in every product and in triage, without a company, neither CLOSED nor discarded.
    it('finds the ids of a contact\'s tickets without a company that are neither CLOSED nor discarded, in every product and triage, in id order after a cursor', async () => {
      const OTHER_CONTACT = '00000000-0000-7000-8000-0000000000cd';
      const without = { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null };
      const moved = (category: StatusCategory): Ticket => {
        const ticket = aTicket({ contact: without });
        expectOk(ticket.transitionTo({ statusId: NEXT_STATUS, statusCategory: category }, ctx));
        return ticket;
      };
      const [fresh, elsewhere, solved, closed, discarded, withCompany, someoneElses] = [
        aTicket({ contact: without }),
        aTicket({ contact: without, productId: OTHER_PRODUCT }),
        moved(StatusCategory.SOLVED),
        moved(StatusCategory.CLOSED),
        aTicket({ contact: without }),
        aTicket(),
        aTicket({ contact: without, contactId: OTHER_CONTACT }),
      ];
      expectOk(discarded.discard('SPAM', ctx));
      const triage = expectOk(Ticket.openInTriage({ number: expectOk(TicketNumber.of('TRI', 1)), source: 'EMAIL', contactId: CONTACT, contact: without, firstMessageId: ctx.nextId(), firstMessageBody: 'Hola' }, ctx));
      for (const ticket of [fresh, elsewhere, solved, closed, discarded, withCompany, someoneElses, triage]) expectOk(await world.repository.save(ticket));

      const expected = [fresh, elsewhere, solved, triage].map((ticket) => ticket.id).sort();
      expect(await world.repository.findIdsOfContactWithoutCompany(CONTACT, 10)).toEqual(expected);
      expect(await world.repository.findIdsOfContactWithoutCompany(CONTACT, 2)).toEqual(expected.slice(0, 2));
      expect(await world.repository.findIdsOfContactWithoutCompany(CONTACT, 10, expected[1])).toEqual(expected.slice(2));
      expect(await world.repository.findIdsOfContactWithoutCompany(CONTACT.toUpperCase(), 10)).toEqual(expected);
      expect(await world.repository.findIdsOfContactWithoutCompany('not-an-id', 10)).toEqual([]);
      expect(await world.repository.findIdsOfContactWithoutCompany(CONTACT, 10, 'not-an-id')).toEqual([]);
      expect(await inTenant(OTHER_TENANT_ID, () => world.repository.findIdsOfContactWithoutCompany(CONTACT, 10))).toEqual([]);
    });

    // ADR-0142 §2, §5: the tickets a pass takes to the current version: the product's, in its work (not CLOSED, not discarded, not in triage), with a LOWER version.
    describe('the tickets below a workflow version (ADR-0142)', () => {
      const MIGRATION = '00000000-0000-7000-8000-0000000000a9';
      const otherStatus = '00000000-0000-7000-8000-0000000000c3';
      const at = (workflowVersion: number, override: Partial<OpenTicketInput> = {}): Ticket => aTicket({ workflowVersion, ...override });
      const moved = (ticket: Ticket, category: StatusCategory, statusId = NEXT_STATUS): Ticket => {
        expectOk(ticket.transitionTo({ statusId, statusCategory: category }, ctx));
        return ticket;
      };
      const saveAll = async (tickets: readonly Ticket[]): Promise<void> => {
        for (const ticket of tickets) expectOk(await world.repository.save(ticket));
      };

      it('reads the positions of the product\'s tickets in work with a lower version, by version and then id, after a cursor, and skips the rest', async () => {
        const [v1a, v1b, v2, solved] = [at(1), at(1), at(2), moved(at(1), StatusCategory.SOLVED)];
        const [current, newer, closed, discarded, elsewhere] = [at(3), at(4), moved(at(1), StatusCategory.CLOSED), at(1), at(1, { productId: OTHER_PRODUCT })];
        expectOk(discarded.discard('SPAM', ctx));
        const triage = expectOk(Ticket.openInTriage({ number: expectOk(TicketNumber.of('TRI', 1)), source: 'EMAIL', contactId: CONTACT, contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null }, firstMessageId: ctx.nextId(), firstMessageBody: 'Hola' }, ctx));
        await saveAll([v1a, v1b, v2, solved, current, newer, closed, discarded, elsewhere, triage]);

        const ofVersion1 = [v1a, v1b, solved].map((ticket) => ticket.id).sort();
        const expected = [...ofVersion1.map((id) => ({ id, workflowVersion: 1 })), { id: v2.id, workflowVersion: 2 }];
        expect(await world.repository.findPositionsBelowWorkflowVersion(PRODUCT, 3, 10)).toEqual(expected);
        expect(await world.repository.findPositionsBelowWorkflowVersion(PRODUCT.toUpperCase(), 3, 10)).toEqual(expected);
        expect(await world.repository.findPositionsBelowWorkflowVersion(PRODUCT, 3, 2)).toEqual(expected.slice(0, 2));
        for (let index = 0; index < expected.length; index += 1) {
          expect(await world.repository.findPositionsBelowWorkflowVersion(PRODUCT, 3, 10, expected[index])).toEqual(expected.slice(index + 1)); // after each position, the tie included
        }
        expect(await world.repository.findPositionsBelowWorkflowVersion(PRODUCT, 2, 10)).toEqual(expected.slice(0, 3)); // below 2: version 1 only
        expect(await world.repository.findPositionsBelowWorkflowVersion(PRODUCT, 1, 10)).toEqual([]);
        expect(await world.repository.findPositionsBelowWorkflowVersion('not-an-id', 3, 10)).toEqual([]);
        expect(await world.repository.findPositionsBelowWorkflowVersion(PRODUCT, 3, 10, { id: 'not-an-id', workflowVersion: 1 })).toEqual([]);
        expect(await inTenant(OTHER_TENANT_ID, () => world.repository.findPositionsBelowWorkflowVersion(PRODUCT, 3, 10))).toEqual([]);
      });

      it('leaves the set a ticket that took the version, so a walk that reads again never meets it', async () => {
        const [first, second] = [at(1), at(1)];
        await saveAll([first, second]);
        const loaded = await stored(first);
        expectOk(loaded.adoptWorkflowVersion({ toVersion: 2, migrationId: MIGRATION }, ctx));
        expectOk(await world.repository.save(loaded));
        expect((await world.repository.findPositionsBelowWorkflowVersion(PRODUCT, 2, 10)).map((position) => position.id)).toEqual([second.id]);
        expect((await stored(first)).toSnapshot().state).toMatchObject({ workflowVersion: 2 });
      });

      it('counts them by the status they are in, the SOLVED ones included, and none of the ones out of the set', async () => {
        const [a1, a2, a3, b1, solved] = [at(1), at(1), at(2), moved(at(1), StatusCategory.OPEN, otherStatus), moved(at(1), StatusCategory.SOLVED, NEXT_STATUS)];
        const [closed, newer, elsewhere] = [moved(at(1), StatusCategory.CLOSED, otherStatus), at(3), at(1, { productId: OTHER_PRODUCT })];
        await saveAll([a1, a2, a3, b1, solved, closed, newer, elsewhere]);
        const counts = await world.repository.countBelowWorkflowVersionByStatus(PRODUCT, 3);
        expect([...counts].sort((x, y) => x.statusId.localeCompare(y.statusId))).toEqual([
          { statusId: STATUS, count: 3 },
          { statusId: NEXT_STATUS, count: 1 },
          { statusId: otherStatus, count: 1 },
        ]);
        expect(await world.repository.countBelowWorkflowVersionByStatus(PRODUCT, 1)).toEqual([]);
        expect(await world.repository.countBelowWorkflowVersionByStatus('not-an-id', 3)).toEqual([]);
        expect(await inTenant(OTHER_TENANT_ID, () => world.repository.countBelowWorkflowVersionByStatus(PRODUCT, 3))).toEqual([]);
      });
    });

    it('persists the group, the alias and the label a ticket entered through, and none for a ticket that entered otherwise (ADR-0116 §8)', async () => {
      const entered = aTicket({ groupId: '00000000-0000-7000-8000-0000000000a5', aliasId: '00000000-0000-7000-8000-0000000000a6', aliasLabel: 'Facturación' });
      const other = aTicket();
      expectOk(await world.repository.save(entered));
      expectOk(await world.repository.save(other));
      expect((await stored(entered)).toSnapshot()).toEqual({ ...entered.toSnapshot(), version: 1 });
      expect((await stored(other)).toSnapshot()).toMatchObject({ groupId: null, aliasId: null, aliasLabel: null });
    });

    it('persists the system context a ticket was opened with, every member included, and none for a ticket without one (ADR-0118 §8)', async () => {
      const systemContext = { sourcePage: { url: 'https://app.example.com/obras/12', title: 'Planos' }, browser: 'Chrome 131', os: 'Windows', viewport: { width: 1280, height: 720 }, language: 'es-CL', widgetVersion: '0.11.0' };
      const partial = { sourcePage: null, browser: null, os: null, viewport: null, language: 'es', widgetVersion: null };
      const [full, some, none] = [aTicket({ systemContext }), aTicket({ systemContext: partial }), aTicket()];
      for (const ticket of [full, some, none]) expectOk(await world.repository.save(ticket));
      expect((await stored(full)).toSnapshot()).toEqual({ ...full.toSnapshot(), version: 1 });
      expect((await stored(some)).systemContext).toEqual(partial);
      expect((await stored(none)).systemContext).toBeNull();
    });

    it('persists the custom field values of every type with their type, fill and trust, a SELECT with its label, and none for a ticket without them (ADR-0118 §3)', async () => {
      const customFields: TicketCustomFieldValue[] = [
        { fieldId: '00000000-0000-7000-8000-00000000f101', key: 'project', type: 'TEXT', fill: 'MANUAL', value: 'Las Condes' },
        { fieldId: '00000000-0000-7000-8000-00000000f102', key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'app', label: 'App móvil' },
        { fieldId: '00000000-0000-7000-8000-00000000f103', key: 'floors', type: 'NUMBER', fill: 'MANUAL', value: 12.5 },
        { fieldId: '00000000-0000-7000-8000-00000000f104', key: 'urgent', type: 'CHECKBOX', fill: 'MANUAL', value: false },
        { fieldId: '00000000-0000-7000-8000-00000000f105', key: 'since', type: 'DATE', fill: 'MANUAL', value: '2026-05-01' },
        { fieldId: '00000000-0000-7000-8000-00000000f106', key: 'modules', type: 'MULTI_SELECT', fill: 'SUGGESTED', value: ['a', 'b'], label: ['Módulo A', 'Módulo B'] },
        { fieldId: '00000000-0000-7000-8000-00000000f107', key: 'plan', type: 'TEXT', fill: 'CONTEXT', trust: 'TOKEN', value: 'pro' },
        { fieldId: '00000000-0000-7000-8000-00000000f108', key: 'legacy', fill: 'MANUAL', value: 'written before phase 3' },
      ];
      const [full, none] = [aTicket({ customFields }), aTicket()];
      for (const ticket of [full, none]) expectOk(await world.repository.save(ticket));
      expect((await stored(full)).toSnapshot()).toEqual({ ...full.toSnapshot(), version: 1 });
      expect((await stored(full)).customFields).toEqual(customFields);
      expect((await stored(none)).customFields).toEqual([]);
    });

    it('persists a ticket without a company, a topic, an external id or an assignee', async () => {
      const ticket = aTicket({ contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null } });
      expectOk(await world.repository.save(ticket));
      expect((await stored(ticket)).toSnapshot()).toMatchObject({ topicId: null, externalId: null, assigneeId: null, contact: { companyId: null } });
    });

    it('answers None for an unknown id and for a value that is not an id', async () => {
      expectOk(await world.repository.save(aTicket()));
      expect((await world.repository.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
      expect((await world.repository.findById('not-a-uuid')).isNone()).toBe(true);
    });

    it('finds several tickets at once by id, in any spelling, passing by unknown ids and values that are not ids', async () => {
      const [a, b] = [aTicket(), aTicket()];
      expectOk(await world.repository.save(a));
      expectOk(await world.repository.save(b));
      expectOk(await world.repository.save(aTicket()));
      const found = await world.repository.findByIds([b.id.toUpperCase(), 'not-a-uuid', a.id, '00000000-0000-7000-8000-0000000000ff', a.id]);
      expect(found.map((ticket) => ticket.id).sort()).toEqual([a.id, b.id].sort());
      expect(await world.repository.findByIds([])).toEqual([]);
    });

    // UUID text is case insensitive: another spelling of an id is the same ticket (an id with letters, so the two spellings differ).
    it('finds a ticket whatever the letter case of its id', async () => {
      const id = '00000000-0000-7000-8000-0000000000ab';
      expectOk(await world.repository.save(Ticket.fromSnapshot({ ...aTicket().toSnapshot(), id })));
      expect((await world.repository.findById(id.toUpperCase())).unwrap().id).toBe(id);
    });

    it('saves again with the loaded version, bumping it, and records the events of each save once', async () => {
      const ticket = aTicket();
      expectOk(await world.repository.save(ticket));
      expect(await world.outboxRows()).toBe(1); // ticket-opened
      const loaded = await stored(ticket);
      expectOk(loaded.assign(AGENT, StatusCategory.NEW, ctx));
      expectOk(await world.repository.save(loaded));
      expect(await world.outboxRows()).toBe(2); // + ticket-assigned
      expect((await stored(ticket)).toSnapshot()).toMatchObject({ version: 2, assigneeId: AGENT });
    });

    it('saves a ticket that moved to another status with its new status and category, and the event of the move, once', async () => {
      const ticket = aTicket();
      expectOk(await world.repository.save(ticket));
      const loaded = await stored(ticket);
      const movedAt = new Date(ctx.now.getTime() + 60_000);
      expectOk(loaded.transitionTo({ statusId: NEXT_STATUS, statusCategory: StatusCategory.OPEN }, { ...ctx, now: movedAt }));
      expectOk(await world.repository.save(loaded));
      expect(await world.outboxRows()).toBe(2); // ticket-opened + ticket-status-changed
      expect((await stored(ticket)).toSnapshot()).toMatchObject({ version: 2, state: { type: 'PRODUCT', statusId: NEXT_STATUS, statusCategory: 'OPEN', workflowVersion: 1 }, statusChangedAt: movedAt });
    });

    it('persists the resolution cycle and satisfaction survey suppress flag (ADR-0086)', async () => {
      const ticket = aTicket();
      const solvedAt = new Date(ctx.now.getTime() + 60_000);
      expectOk(ticket.transitionTo({ statusId: NEXT_STATUS, statusCategory: StatusCategory.SOLVED }, { ...ctx, now: solvedAt }));
      expectOk(ticket.setSatisfactionSurveySuppressed(true, StatusCategory.SOLVED, { ...ctx, now: solvedAt }));
      expectOk(await world.repository.save(ticket));
      const loaded = await stored(ticket);
      expect(loaded.toSnapshot()).toMatchObject({ resolutionCycle: 1, satisfactionSurveySuppressed: true });
      expectOk(loaded.setSatisfactionSurveySuppressed(false, StatusCategory.SOLVED, { ...ctx, now: new Date(solvedAt.getTime() + 1) }));
      expectOk(await world.repository.save(loaded));
      expect((await stored(ticket)).toSnapshot().satisfactionSurveySuppressed).toBe(false);
    });

    // ADR-0125 §2: the escalation window ticketing tracks survives a reload, what it remembers too, and closing it sticks.
    it('persists the escalation window a ticket tracks, what it remembers, and its closing', async () => {
      const ticket = aTicket();
      expect(ticket.escalationWindow).toBeNull();
      ticket.keepEscalationWindowOpen(false);
      expectOk(await world.repository.save(ticket));
      const opened = await stored(ticket);
      expect(opened.escalationWindow).toEqual({ anyResolved: false });
      opened.keepEscalationWindowOpen(true);
      expectOk(await world.repository.save(opened));
      const remembered = await stored(ticket);
      expect(remembered.escalationWindow).toEqual({ anyResolved: true });
      remembered.closeEscalationWindow();
      expectOk(await world.repository.save(remembered));
      expect((await stored(ticket)).escalationWindow).toBeNull();
    });

    // ADR-0091 §2: the tags of a ticket survive a reload, in their order, and taking them all out sticks.
    it('persists the tags of a ticket in their order, and their removal', async () => {
      const [churn, migration] = ['00000000-0000-7000-8000-00000000a0a1', '00000000-0000-7000-8000-00000000a0a2'];
      const ticket = aTicket();
      expectOk(ticket.changeTags({ add: [migration, churn], remove: [] }, ctx));
      expectOk(await world.repository.save(ticket));
      const loaded = await stored(ticket);
      expect(loaded.toSnapshot().tagIds).toEqual([migration, churn]);
      expectOk(loaded.changeTags({ add: [], remove: [churn, migration] }, ctx));
      expectOk(await world.repository.save(loaded));
      expect((await stored(ticket)).toSnapshot().tagIds).toEqual([]);
    });

    // ADR-0173 §5: the bulletin of a ticket survives a reload, and taking the link away sticks.
    it('persists the bulletin a ticket is linked to, and its removal', async () => {
      const INCIDENT = '00000000-0000-7000-8000-00000000b001';
      const ticket = aTicket();
      expectOk(ticket.changeBulletin(INCIDENT, StatusCategory.NEW, ctx));
      expectOk(await world.repository.save(ticket));
      const loaded = await stored(ticket);
      expect(loaded.bulletinId).toBe(INCIDENT);
      expectOk(loaded.changeBulletin(null, StatusCategory.NEW, ctx));
      expectOk(await world.repository.save(loaded));
      expect((await stored(ticket)).bulletinId).toBeNull();
    });

    // ADR-0072 §6: the start of the retention of the attachments survives a reload, and a move back to work clears it in the store too.
    it('persists when the retention of a ticket started, and its clearing when the ticket goes back to work', async () => {
      const ticket = aTicket();
      const solvedAt = new Date(ctx.now.getTime() + 60_000);
      expectOk(ticket.transitionTo({ statusId: NEXT_STATUS, statusCategory: StatusCategory.SOLVED }, { ...ctx, now: solvedAt }));
      expectOk(await world.repository.save(ticket));
      const loaded = await stored(ticket);
      expect(loaded.toSnapshot().retentionStartsAt).toEqual(solvedAt);
      expectOk(loaded.transitionTo({ statusId: STATUS, statusCategory: StatusCategory.OPEN }, { ...ctx, now: new Date(solvedAt.getTime() + 60_000) }));
      expectOk(await world.repository.save(loaded));
      expect((await stored(ticket)).toSnapshot().retentionStartsAt).toBeNull();
    });

    // ADR-0107 §15: when the ticket was solved survives a reload, and a reopening clears it in the store too.
    it('persists when the ticket was solved, and its clearing when the ticket goes back to work', async () => {
      const ticket = aTicket();
      const solvedAt = new Date(ctx.now.getTime() + 60_000);
      expectOk(ticket.transitionTo({ statusId: NEXT_STATUS, statusCategory: StatusCategory.SOLVED }, { ...ctx, now: solvedAt }));
      expectOk(await world.repository.save(ticket));
      const loaded = await stored(ticket);
      expect(loaded.toSnapshot().solvedAt).toEqual(solvedAt);
      expectOk(loaded.transitionTo({ statusId: STATUS, statusCategory: StatusCategory.OPEN }, { ...ctx, now: new Date(solvedAt.getTime() + 60_000) }));
      expectOk(await world.repository.save(loaded));
      expect((await stored(ticket)).toSnapshot().solvedAt).toBeNull();
    });

    // ADR-0072 §7: the expiry walks the tickets whose retention started before the cutoff, a page at a time, oldest start first.
    it('walks the tickets whose retention started before an instant, oldest first, then by id, after a cursor', async () => {
      const resolvedAt = (minutes: number): Date => new Date(ctx.now.getTime() + minutes * 60_000);
      const resolved = async (minutes: number, id?: string): Promise<Ticket> => {
        const opened = aTicket();
        const ticket = id === undefined ? opened : Ticket.fromSnapshot({ ...opened.toSnapshot(), id });
        expectOk(ticket.transitionTo({ statusId: NEXT_STATUS, statusCategory: StatusCategory.SOLVED }, { ...ctx, now: resolvedAt(minutes) }));
        expectOk(await world.repository.save(ticket));
        return ticket;
      };
      const late = await resolved(30);
      const tiedB = await resolved(10, '00000000-0000-7000-8000-00000000f0b2');
      const tiedA = await resolved(10, '00000000-0000-7000-8000-00000000f0b1');
      const early = await resolved(5);
      await resolved(60); // at the cutoff: not before it
      expectOk(await world.repository.save(aTicket())); // open: its retention has not started
      const reopened = await resolved(1);
      const back = await stored(reopened);
      expectOk(back.transitionTo({ statusId: STATUS, statusCategory: StatusCategory.OPEN }, { ...ctx, now: resolvedAt(2) }));
      expectOk(await world.repository.save(back));

      const all = await world.repository.findRetentionStartedBefore(resolvedAt(60), 10);
      expect(all).toEqual([
        { id: early.id, retentionStartsAt: resolvedAt(5) },
        { id: tiedA.id, retentionStartsAt: resolvedAt(10) },
        { id: tiedB.id, retentionStartsAt: resolvedAt(10) },
        { id: late.id, retentionStartsAt: resolvedAt(30) },
      ]);
      expect((await world.repository.findRetentionStartedBefore(resolvedAt(60), 2)).map((ticket) => ticket.id)).toEqual([early.id, tiedA.id]);
      for (let index = 0; index < all.length; index += 1) {
        const after = all[index] as (typeof all)[number];
        expect(await world.repository.findRetentionStartedBefore(resolvedAt(60), 10, after)).toEqual(all.slice(index + 1)); // after each one, the tie included
      }
      expect(await world.repository.findRetentionStartedBefore(resolvedAt(60), 10, { id: 'not-an-id', retentionStartsAt: resolvedAt(5) })).toEqual([]);
      expect(await world.repository.findRetentionStartedBefore(resolvedAt(5), 10)).toEqual([]);
      expect(await inTenant(OTHER_TENANT_ID, () => world.repository.findRetentionStartedBefore(resolvedAt(60), 10))).toEqual([]);
    });

    // ADR-0191 §5: no period deletes what is frozen.
    it('leaves a frozen ticket out of that walk, and names the frozen ones of the organization', async () => {
      const solved = async (frozenAt: Date | null): Promise<string> => {
        const ticket = aTicket();
        expectOk(ticket.transitionTo({ statusId: NEXT_STATUS, statusCategory: StatusCategory.SOLVED }, ctx));
        expectOk(await world.repository.save(Ticket.fromSnapshot({ ...ticket.toSnapshot(), version: 0, frozenAt })));
        return ticket.id;
      };
      const [free, frozen, alsoFrozen] = [await solved(null), await solved(ctx.now), await solved(ctx.now)];
      const later = new Date(ctx.now.getTime() + 60_000);
      expect((await world.repository.findRetentionStartedBefore(later, 10)).map(({ id }) => id)).toEqual([free]);
      expect([...(await world.repository.findFrozenIds())].sort()).toEqual([frozen, alsoFrozen].sort());
      expect(await inTenant(OTHER_TENANT_ID, () => world.repository.findFrozenIds())).toEqual([]);
    });

    // ADR-0085 §1, §4: the hourly check of a rule by time walks the tickets of a product that entered their status before a cutoff, oldest first.
    it('walks the tickets of a product that entered their current status before an instant, not closed, oldest first, then by id, after a cursor', async () => {
      const at = (minutes: number): Date => new Date(ctx.now.getTime() + minutes * 60_000);
      const movedAt = async (minutes: number, move: { statusId: string; statusCategory: StatusCategory }, override: Partial<OpenTicketInput> = {}, id?: string): Promise<Ticket> => {
        const opened = aTicket(override);
        const ticket = id === undefined ? opened : Ticket.fromSnapshot({ ...opened.toSnapshot(), id });
        expectOk(ticket.transitionTo(move, { ...ctx, now: at(minutes) }));
        expectOk(await world.repository.save(ticket));
        return ticket;
      };
      const solved = { statusId: NEXT_STATUS, statusCategory: StatusCategory.SOLVED };
      const late = await movedAt(30, solved);
      const tiedB = await movedAt(10, solved, {}, '00000000-0000-7000-8000-00000000f0b2');
      const tiedA = await movedAt(10, solved, {}, '00000000-0000-7000-8000-00000000f0b1');
      const waiting = await movedAt(5, { statusId: TOPIC, statusCategory: StatusCategory.WAITING_CUSTOMER });
      await movedAt(60, solved); // at the cutoff: not before it
      await movedAt(3, { statusId: NEXT_STATUS, statusCategory: StatusCategory.CLOSED }); // closed: never looked at by time
      await movedAt(3, solved, { productId: OTHER_PRODUCT });
      const gone = aTicket(); // NEW, entered at the start: discarded, it leaves the product's work
      expectOk(gone.discard('NOT_SUPPORT', { ...ctx, now: at(4) }));
      expectOk(await world.repository.save(gone));
      const enteredBefore = at(60);

      const all = await world.repository.findEnteredStatusBefore({ productId: PRODUCT, enteredBefore, statusCategory: null, statusId: null }, 10);
      expect(all).toEqual([
        { id: waiting.id, statusChangedAt: at(5) },
        { id: tiedA.id, statusChangedAt: at(10) },
        { id: tiedB.id, statusChangedAt: at(10) },
        { id: late.id, statusChangedAt: at(30) },
      ]);
      expect((await world.repository.findEnteredStatusBefore({ productId: PRODUCT, enteredBefore, statusCategory: null, statusId: null }, 2)).map((ticket) => ticket.id)).toEqual([waiting.id, tiedA.id]);
      for (let index = 0; index < all.length; index += 1) {
        const after = all[index] as (typeof all)[number];
        expect(await world.repository.findEnteredStatusBefore({ productId: PRODUCT, enteredBefore, statusCategory: null, statusId: null }, 10, after)).toEqual(all.slice(index + 1)); // the tie included
      }
      expect((await world.repository.findEnteredStatusBefore({ productId: PRODUCT, enteredBefore, statusCategory: StatusCategory.SOLVED, statusId: null }, 10)).map((ticket) => ticket.id)).toEqual([tiedA.id, tiedB.id, late.id]);
      expect((await world.repository.findEnteredStatusBefore({ productId: PRODUCT, enteredBefore, statusCategory: StatusCategory.WAITING_CUSTOMER, statusId: TOPIC }, 10)).map((ticket) => ticket.id)).toEqual([waiting.id]);
      expect(await world.repository.findEnteredStatusBefore({ productId: PRODUCT, enteredBefore, statusCategory: StatusCategory.WAITING_CUSTOMER, statusId: NEXT_STATUS }, 10)).toEqual([]);
      expect(await world.repository.findEnteredStatusBefore({ productId: PRODUCT, enteredBefore, statusCategory: StatusCategory.CLOSED, statusId: null }, 10)).toEqual([]);
      expect(await world.repository.findEnteredStatusBefore({ productId: 'not-an-id', enteredBefore, statusCategory: null, statusId: null }, 10)).toEqual([]);
      expect(await world.repository.findEnteredStatusBefore({ productId: PRODUCT, enteredBefore, statusCategory: null, statusId: null }, 10, { id: 'not-an-id', statusChangedAt: at(5) })).toEqual([]);
      expect(await inTenant(OTHER_TENANT_ID, () => world.repository.findEnteredStatusBefore({ productId: PRODUCT, enteredBefore, statusCategory: null, statusId: null }, 10))).toEqual([]);
    });

    // ADR-0191 §5: nobody uses it, so no rule by time finds it; a new version of the workflow does, or its product could never finish adopting it.
    it('keeps since when a ticket is frozen, or that it will be when it ends, and no rule by time finds a frozen one', async () => {
      const frozenAt = new Date('2027-01-09T12:00:00.000Z');
      const [frozen, going, other] = [aTicket(), aTicket({ freezesAtEnd: true }), aTicket()];
      for (const one of [Ticket.fromSnapshot({ ...frozen.toSnapshot(), frozenAt }), going, other]) expectOk(await world.repository.save(one));
      expect((await stored(frozen)).toSnapshot().frozenAt).toEqual(frozenAt);
      expect([(await stored(going)).freezesAtEnd, (await stored(going)).frozen, (await stored(other)).freezesAtEnd, (await stored(other)).frozen]).toEqual([true, false, false, false]);

      const enteredBefore = new Date(ctx.now.getTime() + 60_000);
      expect((await world.repository.findEnteredStatusBefore({ productId: PRODUCT, enteredBefore, statusCategory: null, statusId: null }, 10)).map(({ id }) => id)).toEqual([going.id, other.id]);
      expect(await world.repository.countBelowWorkflowVersionByStatus(PRODUCT, 9)).toEqual([{ statusId: STATUS, count: 3 }]);

      const ending = await stored(going);
      expectOk(ending.transitionTo({ statusId: NEXT_STATUS, statusCategory: StatusCategory.SOLVED }, ctx));
      expectOk(await world.repository.save(ending));
      expect((await stored(going)).toSnapshot()).toMatchObject({ frozenAt: ctx.now, freezesAtEnd: false });
    });

    // ADR-0191 §4: it keeps its status for the reports, and nothing that walks the tickets in work finds it.
    it('keeps when the person of a ticket was erased, and no rule by time nor new version of the workflow finds it', async () => {
      const solved = aTicket();
      expectOk(solved.transitionTo({ statusId: NEXT_STATUS, statusCategory: StatusCategory.SOLVED }, ctx));
      const other = aTicket();
      expectOk(other.transitionTo({ statusId: NEXT_STATUS, statusCategory: StatusCategory.SOLVED }, ctx));
      const erased = Ticket.fromSnapshot({ ...solved.toSnapshot(), erasedAt: new Date('2027-01-09T12:00:00.000Z') });
      expectOk(await world.repository.save(erased));
      expectOk(await world.repository.save(other));
      expect((await stored(erased)).toSnapshot().erasedAt).toEqual(new Date('2027-01-09T12:00:00.000Z'));
      expect((await stored(other)).erased).toBe(false);

      const enteredBefore = new Date(ctx.now.getTime() + 60_000);
      expect((await world.repository.findEnteredStatusBefore({ productId: PRODUCT, enteredBefore, statusCategory: null, statusId: null }, 10)).map(({ id }) => id)).toEqual([other.id]);
      expect((await world.repository.findPositionsBelowWorkflowVersion(PRODUCT, 9, 10)).map(({ id }) => id)).toEqual([other.id]);
      expect(await world.repository.countBelowWorkflowVersionByStatus(PRODUCT, 9)).toEqual([{ statusId: NEXT_STATUS, count: 1 }]);
    });

    it('saves a ticket that was discarded with why, when and where it was, then one that was restored, each with its event', async () => {
      const ticket = aTicket({ topicId: TOPIC });
      expectOk(await world.repository.save(ticket));
      const discarded = await stored(ticket);
      expectOk(discarded.discard('NOT_SUPPORT', ctx));
      expectOk(await world.repository.save(discarded));
      expect(await world.outboxRows()).toBe(2); // ticket-opened + ticket-discarded
      const reloaded = await stored(ticket);
      expect(reloaded.toSnapshot()).toMatchObject({ version: 2, state: { type: 'DISCARDED', reason: 'NOT_SUPPORT', discardedAt: ctx.now, previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } } });
      expect(reloaded.discardInfo()).toEqual({ reason: 'NOT_SUPPORT', discardedAt: ctx.now, previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } });
      expectOk(reloaded.restore({ statusId: NEXT_STATUS, statusCategory: StatusCategory.NEW, workflowVersion: 2 }, ctx));
      expectOk(await world.repository.save(reloaded));
      expect(await world.outboxRows()).toBe(3); // + ticket-restored
      expect((await stored(ticket)).toSnapshot()).toMatchObject({ version: 3, topicId: TOPIC, state: { type: 'PRODUCT', statusId: NEXT_STATUS, statusCategory: 'NEW', workflowVersion: 2 } });
      expect((await stored(ticket)).discardInfo()).toBeUndefined(); // the discard data does not outlive the discard
    });

    // ADR-0095 §3-§5: the origin of a move is discarded as MOVED and points to the new ticket, which points back by its origin. Ids only.
    it('saves a ticket moved to another product with the ticket it became, and the new ticket with the move it came from', async () => {
      const from = aTicket();
      expectOk(await world.repository.save(from));
      const to = aTicket({ number: expectOk(TicketNumber.of('ABC', 77)), productId: OTHER_PRODUCT, origin: { kind: 'MOVE', ticketId: from.id } });
      expectOk(await world.repository.save(to));
      const moving = await stored(from);
      expectOk(moving.markMovedTo(to.id, ctx));
      expectOk(await world.repository.save(moving));
      expect((await stored(from)).discardInfo()).toEqual({ reason: 'MOVED', discardedAt: ctx.now, previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 }, movedToTicketId: to.id });
      expect((await stored(to)).origin).toEqual({ kind: 'MOVE', ticketId: from.id });
      expect((await stored(to)).toSnapshot()).toEqual({ ...to.toSnapshot(), version: 1 });
    });

    it('returns Err(ConcurrencyError) on a stale write, keeping the stored state and writing no event', async () => {
      const ticket = aTicket();
      expectOk(await world.repository.save(ticket));
      const [a, b] = [await stored(ticket), await stored(ticket)];
      expectOk(a.assign(AGENT, StatusCategory.NEW, ctx));
      expectOk(b.acceptMessage(StatusCategory.NEW, ctx));
      expectOk(await world.repository.save(a));
      const rows = await world.outboxRows();
      expectErr(await world.repository.save(b), ConcurrencyError);
      expect((await stored(ticket)).toSnapshot()).toMatchObject({ assigneeId: AGENT, messageCount: 1 });
      expect(await world.outboxRows()).toBe(rows);
    });

    describe('idempotent intake: one ticket per product, source and external id (ADR-0018, docs/04)', () => {
      const key = (externalId = 'ext-1', productId = PRODUCT, source: 'WEB' | 'EMAIL' | 'API' = 'API') => ({ productId, source, externalId });

      it('finds the ticket of that key, and nobody for another', async () => {
        const ticket = aTicket({ externalId: 'ext-1' });
        expectOk(await world.repository.save(ticket));
        expect((await world.repository.findByExternalId(key())).unwrap().id).toBe(ticket.id);
        expect((await world.repository.findByExternalId(key('ext-2'))).isNone()).toBe(true);
        expect((await world.repository.findByExternalId(key('EXT-1'))).isNone()).toBe(true); // the id is the sender's: compared exactly
      });

      it('scopes the key to the product and the source: another product, or another source, is another ticket', async () => {
        const ticket = aTicket({ externalId: 'ext-1' });
        expectOk(await world.repository.save(ticket));
        expect((await world.repository.findByExternalId(key('ext-1', OTHER_PRODUCT))).isNone()).toBe(true);
        expect((await world.repository.findByExternalId(key('ext-1', PRODUCT, 'WEB'))).isNone()).toBe(true);
        expectOk(await world.repository.save(aTicket({ externalId: 'ext-1', productId: OTHER_PRODUCT })));
        expectOk(await world.repository.save(aTicket({ externalId: 'ext-1', source: 'WEB' })));
      });

      // ADR-0078 §2: an imported ticket keeps source EMAIL (its replies leave by e-mail), the help desk it came from, and its source number as the key of a new pass.
      it('persists an imported ticket with the help desk it came from, and finds it by its namespaced source number with source EMAIL', async () => {
        sequence += 1;
        const ticket = expectOk(
          Ticket.import(
            {
              number: expectOk(TicketNumber.of('IBU', sequence)),
              productId: PRODUCT,
              ownerTeamId: TEAM,
              status: { statusId: STATUS, statusCategory: StatusCategory.OPEN },
              workflowVersion: 1,
              importedFrom: 'ZENDESK',
              externalId: '12345',
              contactId: CONTACT,
              contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
              firstMessageBody: 'My invoice is wrong',
              messageCount: 2,
              createdAt: new Date('2025-03-01T10:00:00.000Z'),
              statusChangedAt: new Date('2025-03-02T10:00:00.000Z'),
              lastMessageAt: new Date('2025-03-03T10:00:00.000Z'),
            },
            ctx,
          ),
        );
        expectOk(await world.repository.save(ticket));
        expect((await stored(ticket)).toSnapshot()).toEqual({ ...ticket.toSnapshot(), version: 1 });
        const found = (await world.repository.findByExternalId(key('zendesk:12345', PRODUCT, 'EMAIL'))).unwrap();
        expect(found.toSnapshot()).toMatchObject({ id: ticket.id, source: 'EMAIL', importedFrom: 'ZENDESK', externalId: 'zendesk:12345' });
        expect((await world.repository.findByExternalId(key('12345', PRODUCT, 'EMAIL'))).isNone()).toBe(true); // only the namespaced key is the import's
      });

      it('finds nobody for a product that is not an id, without asking the store', async () => {
        expect((await world.repository.findByExternalId(key('ext-1', 'ibu'))).isNone()).toBe(true);
      });

      it('refuses a second ticket with the same key, writing nothing of it', async () => {
        expectOk(await world.repository.save(aTicket({ externalId: 'ext-1' })));
        const rows = await world.outboxRows();
        const rival = aTicket({ externalId: 'ext-1' });
        expect(expectErr(await world.repository.save(rival), TicketAlreadyExistsError).reason).toBe('EXTERNAL_ID');
        expect((await world.repository.findById(rival.id)).isNone()).toBe(true);
        expect(await world.outboxRows()).toBe(rows);
      });

      it('lets many tickets without an external id coexist (the widget does not always send one)', async () => {
        for (let i = 0; i < 3; i += 1) expectOk(await world.repository.save(aTicket()));
      });

      // ADR-0034 §1: a ticket in triage has no product, and its key is (no product, EMAIL, the Message-ID of the mail).
      it('keys a ticket in triage by no product, its source and its external id: a second one with the same key is refused', async () => {
        const inTriage = (sequenceOverride: number, externalId: string): Ticket =>
          Ticket.fromSnapshot({
            ...aTicket().toSnapshot(),
            id: ctx.nextId(),
            number: `TRI-${sequenceOverride}`,
            version: 0,
            productId: null,
            ownerTeamId: null,
            state: { type: 'PENDING_TRIAGE' },
            source: 'EMAIL',
            externalId,
          });
        expectOk(await world.repository.save(inTriage(1, '<msg-1@mail.example.com>')));
        const rows = await world.outboxRows();
        const rival = inTriage(2, '<msg-1@mail.example.com>');
        expect(expectErr(await world.repository.save(rival), TicketAlreadyExistsError).reason).toBe('EXTERNAL_ID');
        expect((await world.repository.findById(rival.id)).isNone()).toBe(true);
        expect(await world.outboxRows()).toBe(rows);
        expectOk(await world.repository.save(inTriage(3, '<msg-2@mail.example.com>'))); // another Message-ID is another ticket
        expectOk(await world.repository.save(aTicket({ source: 'API', externalId: '<msg-1@mail.example.com>' }))); // and a product ticket is another key
      });
    });

    // ADR-0035: a ticket born from another one keeps where it came from, and the store itself says there is one follow-up per ticket and one split per message
    // (unique keys, the only race-free check): the rival of a concurrent pair is refused and reads the winner.
    describe('where a ticket came from (ADR-0035)', () => {
      const FROM = '00000000-0000-7000-8000-0000000000a1';
      const OTHER_FROM = '00000000-0000-7000-8000-0000000000a2';
      const MESSAGE_1 = '00000000-0000-7000-8000-0000000000d1';
      const MESSAGE_2 = '00000000-0000-7000-8000-0000000000d2';
      const followUp = (ticketId = FROM) => aTicket({ origin: { kind: 'FOLLOW_UP', ticketId } });
      const split = (messageId = MESSAGE_1, ticketId = FROM) => aTicket({ origin: { kind: 'SPLIT', ticketId, messageId } });

      it('persists and reloads the origin of a follow-up and of a split, and null for a ticket that has none', async () => {
        const [a, b, c] = [followUp(), split(), aTicket()];
        for (const ticket of [a, b, c]) expectOk(await world.repository.save(ticket));
        expect((await stored(a)).toSnapshot().origin).toEqual({ kind: 'FOLLOW_UP', ticketId: FROM });
        expect((await stored(b)).toSnapshot().origin).toEqual({ kind: 'SPLIT', ticketId: FROM, messageId: MESSAGE_1 });
        expect((await stored(c)).toSnapshot().origin).toBeNull();
      });

      it('writes the origin into ticket-opened by id, once', async () => {
        const ticket = split();
        expectOk(await world.repository.save(ticket));
        expect(await world.outboxRows()).toBe(1);
        expect(ticket.peekEvents()).toEqual([]); // pulled by the save
      });

      it('finds the follow-up of a ticket, and nobody for a ticket that has none, one that is not an id or one that only has a split', async () => {
        const ticket = followUp();
        expectOk(await world.repository.save(ticket));
        expectOk(await world.repository.save(split(MESSAGE_1, OTHER_FROM)));
        expect((await world.repository.findFollowUpOf(FROM)).unwrap().id).toBe(ticket.id);
        expect((await world.repository.findFollowUpOf(FROM.toUpperCase())).unwrap().id).toBe(ticket.id);
        expect((await world.repository.findFollowUpOf(OTHER_FROM)).isNone()).toBe(true); // a split is not a follow-up
        expect((await world.repository.findFollowUpOf('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
        expect((await world.repository.findFollowUpOf('IBU-1042')).isNone()).toBe(true);
      });

      it('finds the split of a message of a ticket, and nobody for another message, another ticket or an id that is not one', async () => {
        const ticket = split(MESSAGE_1);
        expectOk(await world.repository.save(ticket));
        expectOk(await world.repository.save(followUp(OTHER_FROM)));
        expect((await world.repository.findSplitOf(FROM, MESSAGE_1)).unwrap().id).toBe(ticket.id);
        expect((await world.repository.findSplitOf(FROM.toUpperCase(), MESSAGE_1.toUpperCase())).unwrap().id).toBe(ticket.id);
        expect((await world.repository.findSplitOf(FROM, MESSAGE_2)).isNone()).toBe(true);
        expect((await world.repository.findSplitOf(OTHER_FROM, MESSAGE_1)).isNone()).toBe(true);
        expect((await world.repository.findSplitOf('IBU-1042', MESSAGE_1)).isNone()).toBe(true);
        expect((await world.repository.findSplitOf(FROM, 'm1')).isNone()).toBe(true);
      });

      // ADR-0035 §5, ADR-0095 §10: «Dividido a IBU-1043» on the original, for every message split from it, in its product or another one.
      it('lists the splits of a ticket by the message each copied, and none for a follow-up, another ticket or a value that is not an id', async () => {
        const [first, second] = [split(MESSAGE_1), split(MESSAGE_2)];
        for (const ticket of [first, second, followUp(), split(MESSAGE_1, OTHER_FROM)]) expectOk(await world.repository.save(ticket));
        const byMessage = (splits: readonly TicketSplit[]) => [...splits].sort((a, b) => a.messageId.localeCompare(b.messageId));
        expect(byMessage(await world.repository.splitsOf(FROM))).toEqual([
          { ticketId: first.id, messageId: MESSAGE_1 },
          { ticketId: second.id, messageId: MESSAGE_2 },
        ]);
        expect(byMessage(await world.repository.splitsOf(FROM.toUpperCase()))).toHaveLength(2);
        expect(await world.repository.splitsOf('00000000-0000-7000-8000-0000000000ff')).toEqual([]);
        expect(await world.repository.splitsOf('IBU-1042')).toEqual([]);
      });

      it('refuses a second follow-up of the same ticket, writing nothing of it', async () => {
        expectOk(await world.repository.save(followUp()));
        const rows = await world.outboxRows();
        const rival = followUp();
        expect(expectErr(await world.repository.save(rival), TicketAlreadyExistsError).reason).toBe('FOLLOW_UP');
        expect((await world.repository.findById(rival.id)).isNone()).toBe(true);
        expect(await world.outboxRows()).toBe(rows);
      });

      it('refuses a second split of the same message of the same ticket, but not of another message or of another ticket', async () => {
        expectOk(await world.repository.save(split(MESSAGE_1)));
        const rows = await world.outboxRows();
        expect(expectErr(await world.repository.save(split(MESSAGE_1)), TicketAlreadyExistsError).reason).toBe('SPLIT');
        expect(await world.outboxRows()).toBe(rows);
        expectOk(await world.repository.save(split(MESSAGE_2)));
        expectOk(await world.repository.save(split(MESSAGE_1, OTHER_FROM)));
      });

      // ADR-0095 §9: a ticket is moved to another product at most once (it is discarded as MOVED for good): the store's key makes that hold under a race.
      it('refuses a second ticket moved from the same ticket, writing nothing of it, but not one moved from another ticket', async () => {
        const moved = (ticketId = FROM) => aTicket({ origin: { kind: 'MOVE', ticketId } });
        const first = moved();
        expectOk(await world.repository.save(first));
        expect((await stored(first)).toSnapshot().origin).toEqual({ kind: 'MOVE', ticketId: FROM });
        const rows = await world.outboxRows();
        const rival = moved();
        expect(expectErr(await world.repository.save(rival), TicketAlreadyExistsError).reason).toBe('MOVE');
        expect((await world.repository.findById(rival.id)).isNone()).toBe(true);
        expect(await world.outboxRows()).toBe(rows);
        expectOk(await world.repository.save(moved(OTHER_FROM)));
        expectOk(await world.repository.save(followUp(FROM))); // a follow-up and a split of the origin are other keys
        expectOk(await world.repository.save(split(MESSAGE_1, FROM)));
      });

      it('lets a follow-up and a split of the same ticket coexist, and each ticket have its own follow-up', async () => {
        expectOk(await world.repository.save(followUp(FROM)));
        expectOk(await world.repository.save(split(MESSAGE_1, FROM)));
        expectOk(await world.repository.save(followUp(OTHER_FROM)));
      });

      it('does not mistake the origin for the key of idempotent intake: tickets that came from the same one have no external id in common', async () => {
        expectOk(await world.repository.save(aTicket({ origin: { kind: 'SPLIT', ticketId: FROM, messageId: MESSAGE_1 }, externalId: 'ext-1' })));
        expect(expectErr(await world.repository.save(aTicket({ externalId: 'ext-1' })), TicketAlreadyExistsError).reason).toBe('EXTERNAL_ID');
      });
    });

    // The ticket number comes from a counter that never hands out the same value twice: a clash is a bug of the counter, not a business
    // outcome, so it is a fault (a rejected promise, as a driver's error is) and never an `Err` a caller could retry.
    it('treats a repeated ticket number as a fault, a rejected promise, never as an outcome', async () => {
      const number = expectOk(TicketNumber.of('IBU', 4242));
      expectOk(await world.repository.save(aTicket({ number })));
      await expect(world.repository.save(aTicket({ number }))).rejects.toBeInstanceOf(Error);
    });

    // ADR-0048 §4: an e-mail finds its ticket by the number in our Message-ID or in the subaddress it was sent to.
    it('finds a ticket by its number, exactly, and nothing for a number nobody has', async () => {
      const ticket = aTicket({ number: expectOk(TicketNumber.of('IBU', 1042)) });
      expectOk(await world.repository.save(ticket));
      expect((await world.repository.findByNumber('IBU-1042')).unwrap().id).toBe(ticket.id);
      expect((await world.repository.findByNumber('IBU-1043')).isNone()).toBe(true);
      expect((await world.repository.findByNumber('ibu-1042')).isNone()).toBe(true);
      await inTenant(OTHER_TENANT_ID, async () => expect((await world.repository.findByNumber('IBU-1042')).isNone()).toBe(true));
    });

    // ADR-0018, ADR-0048 §3: mail that names no single product opens a ticket in triage, without a product, numbered TRI-n.
    it('persists a ticket opened in triage, and finds it by its number', async () => {
      const ticket = expectOk(
        Ticket.openInTriage(
          { number: expectOk(TicketNumber.of('TRI', 7)), source: 'EMAIL', contactId: CONTACT, contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null }, firstMessageId: ctx.nextId(), firstMessageBody: 'Hello', subject: 'Help' },
          ctx,
        ),
      );
      expectOk(await world.repository.save(ticket));
      const loaded = (await world.repository.findByNumber('TRI-7')).unwrap();
      expect(loaded.toSnapshot()).toMatchObject({ productId: null, ownerTeamId: null, state: { type: 'PENDING_TRIAGE' }, source: 'EMAIL', subject: 'Help' });
    });

    // ADR-0115 §4: a reply to a ticket of an inactive product opens a triage ticket that points to it by its origin, kept once it is classified.
    it('persists the origin of a triage ticket opened by a reply to a ticket of an inactive product, also once it is classified', async () => {
      const original = aTicket();
      expectOk(await world.repository.save(original));
      const origin = { kind: 'INACTIVE_PRODUCT_REPLY', ticketId: original.id } as const;
      const ticket = expectOk(
        Ticket.openInTriage(
          { number: expectOk(TicketNumber.of('TRI', 8)), source: 'EMAIL', contactId: CONTACT, contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null }, firstMessageId: ctx.nextId(), firstMessageBody: 'Hello', origin },
          ctx,
        ),
      );
      expectOk(await world.repository.save(ticket));
      expect((await stored(ticket)).origin).toEqual(origin);
      const triaging = await stored(ticket);
      expectOk(triaging.triage({ productId: OTHER_PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1 }, ctx));
      expectOk(await world.repository.save(triaging));
      expect((await stored(ticket)).toSnapshot()).toMatchObject({ productId: OTHER_PRODUCT, origin });
      expect((await stored(original)).toSnapshot()).toEqual({ ...original.toSnapshot(), version: 1 });
    });
  });

  describe('TicketRepository isolation between tenants (ADR-0030)', () => {
    const FROM = '00000000-0000-7000-8000-0000000000a1';
    const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
    const inOther = <T>(work: () => Promise<T>): Promise<T> => inTenant(OTHER_TENANT_ID, work);

    it('never finds or updates a ticket of another tenant, by id, intake key or origin', async () => {
      const ticket = aTicket({ externalId: 'ext-1' });
      const [followUp, split] = [aTicket({ origin: { kind: 'FOLLOW_UP', ticketId: FROM } }), aTicket({ origin: { kind: 'SPLIT', ticketId: FROM, messageId: MESSAGE } })];
      for (const saved of [ticket, followUp, split]) expectOk(await world.repository.save(saved));
      const loaded = await stored(ticket);
      await inOther(async () => {
        expect((await world.repository.findById(ticket.id)).isNone()).toBe(true);
        expect((await world.repository.findByExternalId({ productId: PRODUCT, source: 'API', externalId: 'ext-1' })).isNone()).toBe(true);
        expect((await world.repository.findFollowUpOf(FROM)).isNone()).toBe(true);
        expect((await world.repository.findSplitOf(FROM, MESSAGE)).isNone()).toBe(true);
        expectOk(loaded.assign(AGENT, StatusCategory.NEW, ctx));
        expectErr(await world.repository.save(loaded), ConcurrencyError);
      });
      expect((await stored(ticket)).toSnapshot()).toMatchObject({ assigneeId: null, version: 1 });
    });

    // ADR-0030 §5: numbers are per tenant, so two tenants with the same prefix hand out the same numbers; the keys of intake and of an origin are per tenant too.
    it('keeps the number and the keys of intake, follow-up and split unique per tenant only', async () => {
      const number = expectOk(TicketNumber.of('IBU', 7));
      const key = { externalId: 'ext-1', origin: { kind: 'SPLIT', ticketId: FROM, messageId: MESSAGE } } as const;
      expectOk(await world.repository.save(aTicket({ number, ...key })));
      expectOk(await world.repository.save(aTicket({ origin: { kind: 'FOLLOW_UP', ticketId: FROM } })));
      expectOk(await inOther(() => world.repository.save(aTicket({ number, ...key }))));
      expectOk(await inOther(() => world.repository.save(aTicket({ origin: { kind: 'FOLLOW_UP', ticketId: FROM } }))));
      await expect(inOther(() => world.repository.save(aTicket({ number })))).rejects.toBeInstanceOf(Error); // still a fault within the tenant
    });
  });
}

export { describe };
