import { beforeEach, describe, expect, it } from 'vitest';
import { FakeEscalatedTickets, FakeEscalationTeamDirectory } from '../../../../test/fakes/fake-escalation-ports.js';
import { InMemoryEscalationRepository } from '../../../../test/in-memory/in-memory-escalation.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { Escalation } from '../../domain/escalation.js';
import type { EscalationSnapshot, EscalationState } from '../../domain/escalation.js';
import { EscalatedTicketNotFoundError } from '../../domain/escalation.errors.js';
import { EscalationPolicy } from '../escalation.policy.js';
import { GetTicketEscalationDialogue } from '../get-ticket-escalation-dialogue.js';
import type { EscalationDialogueLimits, EscalationDialogueTexts } from '../get-ticket-escalation-dialogue.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const LINKED = '00000000-0000-7000-8000-0000000000b2';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH = '00000000-0000-7000-8000-0000000000c2';
const BILLING = '00000000-0000-7000-8000-0000000000c3';
const EMAIL = 'jane.canary@acme.example.com';
const MARK = '[mark]';
const LIMITS: EscalationDialogueLimits = { escalations: 2, steps: 3, textLength: 30 };

const agent = (agentId: string, teamIds: string[], role: ProductRole = 'AGENT'): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role }], teamIds });
const HELPER = agent('00000000-0000-7000-8000-00000000a001', [HELP_DESK]);
const SPECIALIST = agent('00000000-0000-7000-8000-00000000a002', [TECH]);
const BILLER = agent('00000000-0000-7000-8000-00000000a003', [BILLING]);
const FORMER = '00000000-0000-7000-8000-00000000a009'; // an agent who is in neither team now
const agentIdOf = (actor: ActorRef): string => (actor.type === 'AGENT' ? actor.agentId : '');
const CUSTOMER: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: '00000000-0000-7000-8000-0000000000d1', productId: PRODUCT, companyScope: false };

const idOf = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const at = (n: number): Date => new Date(Date.UTC(2026, 10, 25, 10, n));

/** A stored escalation of TICKET, at TECH unless said otherwise, opened by the help desk. */
const anEscalation = (n: number, overrides: Partial<EscalationSnapshot> = {}): Escalation =>
  Escalation.fromSnapshot({
    id: idOf(n),
    version: 0,
    productId: PRODUCT,
    ownerTeamId: HELP_DESK,
    tickets: [{ ticketId: TICKET, windowKey: idOf(n) }],
    state: 'IN_PROGRESS',
    reason: `reason ${n}`,
    summary: `summary ${n}`,
    openedBy: agentIdOf(HELPER),
    openedAt: at(n),
    legs: [{ teamId: TECH, level: 2, startedAt: at(n), reason: null, takenBy: null, takenAt: null, sla: null }],
    informationRequests: [],
    notes: [],
    closure: null,
    levelSlaSuspended: false,
    levelSlaAtRiskAt: null,
    relatedLinkSkips: [],
    ...overrides,
  });

class FakeTexts implements EscalationDialogueTexts {
  readonly asked: string[][] = [];
  redactionOf(ticketIds: readonly string[]): Promise<(text: string) => string> {
    this.asked.push([...ticketIds]);
    return Promise.resolve((text: string) => text.replaceAll(EMAIL, MARK));
  }
}

/**
 * ADR-0104 §5, the escalations side of `get_escalation_dialogue`: the escalations of a ticket the agent may read, with the panel's own rules (the ticket, then
 * each escalation, ADR-0055 §6), then the caller's two keys for the ticket's product; the dialogue as steps with their side, never a person, never a file name.
 */
