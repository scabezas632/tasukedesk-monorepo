import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Escalation, EscalationState, MAX_REDIRECTS, MAX_TICKETS } from '../escalation.js';
import type { EscalationTarget, OpenEscalationInput } from '../escalation.js';
import {
  EscalationLimitReachedError,
  EscalationTransitionNotAllowedError,
  InvalidEscalationDataError,
  InvalidEscalationTargetError,
  RedirectLimitReachedError,
  TicketNotLinkableError,
  TicketNotUnlinkableError,
} from '../escalation.errors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const OTHER_TICKET = '00000000-0000-7000-8000-0000000000b2';
const UNLINKED_TICKET = '00000000-0000-7000-8000-0000000000b3';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH: EscalationTarget = { id: '00000000-0000-7000-8000-0000000000c2', productId: PRODUCT, level: 2 };
const BILLING: EscalationTarget = { id: '00000000-0000-7000-8000-0000000000c3', productId: PRODUCT, level: 2 };
const DEV: EscalationTarget = { id: '00000000-0000-7000-8000-0000000000c4', productId: PRODUCT, level: 3 };
const ONBOARDING: EscalationTarget = { id: '00000000-0000-7000-8000-0000000000c5', productId: PRODUCT, level: 2 };
const HELPER = '00000000-0000-7000-8000-00000000a001';
const SPECIALIST = '00000000-0000-7000-8000-00000000a002';
const ASSIGNEE_ID = '00000000-0000-7000-8000-00000000a003';

const SECRET = 'Customer jane@example.test cannot log in';

