import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Escalation, EscalationState, MAX_REDIRECTS } from '../escalation.js';
import type { EscalationTarget, OpenEscalationInput } from '../escalation.js';
import {
  EscalationLimitReachedError,
  EscalationTransitionNotAllowedError,
  InvalidEscalationDataError,
  InvalidEscalationTargetError,
  RedirectLimitReachedError,
} from '../escalation.errors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH: EscalationTarget = { id: '00000000-0000-7000-8000-0000000000c2', productId: PRODUCT, level: 2 };
const BILLING: EscalationTarget = { id: '00000000-0000-7000-8000-0000000000c3', productId: PRODUCT, level: 2 };
const DEV: EscalationTarget = { id: '00000000-0000-7000-8000-0000000000c4', productId: PRODUCT, level: 3 };
const ONBOARDING: EscalationTarget = { id: '00000000-0000-7000-8000-0000000000c5', productId: PRODUCT, level: 2 };
const HELPER = '00000000-0000-7000-8000-00000000a001';
const SPECIALIST = '00000000-0000-7000-8000-00000000a002';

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

  describe('the customer of its ticket (R3 review: the history of a customer reads only their escalations)', () => {
    const CONTACT = '00000000-0000-7000-8000-0000000000d1';
    const COMPANY = '00000000-0000-7000-8000-0000000000d2';
    const OTHER_COMPANY = '00000000-0000-7000-8000-0000000000d3';

    it('keeps the contact and the company of the ticket it was opened for, ids only', () => {
      const escalation = anEscalation({ customer: { contactId: CONTACT, companyId: COMPANY } });
      expect(escalation.toSnapshot().customer).toEqual({ contactId: CONTACT, companyId: COMPANY });
      expect(Escalation.fromSnapshot(escalation.toSnapshot()).toSnapshot().customer).toEqual({ contactId: CONTACT, companyId: COMPANY });
    });

    it('has none when it was opened without them (an escalation of before, or a ticket that could not be read)', () => {
      expect(anEscalation().toSnapshot().customer).toBeUndefined();
      expect(anEscalation().followTicketCompany(COMPANY)).toBe(false);
    });

    it('follows the company of its ticket, open or closed, and changes nothing for the same one', () => {
      const escalation = anEscalation({ customer: { contactId: CONTACT, companyId: COMPANY } });
      expect(escalation.followTicketCompany(COMPANY)).toBe(false);
      expectOk(escalation.returnToHelpDesk('Not ours', specialist()));
      expect(escalation.followTicketCompany(OTHER_COMPANY)).toBe(true);
      expect(escalation.followTicketCompany(null)).toBe(true);
      expect(escalation.toSnapshot().customer).toEqual({ contactId: CONTACT, companyId: null });
      expect(escalation.peekEvents().map((event) => event.type)).toEqual(['escalations.escalation-returned']); // no event: a fact of the ticket, not of the escalation
    });
  });

  describe('take', () => {
    it('puts a PENDING escalation IN_PROGRESS with the taker on the current leg, and says so with ids', () => {
      const escalation = anEscalation();
      clock.advance({ minutes: 5 });
      expectOk(escalation.take(specialist()));
      expect(escalation.state).toBe(EscalationState.IN_PROGRESS);
      expect(escalation.takerId).toBe(SPECIALIST);
      expect(escalation.toSnapshot().legs[0]).toMatchObject({ takenBy: SPECIALIST, takenAt: clock.now() });
      expect(escalation.peekEvents().map((e) => [e.type, e.payload])).toEqual([
        ['escalations.escalation-taken', { escalationId: escalation.id, productId: PRODUCT, ticketIds: [TICKET], teamId: TECH.id, level: 2, agentId: SPECIALIST }],
      ]);
    });

    it('refuses an escalation that is not PENDING', () => {
      expect(expectErr(taken().take(specialist()), EscalationTransitionNotAllowedError).state).toBe('IN_PROGRESS');
    });

    it('refuses an actor that is not an agent', () => {
      const system = new DefaultDomainContextFactory(clock, ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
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
      expect(escalation.takerId).toBeNull();
      expect(escalation.redirectCount).toBe(0);
      expect(escalation.toSnapshot().legs).toEqual([expect.objectContaining({ teamId: TECH.id, takenBy: null, takenAt: null })]);
      expect(escalation.peekEvents().map((e) => [e.type, e.payload, e.actor])).toEqual([
        ['escalations.escalation-released', { escalationId: escalation.id, productId: PRODUCT, ticketIds: [TICKET], teamId: TECH.id, level: 2, agentId: SPECIALIST }, { type: 'SYSTEM', id: 'agent-deactivated' }],
      ]);
      quiet(escalation);
      expectOk(escalation.take(ctxOf(HELPER))); // the team takes it again
      expect(escalation.takerId).toBe(HELPER);
    });

    it('keeps an escalation that waits for information waiting, without a taker; the answer then puts it PENDING, not IN_PROGRESS', () => {
      const escalation = taken();
      const requestId = expectOk(escalation.requestInformation('Which browser?', specialist()));
      quiet(escalation);
      expectOk(escalation.release(system()));
      expect(escalation.state).toBe(EscalationState.AWAITING_INFORMATION);
      expect(escalation.takerId).toBeNull();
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

    it('is releasable while someone holds it and it is being worked (IN_PROGRESS or AWAITING_INFORMATION)', () => {
      const working = taken();
      const waiting = taken();
      expectOk(waiting.requestInformation('Which browser?', specialist()));
      expect([working.isReleasable, waiting.isReleasable]).toEqual([true, true]);
    });

    it('is the system\'s alone: an agent never releases', () => {
      expect(expectErr(taken().release(specialist()), InvalidEscalationDataError).field).toBe('actor');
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
      expect(escalation.takerId).toBeNull();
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
});