describe('GetTicketEscalationDialogue', () => {
  let escalations: InMemoryEscalationRepository;
  let tickets: FakeEscalatedTickets;
  let teams: FakeEscalationTeamDirectory;
  let texts: FakeTexts;
  let asked: string[];

  beforeEach(() => {
    escalations = new InMemoryEscalationRepository();
    tickets = new FakeEscalatedTickets();
    tickets.put({ id: TICKET, productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'OPEN' });
    teams = new FakeEscalationTeamDirectory();
    teams.put({ id: HELP_DESK, productId: PRODUCT, level: 1, memberIds: [agentIdOf(HELPER)] });
    teams.put({ id: TECH, productId: PRODUCT, level: 2, memberIds: [agentIdOf(SPECIALIST)] });
    teams.put({ id: BILLING, productId: PRODUCT, level: 2, memberIds: [agentIdOf(BILLER)] });
    texts = new FakeTexts();
    asked = [];
  });

  const dialogue = () => new GetTicketEscalationDialogue({ escalations, tickets, policy: new EscalationPolicy(), teams, texts, limits: LIMITS });
  const allowedFor = (productId: string): Promise<boolean> => (asked.push(productId), Promise.resolve(true));
  const store = async (...stored: Escalation[]) => {
    for (const escalation of stored) expectOk(await escalations.save(escalation));
  };

  it('answers the escalations the agent reads, the open ones first, then the most recent, up to the cap, and how many more there are', async () => {
    await store(
      anEscalation(1, { state: 'RESOLVED', closure: { kind: 'RESOLVED', text: 'fixed', by: agentIdOf(SPECIALIST), at: at(20) } }),
      anEscalation(2, { state: 'RETURNED', closure: { kind: 'RETURNED', text: 'not ours', by: agentIdOf(SPECIALIST), at: at(21) } }),
      anEscalation(3, { state: 'PENDING' }),
    );

    const view = expectOk(await dialogue().execute({ actor: HELPER, ticketId: TICKET, allowedFor }));

    expect(view).toMatchObject({ ticketId: TICKET, productId: PRODUCT, moreEscalations: 1 });
    expect(view.escalations.map(({ escalationId, state, teamId, level, openedAt, closedAt }) => ({ escalationId, state, teamId, level, openedAt, closedAt }))).toEqual([
      { escalationId: idOf(3), state: 'PENDING', teamId: TECH, level: 2, openedAt: at(3), closedAt: null },
      { escalationId: idOf(2), state: 'RETURNED', teamId: TECH, level: 2, openedAt: at(2), closedAt: at(21) },
    ]);
  });

  it('answers every step with text, oldest first, with its kind and the side that wrote it: the help desk or the team', async () => {
    await store(
      anEscalation(1, {
        state: 'RESOLVED',
        legs: [
          { teamId: BILLING, level: 2, startedAt: at(1), reason: null, takenBy: null, takenAt: null, sla: null },
          { teamId: TECH, level: 2, startedAt: at(4), reason: 'it is technical', takenBy: null, takenAt: null, sla: null },
        ],
        informationRequests: [{ id: idOf(50), question: 'which browser?', askedBy: agentIdOf(BILLER), askedAt: at(2), answer: 'Firefox', answeredBy: agentIdOf(HELPER), answeredAt: at(3) }],
        notes: [
          { id: idOf(60), authorId: agentIdOf(SPECIALIST), body: 'looking', createdAt: at(5) },
          { id: idOf(61), authorId: agentIdOf(HELPER), body: 'thanks', createdAt: at(6) },
          { id: idOf(62), authorId: FORMER, body: 'who am I', createdAt: at(7) },
        ],
        closure: { kind: 'RESOLVED', text: 'fixed', by: agentIdOf(SPECIALIST), at: at(8) },
      }),
    );

    const view = expectOk(await new GetTicketEscalationDialogue({ escalations, tickets, policy: new EscalationPolicy(), teams, texts, limits: { ...LIMITS, steps: 20 } }).execute({ actor: HELPER, ticketId: TICKET, allowedFor }));

    expect(view.escalations[0]?.steps.map(({ kind, side, at: when, text }) => ({ kind, side, at: when, text }))).toEqual([
      { kind: 'OPENED', side: 'HELP_DESK', at: at(1), text: 'reason 1\n\nsummary 1' },
      { kind: 'INFORMATION_REQUESTED', side: 'TEAM', at: at(2), text: 'which browser?' },
      { kind: 'INFORMATION_PROVIDED', side: 'HELP_DESK', at: at(3), text: 'Firefox' },
      { kind: 'REDIRECTED', side: 'TEAM', at: at(4), text: 'it is technical' },
      { kind: 'ESCALATION_NOTE', side: 'TEAM', at: at(5), text: 'looking' },
      { kind: 'ESCALATION_NOTE', side: 'HELP_DESK', at: at(6), text: 'thanks' },
      { kind: 'ESCALATION_NOTE', side: null, at: at(7), text: 'who am I' }, // in neither team now: the read cannot tell, and never guesses
      { kind: 'RESOLVED', side: 'TEAM', at: at(8), text: 'fixed' },
    ]);
    expect(view.escalations[0]?.earlierSteps).toBe(0);
  });

  it('answers the most recent steps up to the cap, oldest first, and how many earlier ones are left out; a question not answered yet has no answer step', async () => {
    await store(
      anEscalation(1, {
        state: 'RETURNED',
        informationRequests: [{ id: idOf(50), question: 'which browser?', askedBy: agentIdOf(SPECIALIST), askedAt: at(2), answer: null, answeredBy: null, answeredAt: null }],
        notes: [{ id: idOf(60), authorId: agentIdOf(SPECIALIST), body: 'looking', createdAt: at(5) }],
        closure: { kind: 'RETURNED', text: 'not ours', by: agentIdOf(SPECIALIST), at: at(8) },
      }),
    );

    const view = expectOk(await dialogue().execute({ actor: HELPER, ticketId: TICKET, allowedFor }));

    expect(view.escalations[0]?.steps.map((step) => step.kind)).toEqual(['INFORMATION_REQUESTED', 'ESCALATION_NOTE', 'RETURNED']);
    expect(view.escalations[0]?.earlierSteps).toBe(1);
  });

  it('passes every text through the protections: the customers\' e-mails of all its tickets replaced, then the cap in characters', async () => {
    await store(
      anEscalation(1, {
        tickets: [{ ticketId: TICKET, windowKey: idOf(1) }, { ticketId: LINKED, windowKey: idOf(1) }],
        notes: [{ id: idOf(60), authorId: agentIdOf(SPECIALIST), body: `Called ${EMAIL} 😀 about a refund that took too long`, createdAt: at(5) }],
      }),
    );

    const view = expectOk(await dialogue().execute({ actor: HELPER, ticketId: TICKET, allowedFor }));

    expect(view.escalations[0]?.steps.at(-1)).toMatchObject({ text: `Called ${MARK} 😀 about a refund`, truncated: true });
    expect(texts.asked).toEqual([[TICKET, LINKED]]);
    expect(JSON.stringify(view)).not.toContain('jane.canary');
  });

  it('never answers who wrote a step nor any file name: the side only', async () => {
    await store(anEscalation(1, { notes: [{ id: idOf(60), authorId: agentIdOf(SPECIALIST), body: 'looking', createdAt: at(5) }] }));

    const view = expectOk(await dialogue().execute({ actor: HELPER, ticketId: TICKET, allowedFor }));

    expect(JSON.stringify(view)).not.toMatch(new RegExp([HELPER, SPECIALIST].map(agentIdOf).join('|'), 'u'));
  });

  it('answers a specialist only the escalations at their team (ADR-0055 §6), though they do not see the ticket as its help desk', async () => {
    await store(anEscalation(1), anEscalation(2, { legs: [{ teamId: BILLING, level: 2, startedAt: at(2), reason: null, takenBy: null, takenAt: null, sla: null }] }));

    const view = expectOk(await dialogue().execute({ actor: SPECIALIST, ticketId: TICKET, allowedFor }));

    expect(view.escalations.map((escalation) => escalation.escalationId)).toEqual([idOf(1)]);
    expect(view.moreEscalations).toBe(0);
    expect(asked).toEqual([PRODUCT]);
  });

  it('asks the caller\'s two keys once, for the ticket\'s product, only after the policy let the agent read the ticket', async () => {
    await store(anEscalation(1));

    const outsider = agent('00000000-0000-7000-8000-00000000a0ff', []);
    expectErr(await dialogue().execute({ actor: outsider, ticketId: TICKET, allowedFor }), EscalatedTicketNotFoundError);
    expect(asked).toEqual([]);
    expectOk(await dialogue().execute({ actor: HELPER, ticketId: TICKET, allowedFor }));
    expect(asked).toEqual([PRODUCT]);
  });

  it('answers not found, the same as for a ticket nobody has, when the keys are off: what failed is never told, and no text is read', async () => {
    await store(anEscalation(1));

    expectErr(await dialogue().execute({ actor: HELPER, ticketId: TICKET, allowedFor: () => Promise.resolve(false) }), EscalatedTicketNotFoundError);
    expectErr(await dialogue().execute({ actor: HELPER, ticketId: idOf(999), allowedFor }), EscalatedTicketNotFoundError);
    expectErr(await dialogue().execute({ actor: HELPER, ticketId: 'IBU-1', allowedFor }), EscalatedTicketNotFoundError);
    expectErr(await dialogue().execute({ actor: CUSTOMER, ticketId: TICKET, allowedFor }), EscalatedTicketNotFoundError);
    expect(texts.asked).toEqual([]);
  });

  it('answers no escalations for a ticket the agent reads that has none', async () => {
    const view = expectOk(await dialogue().execute({ actor: HELPER, ticketId: TICKET, allowedFor }));

    expect(view).toEqual({ ticketId: TICKET, productId: PRODUCT, escalations: [], moreEscalations: 0 });
  });

  it.each<EscalationState>(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION'])('counts %s as open', async (state) => {
    await store(anEscalation(1, { state }), anEscalation(2, { state: 'RESOLVED', closure: { kind: 'RESOLVED', text: 'x', by: agentIdOf(SPECIALIST), at: at(9) } }));

    const view = expectOk(await dialogue().execute({ actor: HELPER, ticketId: TICKET, allowedFor }));

    expect(view.escalations.map((escalation) => escalation.escalationId)).toEqual([idOf(1), idOf(2)]);
  });

  // ADR-0191 §5: what the texts of an escalation say is of the customer of the ticket it was opened from.
  it('leaves out, and does not count, the escalations opened from a ticket whose data are frozen', async () => {
    const FROZEN = '00000000-0000-7000-8000-0000000000e9';
    tickets.put({ id: FROZEN, productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'OPEN', frozen: true });
    await store(anEscalation(1, { tickets: [{ ticketId: FROZEN, windowKey: idOf(1) }, { ticketId: TICKET, windowKey: idOf(1) }] }), anEscalation(2));

    const view = expectOk(await dialogue().execute({ actor: HELPER, ticketId: TICKET, allowedFor }));

    expect(view.escalations.map(({ escalationId }) => escalationId)).toEqual([idOf(2)]);
    expect(view.moreEscalations).toBe(0);
    expect(texts.asked).toEqual([[TICKET]]);
  });
});