describe('Escalation (docs/03, ADR-0004, ADR-0019, ADR-0055)', () => {
  let clock: FakeClock;
  let ids: FakeIdGenerator;
  const ctxOf = (agentId: string): DomainContext =>
    new DefaultDomainContextFactory(clock, ids).create({
      actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] },
    });
  let helpDesk: DomainContext;
  let specialist: () => DomainContext;

  beforeEach(() => {
    clock = new FakeClock();
    ids = new FakeIdGenerator();
    helpDesk = ctxOf(HELPER);
    specialist = () => ctxOf(SPECIALIST);
  });

  const input = (overrides: Partial<OpenEscalationInput> = {}): OpenEscalationInput => ({
    productId: PRODUCT,
    ownerTeamId: HELP_DESK,
    ticketId: TICKET,
    windowKey: null,
    target: TECH,
    reason: '  Login fails for the whole company ',
    summary: SECRET,
    ...overrides,
  });
  const quiet = (escalation: Escalation): Escalation => {
    escalation.acknowledgeEvents(escalation.peekEvents());
    return escalation;
  };
  const anEscalation = (overrides: Partial<OpenEscalationInput> = {}): Escalation => quiet(expectOk(Escalation.open(input(overrides), helpDesk)));
  const taken = (): Escalation => {
    const escalation = anEscalation();
    expectOk(escalation.take(specialist()));
    return quiet(escalation);
  };
  const types = (escalation: Escalation): string[] => escalation.peekEvents().map((event) => event.type);

  describe('open', () => {
    it('starts PENDING on its first leg: the target team and a snapshot of its level, without a taker', () => {
      const escalation = expectOk(Escalation.open(input(), helpDesk));
      const snapshot = escalation.toSnapshot();
      expect(escalation.state).toBe(EscalationState.PENDING);
      expect(escalation.isOpen).toBe(true);
      expect(snapshot.legs).toEqual([{ teamId: TECH.id, level: 2, startedAt: clock.now(), reason: null, takenBy: null, takenAt: null, sla: null }]);
      expect(snapshot).toMatchObject({ version: 0, productId: PRODUCT, ownerTeamId: HELP_DESK, reason: 'Login fails for the whole company', summary: SECRET, openedBy: HELPER, openedAt: clock.now(), closure: null });
      expect(escalation.ticketIds).toEqual([TICKET]);
      expect(escalation.redirectCount).toBe(0);
    });

    it('opens the escalation window of its ticket when none is open (the key is its own id), or joins the open one', () => {
      const opener = expectOk(Escalation.open(input(), helpDesk));
      expect(opener.windowKeyOf(TICKET)).toBe(opener.id);
      const joiner = expectOk(Escalation.open(input({ windowKey: opener.id }), helpDesk));
      expect(joiner.windowKeyOf(TICKET)).toBe(opener.id);
      expect(joiner.windowKeyOf(HELP_DESK)).toBeUndefined();
    });

    it('records one event with ids, the team and its level, and none of the texts (ADR-0055 §8)', () => {
      const escalation = expectOk(Escalation.open(input(), helpDesk));
      expect(escalation.peekEvents().map((e) => [e.type, e.payload, e.aggregateType, e.aggregateId, e.productId])).toEqual([
        ['escalations.escalation-opened', { escalationId: escalation.id, productId: PRODUCT, ticketIds: [TICKET], ownerTeamId: HELP_DESK, teamId: TECH.id, level: 2 }, 'Escalation', escalation.id, PRODUCT],
      ]);
      expect(JSON.stringify(escalation.peekEvents())).not.toMatch(/jane|Login fails/);
    });

    it.each<[string, Partial<OpenEscalationInput>, string]>([
      ['an empty reason', { reason: '   ' }, 'reason'],
      ['a reason over 1000 characters', { reason: 'x'.repeat(1001) }, 'reason'],
      ['an empty summary', { summary: '' }, 'summary'],
      ['a summary over 5000 characters', { summary: 'x'.repeat(5001) }, 'summary'],
      ['a ticket that is not an id', { ticketId: 'IBU-1' }, 'ticketIds'],
      ['a product that is not an id', { productId: 'ibu' }, 'productId'],
      ['an owner team that is not an id', { ownerTeamId: 'help' }, 'ownerTeamId'],
      ['a window key that is not an id', { windowKey: 'w' }, 'ticketIds'],
    ])('refuses %s', (_, overrides, field) => {
      expect(expectErr(Escalation.open(input(overrides), helpDesk), InvalidEscalationDataError).field).toBe(field);
    });

    it.each<[string, EscalationTarget, string]>([
      ['the help desk level', { ...TECH, level: 1 }, 'HELP_DESK_LEVEL'],
      ['a team of another product', { ...TECH, productId: OTHER_PRODUCT }, 'OTHER_PRODUCT'],
      ['the owner team itself', { id: HELP_DESK, productId: PRODUCT, level: 2 }, 'SAME_TEAM'],
    ])('refuses a target at %s (ADR-0004, ADR-0019)', (_, target, reason) => {
      expect(expectErr(Escalation.open(input({ target }), helpDesk), InvalidEscalationTargetError).reason).toBe(reason);
    });
  });

  describe('the customer of each linked ticket (R3 review, ADR-0066 §3: the history of a customer reads only their escalations)', () => {
    const CONTACT = '00000000-0000-7000-8000-0000000000d1';
    const COMPANY = '00000000-0000-7000-8000-0000000000d2';
    const OTHER_COMPANY = '00000000-0000-7000-8000-0000000000d3';
    const OTHER_CONTACT = '00000000-0000-7000-8000-0000000000d4';

    it('keeps the contact and the company of the ticket it was opened for on its link, ids only', () => {
      const escalation = anEscalation({ customer: { contactId: CONTACT, companyId: COMPANY } });
      expect(escalation.toSnapshot().tickets).toEqual([{ ticketId: TICKET, windowKey: escalation.id, customer: { contactId: CONTACT, companyId: COMPANY } }]);
      expect(Escalation.fromSnapshot(escalation.toSnapshot()).toSnapshot().tickets[0]?.customer).toEqual({ contactId: CONTACT, companyId: COMPANY });
      expect(escalation.toSnapshot()).not.toHaveProperty('customer');
    });

    it('has none when it was opened without them (an escalation of before, or a ticket that could not be read)', () => {
      expect(anEscalation().toSnapshot().tickets[0]).not.toHaveProperty('customer');
      expect(anEscalation().followTicketCompany(TICKET, COMPANY)).toBe(false);
    });

    it('follows the company of that ticket only, open or closed, and changes nothing for the same one or another ticket', () => {
      const escalation = anEscalation({ customer: { contactId: CONTACT, companyId: COMPANY } });
      expectOk(escalation.linkTicket({ ticketId: OTHER_TICKET, windowKey: OTHER_TICKET, customer: { contactId: OTHER_CONTACT, companyId: COMPANY } }, helpDesk));
      quiet(escalation);
      expect(escalation.followTicketCompany(TICKET, COMPANY)).toBe(false);
      expect(escalation.followTicketCompany(UNLINKED_TICKET, OTHER_COMPANY)).toBe(false);
      expectOk(escalation.returnToHelpDesk('Not ours', specialist()));
      expect(escalation.followTicketCompany(TICKET, OTHER_COMPANY)).toBe(true);
      expect(escalation.followTicketCompany(TICKET, null)).toBe(true);
      expect(escalation.toSnapshot().tickets.map((link) => link.customer)).toEqual([{ contactId: CONTACT, companyId: null }, { contactId: OTHER_CONTACT, companyId: COMPANY }]);
      expect(escalation.peekEvents().map((event) => event.type)).toEqual(['escalations.escalation-returned']); // no event: a fact of the ticket, not of the escalation
    });
  });

  describe('link and unlink tickets (ADR-0066)', () => {
    const CUSTOMER = { contactId: '00000000-0000-7000-8000-0000000000d1', companyId: null };
    const link = (ticketId: string, customer?: { contactId: string | null; companyId: string | null }) => ({ ticketId, windowKey: ticketId, ...(customer === undefined ? {} : { customer }) });

    it('names the ticket it was opened for as its origin', () => {
      const escalation = anEscalation();
      expectOk(escalation.linkTicket(link(OTHER_TICKET), helpDesk));
      expect(escalation.originTicketId).toBe(TICKET);
    });

    it('links a ticket with its window and customer, and records ticket-linked with ids only', () => {
      const escalation = taken();
      expect(expectOk(escalation.linkTicket(link(OTHER_TICKET, CUSTOMER), helpDesk))).toBe(true);
      expect(escalation.ticketIds).toEqual([TICKET, OTHER_TICKET]);
      expect(escalation.windowKeyOf(OTHER_TICKET)).toBe(OTHER_TICKET);
      expect(escalation.toSnapshot().tickets[1]).toEqual({ ticketId: OTHER_TICKET, windowKey: OTHER_TICKET, customer: CUSTOMER });
      expect(escalation.peekEvents().map((e) => [e.type, e.payload])).toEqual([
        ['escalations.ticket-linked', { escalationId: escalation.id, productId: PRODUCT, ticketId: OTHER_TICKET, windowKey: OTHER_TICKET, teamId: TECH.id }],
      ]);
      expect(JSON.stringify(escalation.peekEvents())).not.toMatch(/contactId|companyId/);
    });

    it('is idempotent: linking a linked ticket answers false, with no event and no change', () => {
      const escalation = anEscalation();
      expectOk(escalation.linkTicket(link(OTHER_TICKET), helpDesk));
      quiet(escalation);
      const before = escalation.toSnapshot();
      expect(expectOk(escalation.linkTicket(link(OTHER_TICKET, CUSTOMER), helpDesk))).toBe(false);
      expect(expectOk(escalation.linkTicket(link(TICKET), helpDesk))).toBe(false);
      expect(escalation.toSnapshot()).toEqual(before);
      expect(types(escalation)).toEqual([]);
    });

    it(`keeps ${MAX_TICKETS} tickets at most, and still answers a linked one as linked`, () => {
      const escalation = anEscalation();
      const ticketOf = (i: number) => `00000000-0000-7000-8000-${String(i).padStart(12, '0')}`;
      for (let i = 1; i < MAX_TICKETS; i += 1) expectOk(escalation.linkTicket(link(ticketOf(i)), helpDesk));
      expect(escalation.ticketIds).toHaveLength(MAX_TICKETS);
      expect(expectErr(escalation.linkTicket(link(ticketOf(MAX_TICKETS)), helpDesk), EscalationLimitReachedError).what).toBe('tickets');
      expect(expectOk(escalation.linkTicket(link(ticketOf(1)), helpDesk))).toBe(false);
    });

    it('refuses to link to or unlink from a closed escalation, even a ticket already linked: its history does not change', () => {
      const escalation = anEscalation();
      expectOk(escalation.linkTicket(link(OTHER_TICKET), helpDesk));
      expectOk(escalation.returnToHelpDesk('Not ours', specialist()));
      quiet(escalation);
      expect(expectErr(escalation.linkTicket(link(UNLINKED_TICKET), helpDesk), EscalationTransitionNotAllowedError).code).toBe('INVALID_ESCALATION_TRANSITION');
      expectErr(escalation.linkTicket(link(OTHER_TICKET), helpDesk), EscalationTransitionNotAllowedError);
      expectErr(escalation.unlinkTicket(OTHER_TICKET, helpDesk), EscalationTransitionNotAllowedError);
      expect(escalation.ticketIds).toEqual([TICKET, OTHER_TICKET]);
      expect(types(escalation)).toEqual([]);
    });

    it.each<[string, { ticketId: string; windowKey: string }, string]>([
      ['a ticket that is not an id', { ticketId: 'IBU-2', windowKey: OTHER_TICKET }, 'ticketIds'],
      ['a window key that is not an id', { ticketId: OTHER_TICKET, windowKey: 'w' }, 'ticketIds'],
    ])('refuses to link %s', (_, input, field) => {
      expect(expectErr(anEscalation().linkTicket(input, helpDesk), InvalidEscalationDataError).field).toBe(field);
    });

    it('refuses a link or an unlink that is not an agent\'s', () => {
      const system = new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'agent-deactivated' } });
      expect(expectErr(anEscalation().linkTicket(link(OTHER_TICKET), system), InvalidEscalationDataError).field).toBe('actor');
      expect(expectErr(anEscalation().unlinkTicket(OTHER_TICKET, system), InvalidEscalationDataError).field).toBe('actor');
    });

    it('unlinks a linked ticket and records ticket-unlinked with ids only', () => {
      const escalation = anEscalation();
      expectOk(escalation.linkTicket(link(OTHER_TICKET, CUSTOMER), helpDesk));
      quiet(escalation);
      expect(expectOk(escalation.unlinkTicket(OTHER_TICKET, helpDesk))).toBe(true);
      expect(escalation.ticketIds).toEqual([TICKET]);
      expect(escalation.windowKeyOf(OTHER_TICKET)).toBeUndefined();
      expect(escalation.peekEvents().map((e) => [e.type, e.payload])).toEqual([
        ['escalations.ticket-unlinked', { escalationId: escalation.id, productId: PRODUCT, ticketId: OTHER_TICKET, windowKey: OTHER_TICKET, teamId: TECH.id }],
      ]);
    });

    it('never unlinks its origin ticket, and answers false for a ticket it is not linked to', () => {
      const escalation = anEscalation();
      expect(expectErr(escalation.unlinkTicket(TICKET, helpDesk), TicketNotUnlinkableError).reason).toBe('ORIGIN');
      expect(expectOk(escalation.unlinkTicket(UNLINKED_TICKET, helpDesk))).toBe(false);
      expect(escalation.ticketIds).toEqual([TICKET]);
      expect(types(escalation)).toEqual([]);
    });
  });

  describe('the related tickets that were not linked (ADR-0076 §2)', () => {
    it('has none at first, records the list of a run in place of the last one, and says when nothing changed, with no event', () => {
      const escalation = anEscalation();
      expect(escalation.relatedLinkSkips).toEqual([]);
      const skips = [
        { ticketId: OTHER_TICKET, reason: 'SOLVED' as const },
        { ticketId: UNLINKED_TICKET, reason: 'ESCALATION_LIMIT_REACHED' as const },
      ];
      expect(escalation.recordRelatedLinkSkips(skips)).toBe(true);
      expect(escalation.recordRelatedLinkSkips(skips.map((skip) => ({ ...skip })))).toBe(false);
      expect(escalation.relatedLinkSkips).toEqual(skips);
      expect(Escalation.fromSnapshot(escalation.toSnapshot()).relatedLinkSkips).toEqual(skips);
      expect(escalation.recordRelatedLinkSkips([])).toBe(true);
      expect(escalation.relatedLinkSkips).toEqual([]);
      expect(types(escalation)).toEqual([]);
    });
  });

  describe('take', () => {
    it('puts a PENDING escalation IN_PROGRESS with the taker on the current leg, and says so with ids', () => {
      const escalation = anEscalation();
      clock.advance({ minutes: 5 });
      expectOk(escalation.take(specialist()));
      expect(escalation.state).toBe(EscalationState.IN_PROGRESS);
      expect(escalation.holderId).toBe(SPECIALIST);
      expect(escalation.toSnapshot().legs[0]).toMatchObject({ takenBy: SPECIALIST, takenAt: clock.now() });
      expect(escalation.peekEvents().map((e) => [e.type, e.payload])).toEqual([
        ['escalations.escalation-taken', { escalationId: escalation.id, productId: PRODUCT, ticketIds: [TICKET], teamId: TECH.id, level: 2, agentId: SPECIALIST, previousAgentId: null }],
      ]);
    });

    // ADR-0130 §2: assigning is a reservation, not a lock; anyone of the team takes it and the event says whom it was taken from.
    it('takes a PENDING escalation that is assigned to someone else, naming the assignee it had (ADR-0130 §2)', () => {
      const escalation = anEscalation();
      expectOk(escalation.assign(ASSIGNEE_ID, helpDesk));
      quiet(escalation);
      clock.advance({ minutes: 9 });
      expectOk(escalation.take(specialist()));
      expect(escalation.state).toBe(EscalationState.IN_PROGRESS);
      expect(escalation.holderId).toBe(SPECIALIST);
      expect(escalation.toSnapshot().legs[0]).toMatchObject({ takenBy: SPECIALIST, takenAt: clock.now() });
      expect(escalation.peekEvents().map((e) => [e.type, e.payload])).toEqual([
        ['escalations.escalation-taken', { escalationId: escalation.id, productId: PRODUCT, ticketIds: [TICKET], teamId: TECH.id, level: 2, agentId: SPECIALIST, previousAgentId: ASSIGNEE_ID }],
      ]);
    });

    it('takes a PENDING escalation that is assigned to the same agent, with them as the previous one too (ADR-0130 §2)', () => {
      const escalation = anEscalation();
      expectOk(escalation.assign(SPECIALIST, specialist()));
      quiet(escalation);
      expectOk(escalation.take(specialist()));
      expect(escalation.state).toBe(EscalationState.IN_PROGRESS);
      expect(escalation.peekEvents()[0]?.payload).toMatchObject({ agentId: SPECIALIST, previousAgentId: SPECIALIST });
    });

    it('refuses an escalation that is not PENDING', () => {
      expect(expectErr(taken().take(specialist()), EscalationTransitionNotAllowedError).state).toBe('IN_PROGRESS');
    });

    it('refuses an actor that is not an agent', () => {
      const system = new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'agent-deactivated' } });
      expect(expectErr(anEscalation().take(system), InvalidEscalationDataError).field).toBe('actor');
    });
  });

  describe('request and provide information (ADR-0055 §4)', () => {
    it('asks the help desk from IN_PROGRESS (AWAITING_INFORMATION), and the answer puts it back IN_PROGRESS', () => {
      const escalation = taken();
      const requestId = expectOk(escalation.requestInformation('Which browser?', specialist()));
      expect(escalation.state).toBe(EscalationState.AWAITING_INFORMATION);
      expect(escalation.peekEvents().map((e) => [e.type, e.payload])).toEqual([
        ['escalations.information-requested', { escalationId: escalation.id, productId: PRODUCT, ticketIds: [TICKET], ownerTeamId: HELP_DESK, teamId: TECH.id, level: 2, requestId }],
      ]);
      quiet(escalation);
      clock.advance({ minutes: 10 });
      expectOk(escalation.provideInformation(' Firefox 140 ', ctxOf(HELPER))); // the context reads the clock when it is made
      expect(escalation.state).toBe(EscalationState.IN_PROGRESS);
      expect(escalation.toSnapshot().informationRequests).toEqual([
        { id: requestId, question: 'Which browser?', askedBy: SPECIALIST, askedAt: new Date('2026-01-01T00:00:00.000Z'), answer: 'Firefox 140', answeredBy: HELPER, answeredAt: clock.now() },
      ]);
      expect(escalation.peekEvents().map((e) => [e.type, e.payload])).toEqual([
        ['escalations.information-provided', { escalationId: escalation.id, productId: PRODUCT, ticketIds: [TICKET], teamId: TECH.id, level: 2, requestId }],
      ]);
      expect(JSON.stringify(escalation.peekEvents())).not.toMatch(/browser|Firefox/);
    });

    it('refuses a question while PENDING and an answer nobody asked for', () => {
      expect(expectErr(anEscalation().requestInformation('Why?', specialist()), EscalationTransitionNotAllowedError).state).toBe('PENDING');
      expect(expectErr(taken().provideInformation('Because', helpDesk), EscalationTransitionNotAllowedError).state).toBe('IN_PROGRESS');
    });

    it('refuses an empty question or answer', () => {
      const escalation = taken();
      expect(expectErr(escalation.requestInformation(' ', specialist()), InvalidEscalationDataError).field).toBe('question');
      expectOk(escalation.requestInformation('Which browser?', specialist()));
      expect(expectErr(escalation.provideInformation('', helpDesk), InvalidEscalationDataError).field).toBe('answer');
    });
  });

  // ADR-0065 §2: the system lets go of what a deactivated agent took, back to the queue of the team, untaken.
  describe('release (ADR-0065)', () => {
    const system = (): DomainContext => new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'agent-deactivated' } });

    it('puts an IN_PROGRESS escalation back PENDING on the same leg without a taker, as the system, and names who had it', () => {
      const escalation = taken();
      clock.advance({ minutes: 5 });
      expectOk(escalation.release(system()));
      expect(escalation.state).toBe(EscalationState.PENDING);
      expect(escalation.holderId).toBeNull();
      expect(escalation.redirectCount).toBe(0);
      expect(escalation.toSnapshot().legs).toEqual([expect.objectContaining({ teamId: TECH.id, takenBy: null, takenAt: null })]);
      expect(escalation.peekEvents().map((e) => [e.type, e.payload, e.actor])).toEqual([
        ['escalations.escalation-released', { escalationId: escalation.id, productId: PRODUCT, ticketIds: [TICKET], teamId: TECH.id, level: 2, agentId: SPECIALIST, releasedBy: null }, { type: 'SYSTEM', id: 'agent-deactivated' }],
      ]);
      quiet(escalation);
      expectOk(escalation.take(ctxOf(HELPER))); // the team takes it again
      expect(escalation.holderId).toBe(HELPER);
    });

    it('keeps an escalation that waits for information waiting, without a taker; the answer then puts it PENDING, not IN_PROGRESS', () => {
      const escalation = taken();
      const requestId = expectOk(escalation.requestInformation('Which browser?', specialist()));
      quiet(escalation);
      expectOk(escalation.release(system()));
      expect(escalation.state).toBe(EscalationState.AWAITING_INFORMATION);
      expect(escalation.holderId).toBeNull();
      expect(types(escalation)).toEqual(['escalations.escalation-released']);
      quiet(escalation);
      expectOk(escalation.provideInformation('Firefox', helpDesk));
      expect(escalation.state).toBe(EscalationState.PENDING);
      expect(escalation.peekEvents().map((e) => [e.type, e.payload])).toEqual([
        ['escalations.information-provided', { escalationId: escalation.id, productId: PRODUCT, ticketIds: [TICKET], teamId: TECH.id, level: 2, requestId }],
      ]);
      expect(escalation.toSnapshot().informationRequests[0]).toMatchObject({ answer: 'Firefox', answeredBy: HELPER });
    });

    it('still answers a taken escalation back IN_PROGRESS', () => {
      const escalation = taken();
      expectOk(escalation.requestInformation('Which browser?', specialist()));
      expectOk(escalation.provideInformation('Firefox', helpDesk));
      expect(escalation.state).toBe(EscalationState.IN_PROGRESS);
    });

    it('refuses an escalation nobody holds (PENDING, or released already) and a closed one, recording nothing', () => {
      const released = taken();
      expectOk(released.release(system()));
      quiet(released);
      const resolved = taken();
      expectOk(resolved.resolve('Fixed', specialist()));
      const returned = anEscalation();
      expectOk(returned.returnToHelpDesk('Not ours', specialist()));
      for (const [escalation, state] of [[anEscalation(), 'PENDING'], [released, 'PENDING'], [quiet(resolved), 'RESOLVED'], [quiet(returned), 'RETURNED']] as const) {
        expect(escalation.isReleasable).toBe(false);
        expect(expectErr(escalation.release(system()), EscalationTransitionNotAllowedError).state).toBe(state);
        expect(types(escalation)).toEqual([]);
      }
      const waitingReleased = taken();
      expectOk(waitingReleased.requestInformation('Which browser?', specialist()));
      expectOk(waitingReleased.release(system()));
      quiet(waitingReleased);
      expect(waitingReleased.isReleasable).toBe(false);
      expect(expectErr(waitingReleased.release(system()), EscalationTransitionNotAllowedError).state).toBe('AWAITING_INFORMATION');
    });

    it('is releasable while someone holds it and it is open (PENDING assigned, IN_PROGRESS or AWAITING_INFORMATION)', () => {
      const working = taken();
      const waiting = taken();
      expectOk(waiting.requestInformation('Which browser?', specialist()));
      const reserved = anEscalation();
      expectOk(reserved.assign(ASSIGNEE_ID, helpDesk));
      expect([working.isReleasable, waiting.isReleasable, reserved.isReleasable]).toEqual([true, true, true]);
    });

    // ADR-0130 §4: letting go of an assignment that was never taken.
    it('releases a PENDING assigned escalation: it stays PENDING with nobody, untaken, with the same event', () => {
      const escalation = anEscalation();
      expectOk(escalation.assign(ASSIGNEE_ID, helpDesk));
      quiet(escalation);
      expectOk(escalation.release(ctxOf(HELPER)));
      expect(escalation.state).toBe(EscalationState.PENDING);
      expect(escalation.holderId).toBeNull();
      expect(escalation.isReleasable).toBe(false);
      expect(escalation.toSnapshot().legs).toEqual([expect.objectContaining({ takenBy: null, takenAt: null })]);
      expect(escalation.peekEvents().map((e) => [e.type, e.payload, e.actor])).toEqual([
        ['escalations.escalation-released', { escalationId: escalation.id, productId: PRODUCT, ticketIds: [TICKET], teamId: TECH.id, level: 2, agentId: ASSIGNEE_ID, releasedBy: HELPER }, { type: 'AGENT', id: HELPER }],
      ]);
    });

    it('releases a PENDING assigned escalation as the system too, for a deactivated agent (ADR-0065 §2)', () => {
      const escalation = anEscalation();
      expectOk(escalation.assign(ASSIGNEE_ID, helpDesk));
      quiet(escalation);
      expectOk(escalation.release(system()));
      expect(escalation.state).toBe(EscalationState.PENDING);
      expect(escalation.holderId).toBeNull();
      expect(escalation.peekEvents()[0]?.payload).toMatchObject({ agentId: ASSIGNEE_ID, releasedBy: null });
    });

    // ADR-0071 §9: a person lets go of it too, the same release; who may is the use case's.
    it('lets an agent release it as well, naming who released it next to who had it', () => {
      const escalation = taken();
      expectOk(escalation.release(ctxOf(HELPER)));
      expect(escalation.state).toBe(EscalationState.PENDING);
      expect(escalation.holderId).toBeNull();
      expect(escalation.peekEvents().map((e) => [e.type, e.payload, e.actor])).toEqual([
        ['escalations.escalation-released', { escalationId: escalation.id, productId: PRODUCT, ticketIds: [TICKET], teamId: TECH.id, level: 2, agentId: SPECIALIST, releasedBy: HELPER }, { type: 'AGENT', id: HELPER }],
      ]);
    });

    it('refuses a contact or a service: only an agent or the system releases', () => {
      const service = new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000e1', scopes: [] } });
      expect(expectErr(taken().release(service), InvalidEscalationDataError).field).toBe('actor');
    });

    it('releases the current leg only: a leg taken before a redirect keeps who took it', () => {
      const escalation = taken();
      expectOk(escalation.redirect(BILLING, 'Billing issue', specialist()));
      expectOk(escalation.take(ctxOf(HELPER)));
      quiet(escalation);
      expectOk(escalation.release(system()));
      expect(escalation.toSnapshot().legs.map((leg) => leg.takenBy)).toEqual([SPECIALIST, null]);
      expect(escalation.redirectCount).toBe(1);
    });
  });

  // ADR-0071 §2: choosing who holds the current leg; which agents may be chosen and who may choose is the use case's.
  describe('assign (ADR-0071)', () => {
    const ASSIGNEE = '00000000-0000-7000-8000-00000000a003';
    const assigned = (escalation: Escalation) => escalation.peekEvents().map((e) => [e.type, e.payload, e.actor]);

    // ADR-0130 §1: assigning never changes the state, nor meets the time to take.
    it('keeps a PENDING escalation PENDING with the assignee holding it, untaken, and says who had it (nobody)', () => {
      const escalation = anEscalation();
      clock.advance({ minutes: 7 });
      expect(expectOk(escalation.assign(ASSIGNEE, ctxOf(HELPER)))).toBe(true);
      expect(escalation.state).toBe(EscalationState.PENDING);
      expect(escalation.holderId).toBe(ASSIGNEE);
      expect(escalation.toSnapshot().legs).toEqual([expect.objectContaining({ teamId: TECH.id, takenBy: ASSIGNEE, takenAt: null })]);
      expect(assigned(escalation)).toEqual([
        ['escalations.escalation-assigned', { escalationId: escalation.id, productId: PRODUCT, ticketIds: [TICKET], teamId: TECH.id, level: 2, agentId: ASSIGNEE, previousAgentId: null }, { type: 'AGENT', id: HELPER }],
      ]);
    });

    it('keeps it PENDING and untaken when the agent assigns it to themselves too: no longer taking it (ADR-0130 §1)', () => {
      const escalation = anEscalation();
      expect(expectOk(escalation.assign(SPECIALIST, specialist()))).toBe(true);
      expect(escalation.state).toBe(EscalationState.PENDING);
      expect(escalation.toSnapshot().legs[0]).toMatchObject({ takenBy: SPECIALIST, takenAt: null });
      expect(assigned(escalation)).toEqual([
        ['escalations.escalation-assigned', { escalationId: escalation.id, productId: PRODUCT, ticketIds: [TICKET], teamId: TECH.id, level: 2, agentId: SPECIALIST, previousAgentId: null }, { type: 'AGENT', id: SPECIALIST }],
      ]);
    });

    it('changes the assignee of a PENDING assigned escalation, which stays PENDING and untaken, naming the one it had', () => {
      const escalation = anEscalation();
      expectOk(escalation.assign(SPECIALIST, specialist()));
      quiet(escalation);
      clock.advance({ minutes: 3 });
      expect(expectOk(escalation.assign(ASSIGNEE, ctxOf(HELPER)))).toBe(true);
      expect(escalation.state).toBe(EscalationState.PENDING);
      expect(escalation.toSnapshot().legs[0]).toMatchObject({ takenBy: ASSIGNEE, takenAt: null });
      expect(assigned(escalation)).toEqual([
        ['escalations.escalation-assigned', { escalationId: escalation.id, productId: PRODUCT, ticketIds: [TICKET], teamId: TECH.id, level: 2, agentId: ASSIGNEE, previousAgentId: SPECIALIST }, { type: 'AGENT', id: HELPER }],
      ]);
    });

    it('changes nothing and records nothing when the assignee of a PENDING escalation is assigned again', () => {
      const escalation = anEscalation();
      expectOk(escalation.assign(ASSIGNEE, ctxOf(HELPER)));
      quiet(escalation);
      const before = escalation.toSnapshot();
      expect(expectOk(escalation.assign(ASSIGNEE, specialist()))).toBe(false);
      expect(escalation.toSnapshot()).toEqual(before);
      expect(types(escalation)).toEqual([]);
    });

    it('reassigns an IN_PROGRESS escalation on the same leg, keeping when it was first taken', () => {
      const escalation = taken();
      const takenAt = escalation.toSnapshot().legs[0]?.takenAt;
      clock.advance({ minutes: 30 });
      expectOk(escalation.assign(ASSIGNEE, ctxOf(HELPER)));
      expect(escalation.state).toBe(EscalationState.IN_PROGRESS);
      expect(escalation.redirectCount).toBe(0);
      expect(escalation.toSnapshot().legs).toEqual([expect.objectContaining({ takenBy: ASSIGNEE, takenAt })]);
      expect(assigned(escalation)).toEqual([
        ['escalations.escalation-assigned', { escalationId: escalation.id, productId: PRODUCT, ticketIds: [TICKET], teamId: TECH.id, level: 2, agentId: ASSIGNEE, previousAgentId: SPECIALIST }, { type: 'AGENT', id: HELPER }],
      ]);
    });

    it('reassigns one that waits for information, which keeps waiting', () => {
      const escalation = taken();
      expectOk(escalation.requestInformation('Which browser?', specialist()));
      quiet(escalation);
      expectOk(escalation.assign(ASSIGNEE, specialist()));
      expect(escalation.state).toBe(EscalationState.AWAITING_INFORMATION);
      expect(escalation.holderId).toBe(ASSIGNEE);
      expect(escalation.peekEvents()[0]?.payload).toMatchObject({ agentId: ASSIGNEE, previousAgentId: SPECIALIST });
    });

    it('assigns one released while it waited (ADR-0065 §2): it keeps waiting, and the answer then puts it IN_PROGRESS', () => {
      const escalation = taken();
      expectOk(escalation.requestInformation('Which browser?', specialist()));
      expectOk(escalation.release(new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'agent-deactivated' } })));
      quiet(escalation);
      expectOk(escalation.assign(ASSIGNEE, ctxOf(HELPER)));
      expect(escalation.state).toBe(EscalationState.AWAITING_INFORMATION);
      expect(escalation.toSnapshot().legs[0]).toMatchObject({ takenBy: ASSIGNEE, takenAt: clock.now() });
      expect(escalation.peekEvents()[0]?.payload).toMatchObject({ agentId: ASSIGNEE, previousAgentId: null });
      quiet(escalation);
      expectOk(escalation.provideInformation('Firefox', helpDesk));
      expect(escalation.state).toBe(EscalationState.IN_PROGRESS);
    });

    it('changes nothing and records nothing when the agent already holds it', () => {
      const escalation = taken();
      const before = escalation.toSnapshot();
      expect(expectOk(escalation.assign(SPECIALIST, ctxOf(HELPER)))).toBe(false);
      expect(escalation.toSnapshot()).toEqual(before);
      expect(types(escalation)).toEqual([]);
    });

    it('refuses a closed escalation, recording nothing', () => {
      const resolved = taken();
      expectOk(resolved.resolve('Fixed', specialist()));
      const returned = anEscalation();
      expectOk(returned.returnToHelpDesk('Not ours', specialist()));
      for (const [escalation, state] of [[quiet(resolved), 'RESOLVED'], [quiet(returned), 'RETURNED']] as const) {
        expect(expectErr(escalation.assign(ASSIGNEE, specialist()), EscalationTransitionNotAllowedError).state).toBe(state);
        expect(types(escalation)).toEqual([]);
      }
    });

    it('refuses an actor that is not an agent and a value that is not an agent id', () => {
      const system = new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'agent-deactivated' } });
      expect(expectErr(anEscalation().assign(ASSIGNEE, system), InvalidEscalationDataError).field).toBe('actor');
      expect(expectErr(anEscalation().assign('not-an-id', specialist()), InvalidEscalationDataError).field).toBe('agentId');
    });
  });

  describe('resolve', () => {
    it('closes an IN_PROGRESS escalation as RESOLVED with its note', () => {
      const escalation = taken();
      expectOk(escalation.resolve('Reset the SSO binding', specialist()));
      expect(escalation.state).toBe(EscalationState.RESOLVED);
      expect(escalation.isOpen).toBe(false);
      expect(escalation.toSnapshot().closure).toEqual({ kind: 'RESOLVED', text: 'Reset the SSO binding', by: SPECIALIST, at: clock.now() });
      expect(escalation.peekEvents().map((e) => [e.type, e.payload])).toEqual([
        ['escalations.escalation-resolved', { escalationId: escalation.id, productId: PRODUCT, ticketIds: [TICKET], teamId: TECH.id, level: 2 }],
      ]);
    });

    it('needs a resolution note', () => {
      expect(expectErr(taken().resolve('  ', specialist()), InvalidEscalationDataError).field).toBe('resolution');
    });

    it.each([
      ['PENDING', (): Escalation => anEscalation()],
      ['AWAITING_INFORMATION', (): Escalation => {
        const escalation = taken();
        expectOk(escalation.requestInformation('?', specialist()));
        return escalation;
      }],
    ])('refuses to resolve while %s', (state, make) => {
      expect(expectErr(make().resolve('Done', specialist()), EscalationTransitionNotAllowedError).state).toBe(state);
    });
  });

  describe('return to the help desk (ADR-0055 §2)', () => {
    it.each([
      ['PENDING', (): Escalation => anEscalation()],
      ['IN_PROGRESS', (): Escalation => taken()],
    ])('closes a %s escalation as RETURNED, terminal, with its reason', (_, make) => {
      const escalation = make();
      expectOk(escalation.returnToHelpDesk('Not ours', specialist()));
      expect(escalation.state).toBe(EscalationState.RETURNED);
      expect(escalation.toSnapshot().closure).toMatchObject({ kind: 'RETURNED', text: 'Not ours', by: SPECIALIST });
      expect(types(escalation)).toEqual(['escalations.escalation-returned']);
      expect(expectErr(escalation.take(specialist()), EscalationTransitionNotAllowedError).state).toBe('RETURNED');
    });

    it('needs a reason and refuses an escalation waiting for information', () => {
      expect(expectErr(taken().returnToHelpDesk('', specialist()), InvalidEscalationDataError).field).toBe('reason');
      const waiting = taken();
      expectOk(waiting.requestInformation('?', specialist()));
      expect(expectErr(waiting.returnToHelpDesk('Not ours', specialist()), EscalationTransitionNotAllowedError).state).toBe('AWAITING_INFORMATION');
    });
  });

  describe('redirect (ADR-0004, ADR-0019, ADR-0055 §3)', () => {
    it('moves to another team within the same escalation: a new PENDING leg with the level of that team, history kept', () => {
      const escalation = taken();
      clock.advance({ minutes: 30 });
      expectOk(escalation.redirect(DEV, 'Needs a code change', specialist()));
      expect(escalation.state).toBe(EscalationState.PENDING);
      expect(escalation.teamId).toBe(DEV.id);
      expect(escalation.level).toBe(3);
      expect(escalation.holderId).toBeNull();
      expect(escalation.redirectCount).toBe(1);
      expect(escalation.toSnapshot().legs).toEqual([
        { teamId: TECH.id, level: 2, startedAt: new Date('2026-01-01T00:00:00.000Z'), reason: null, takenBy: SPECIALIST, takenAt: new Date('2026-01-01T00:00:00.000Z'), sla: null },
        { teamId: DEV.id, level: 3, startedAt: clock.now(), reason: 'Needs a code change', takenBy: null, takenAt: null, sla: null },
      ]);
      expect(escalation.peekEvents().map((e) => [e.type, e.payload])).toEqual([
        ['escalations.escalation-redirected', { escalationId: escalation.id, productId: PRODUCT, ticketIds: [TICKET], fromTeamId: TECH.id, teamId: DEV.id, level: 3, redirectCount: 1 }],
      ]);
    });

    it(`allows ${MAX_REDIRECTS} redirects; then it can only be resolved or returned`, () => {
      const escalation = anEscalation();
      expectOk(escalation.redirect(BILLING, 'Billing', specialist()));
      expectOk(escalation.redirect(DEV, 'Code', specialist()));
      expectErr(escalation.redirect(ONBOARDING, 'Onboarding', specialist()), RedirectLimitReachedError);
      expect(escalation.teamId).toBe(DEV.id);
      expectOk(escalation.returnToHelpDesk('Nobody owns it', specialist()));
    });

    it.each<[string, EscalationTarget, string]>([
      ['the team it is at', TECH, 'SAME_TEAM'],
      ['the owner team', { id: HELP_DESK, productId: PRODUCT, level: 2 }, 'SAME_TEAM'],
      ['a team of another product', { ...BILLING, productId: OTHER_PRODUCT }, 'OTHER_PRODUCT'],
      ['the help desk level', { ...BILLING, level: 1 }, 'HELP_DESK_LEVEL'],
    ])('refuses %s', (_, target, reason) => {
      expect(expectErr(taken().redirect(target, 'Elsewhere', specialist()), InvalidEscalationTargetError).reason).toBe(reason);
    });

    it('needs a reason and refuses a closed escalation or one waiting for information', () => {
      expect(expectErr(taken().redirect(BILLING, ' ', specialist()), InvalidEscalationDataError).field).toBe('reason');
      const waiting = taken();
      expectOk(waiting.requestInformation('?', specialist()));
      expectErr(waiting.redirect(BILLING, 'Billing', specialist()), EscalationTransitionNotAllowedError);
      const resolved = taken();
      expectOk(resolved.resolve('Done', specialist()));
      expectErr(resolved.redirect(BILLING, 'Billing', specialist()), EscalationTransitionNotAllowedError);
    });
  });

  describe('notes', () => {
    it('keeps a note of an open escalation and says so by id', () => {
      const escalation = taken();
      const noteId = expectOk(escalation.addNote(' Checked the logs ', specialist()));
      expect(escalation.toSnapshot().notes).toEqual([{ id: noteId, authorId: SPECIALIST, body: 'Checked the logs', createdAt: clock.now() }]);
      expect(escalation.peekEvents().map((e) => [e.type, e.payload])).toEqual([['escalations.note-added', { escalationId: escalation.id, productId: PRODUCT, ticketIds: escalation.ticketIds, teamId: escalation.teamId, noteId }]]);
    });

    it('refuses an empty note, a note on a closed escalation and more notes than it keeps', () => {
      const escalation = taken();
      expect(expectErr(escalation.addNote('', specialist()), InvalidEscalationDataError).field).toBe('note');
      for (let i = 0; i < 200; i += 1) expectOk(escalation.addNote(`note ${i}`, specialist()));
      expect(expectErr(escalation.addNote('one more', specialist()), EscalationLimitReachedError).what).toBe('notes');
      const returned = anEscalation();
      expectOk(returned.returnToHelpDesk('Not ours', specialist()));
      expectErr(returned.addNote('late', specialist()), EscalationTransitionNotAllowedError);
    });
  });

  it('rebuilds from its snapshot as an equal, independent copy', () => {
    const escalation = taken();
    expectOk(escalation.requestInformation('?', specialist()));
    const snapshot = escalation.toSnapshot();
    const copy = Escalation.fromSnapshot(snapshot);
    expect(copy.toSnapshot()).toEqual(snapshot);
    snapshot.legs[0]!.startedAt.setFullYear(1999);
    expect(copy.toSnapshot().legs[0]!.startedAt.getUTCFullYear()).toBe(2026);
  });

  describe('the refusals of a link (ADR-0066 §2, §5)', () => {
    it.each(['OTHER_PRODUCT', 'PENDING_TRIAGE', 'DISCARDED', 'SOLVED', 'CLOSED'] as const)('names the ticket and why it takes no link: %s', (reason) => {
      const error = new TicketNotLinkableError(reason);
      expect([error.code, error.reason, error.problemField]).toEqual(['TICKET_NOT_LINKABLE', reason, { field: 'ticketId', reason }]);
    });

    it('names the origin ticket as one that is never unlinked', () => {
      const error = new TicketNotUnlinkableError('ORIGIN');
      expect([error.code, error.reason, error.problemField]).toEqual(['TICKET_NOT_UNLINKABLE', 'ORIGIN', { field: 'ticketId', reason: 'ORIGIN' }]);
    });
  });
});
