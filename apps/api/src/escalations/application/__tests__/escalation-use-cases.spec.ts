import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeEscalatedTickets, FakeEscalationAgentAccess, FakeEscalationTeamDirectory, FakeEscalationTicketDigests, FakeLevelSlaTermsDirectory, noRelatedLinks } from '../../../../test/fakes/fake-escalation-ports.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEscalationNames } from '../../../../test/in-memory/in-memory-escalation-names.js';
import { InMemoryEscalationRepository } from '../../../../test/in-memory/in-memory-escalation.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { FROZEN_AT, officer } from '../../../../test/support/frozen-data.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import type { EscalatedTicketPlace } from '../ports/escalated-tickets.js';
import {
  AssigneeNotInTeamError,
  EscalatedTicketNotFoundError,
  EscalationActionNotAllowedError,
  EscalationFrozenError,
  EscalationNotFoundError,
  EscalationQueueNotAllowedError,
  EscalationTransitionNotAllowedError,
  InvalidEscalationTargetError,
  RedirectLimitReachedError,
  TicketNotEscalatableError,
} from '../../domain/escalation.errors.js';
import { EscalationPolicy } from '../escalation.policy.js';
import { EscalationSlaKeeper } from '../escalation-sla-keeper.js';
import { LevelSlaNotices } from '../level-sla-notices.js';
import { LevelSlaViews } from '../level-sla-views.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import type { EscalationDeps } from '../escalation-deps.js';
import { EscalateTicket } from '../escalate-ticket.js';
import { AddEscalationNote, AssignEscalation, ProvideEscalationInformation, RedirectEscalation, ReleaseEscalation, RequestEscalationInformation, ResolveEscalation, ReturnEscalation, TakeEscalation } from '../escalation-actions.js';
import { GetEscalation, ListMyHelpDeskEscalations, ListTeamEscalations, ListTicketEscalations } from '../escalation-queries.js';
import type { HelpDeskTickets } from '../ports/help-desk-tickets.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const TICKET_2 = '00000000-0000-7000-8000-0000000000b2';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH = '00000000-0000-7000-8000-0000000000c2';
const BILLING = '00000000-0000-7000-8000-0000000000c3';
const DEV = '00000000-0000-7000-8000-0000000000c4';
const ONBOARDING = '00000000-0000-7000-8000-0000000000c5';
const OTHER_TEAM = '00000000-0000-7000-8000-0000000000c6';
const UNKNOWN_TEAM = '00000000-0000-7000-8000-0000000000cf';

const agent = (agentId: string, teamIds: string[], role: ProductRole = 'AGENT', productId = PRODUCT): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: [{ productId, role }],
  teamIds,
});
const HELPER = agent('00000000-0000-7000-8000-00000000a001', [HELP_DESK]);
const SPECIALIST = agent('00000000-0000-7000-8000-00000000a002', [TECH]);
const COLLEAGUE = agent('00000000-0000-7000-8000-00000000a003', [TECH]);
const TECH_LEAD = agent('00000000-0000-7000-8000-00000000a004', [TECH], 'SUPERVISOR');
const PRODUCT_SUPERVISOR = agent('00000000-0000-7000-8000-00000000a005', [], 'SUPERVISOR');
const BILLER = agent('00000000-0000-7000-8000-00000000a006', [BILLING]);
const OUTSIDER = agent('00000000-0000-7000-8000-00000000a007', [OTHER_TEAM], 'PRODUCT_ADMIN', OTHER_PRODUCT);
const DEVELOPER = agent('00000000-0000-7000-8000-00000000a008', [DEV]);
const HELP_DESK_SUPERVISOR = agent('00000000-0000-7000-8000-00000000a009', [HELP_DESK], 'SUPERVISOR');
const idOf = (actor: ActorRef): string => (actor.type === 'AGENT' ? actor.agentId : '');
const CUSTOMER: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: '00000000-0000-7000-8000-0000000000d1', productId: PRODUCT, companyScope: false };

describe('escalation use cases (docs/04, ADR-0055)', () => {
  let escalations: InMemoryEscalationRepository;
  let tickets: FakeEscalatedTickets;
  let deps: EscalationDeps;
  let ticketDigests: FakeEscalationTicketDigests;
  let agents: FakeEscalationAgentAccess;
  const DIGEST = { id: TICKET, number: 'IBU-7', subject: 'Cannot log in', excerpt: 'It fails since Monday', priority: 'HIGH' } as const;
  const DIGEST_2 = { id: TICKET_2, number: 'IBU-8', subject: null, excerpt: 'Billing question', priority: 'NORMAL' } as const;

  beforeEach(() => {
    escalations = new InMemoryEscalationRepository();
    tickets = new FakeEscalatedTickets();
    const teams = new FakeEscalationTeamDirectory();
    teams.put({ id: HELP_DESK, productId: PRODUCT, level: 1, memberIds: [] });
    teams.put({ id: TECH, productId: PRODUCT, level: 2, memberIds: [SPECIALIST, COLLEAGUE, TECH_LEAD].map(idOf) });
    teams.put({ id: BILLING, productId: PRODUCT, level: 2, memberIds: [] });
    teams.put({ id: DEV, productId: PRODUCT, level: 3, memberIds: [] });
    teams.put({ id: ONBOARDING, productId: PRODUCT, level: 2, memberIds: [] });
    teams.put({ id: OTHER_TEAM, productId: OTHER_PRODUCT, level: 2, memberIds: [] });
    agents = new FakeEscalationAgentAccess();
    for (const actor of [HELPER, SPECIALIST, COLLEAGUE, TECH_LEAD, PRODUCT_SUPERVISOR, BILLER, DEVELOPER, HELP_DESK_SUPERVISOR]) agents.grant(idOf(actor), PRODUCT);
    tickets.put({ id: TICKET, productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'OPEN' });
    tickets.put({ id: TICKET_2, productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'NEW' });
    ticketDigests = new FakeEscalationTicketDigests();
    ticketDigests.put(DIGEST);
    ticketDigests.put(DIGEST_2);
    deps = { escalations, queue: escalations, tickets, ticketDigests, teams, policy: new EscalationPolicy(), unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()),
      levelSla: new EscalationSlaKeeper({ terms: new FakeLevelSlaTermsDirectory(), tickets: ticketDigests, logger: new FakeAppLogger(), notices: new LevelSlaNotices(new InMemoryScheduler(new FakeIdGenerator())) }),
      slaViews: new LevelSlaViews({ terms: new FakeLevelSlaTermsDirectory(), clock: new FakeClock() }),
      clock: new FakeClock(),
      names: new InMemoryEscalationNames(),
    };
  });

  const escalate = (overrides: Partial<Parameters<EscalateTicket['execute']>[0]> = {}) =>
    new EscalateTicket(deps, noRelatedLinks()).execute({ actor: HELPER, ticketId: TICKET, teamId: TECH, reason: 'Login fails', summary: 'Since the update', ...overrides });
  const anEscalation = async (ticketId = TICKET): Promise<string> => expectOk(await escalate({ ticketId })).escalationId;
  const takenBy = async (actor: ActorRef = SPECIALIST): Promise<string> => {
    const id = await anEscalation();
    expectOk(await new TakeEscalation(deps).execute({ actor, escalationId: id }));
    return id;
  };

  describe('EscalateTicket', () => {
    it('opens a PENDING escalation from the owner help desk, and opens the escalation window of the ticket (keyed by its id)', async () => {
      const { escalationId } = expectOk(await escalate());
      expect(escalations.snapshots()).toEqual([expect.objectContaining({ id: escalationId, state: 'PENDING', ownerTeamId: HELP_DESK, tickets: [{ ticketId: TICKET, windowKey: escalationId }] })]);
      expect(tickets.opened).toEqual([{ ticketId: TICKET, windowKey: escalationId, opensWindow: true, actor: 'AGENT' }]);
      expect(escalations.outbox.map((event) => event.type)).toEqual(['escalations.escalation-opened']);
    });

    it('keeps the contact and the company of the ticket on the escalation, read from ticketing (R3 review)', async () => {
      ticketDigests.setCustomer(TICKET, { contactId: '00000000-0000-7000-8000-0000000000d1', companyId: '00000000-0000-7000-8000-0000000000d2' });
      const { escalationId } = expectOk(await escalate());
      expect(escalations.snapshots().find((s) => s.id === escalationId)?.tickets[0]?.customer).toEqual({ contactId: '00000000-0000-7000-8000-0000000000d1', companyId: '00000000-0000-7000-8000-0000000000d2' });
    });

    it('joins the open window when the ticket already has an open escalation: the ticket does not move again', async () => {
      const first = await anEscalation();
      const { escalationId } = expectOk(await escalate({ teamId: BILLING }));
      expect(escalations.snapshots().find((s) => s.id === escalationId)?.tickets).toEqual([{ ticketId: TICKET, windowKey: first }]);
      expect(tickets.opened.at(-1)).toEqual({ ticketId: TICKET, windowKey: first, opensWindow: false, actor: 'AGENT' });
    });

    it.each<[string, ActorRef, new () => Error]>([
      ['a supervisor outside the help desk', PRODUCT_SUPERVISOR, EscalationActionNotAllowedError],
      ['a specialist', SPECIALIST, EscalatedTicketNotFoundError],
      ['an agent of another product', OUTSIDER, EscalatedTicketNotFoundError],
      ['the customer', CUSTOMER, EscalatedTicketNotFoundError],
    ])('refuses %s', async (_, actor, error) => {
      expectErr(await escalate({ actor }), error as never);
      expect(escalations.snapshots()).toEqual([]);
      expect(tickets.opened).toEqual([]);
    });

    it.each<[EscalatedTicketPlace, string]>([
      ['DISCARDED', 'DISCARDED'],
      ['SOLVED', 'SOLVED'],
      ['CLOSED', 'CLOSED'],
    ])('refuses a ticket that is %s (ADR-0055 §8, golden rule 6)', async (place, reason) => {
      tickets.put({ id: TICKET, productId: PRODUCT, ownerTeamId: HELP_DESK, place });
      expect(expectErr(await escalate(), TicketNotEscalatableError).reason).toBe(reason);
      expect(escalations.outbox).toEqual([]);
    });

    it('refuses a frozen ticket, whatever its status (ADR-0191 §5)', async () => {
      tickets.put({ id: TICKET, productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'OPEN', frozen: true });
      expect(expectErr(await escalate(), TicketNotEscalatableError).reason).toBe('FROZEN');
      expect(escalations.outbox).toEqual([]);
    });

    it('takes no change once its ticket is frozen, after saying who may not even know of it', async () => {
      const id = await anEscalation();
      const before = escalations.snapshots();
      escalations.outbox.length = 0;
      tickets.put({ id: TICKET, productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'ON_HOLD', frozen: true });
      const command = { actor: SPECIALIST, escalationId: id };
      expectErr(await new TakeEscalation(deps).execute(command), EscalationFrozenError);
      expectErr(await new AddEscalationNote(deps).execute({ ...command, body: 'Any news?' }), EscalationFrozenError);
      expectErr(await new ReturnEscalation(deps).execute({ ...command, reason: 'Not ours' }), EscalationFrozenError);
      expectErr(await new TakeEscalation(deps).execute({ ...command, actor: OUTSIDER }), EscalationNotFoundError);
      expect(escalations.snapshots()).toEqual(before);
      expect(escalations.outbox).toEqual([]);
    });

    it('refuses a ticket in triage with a domain error, not a hidden one', async () => {
      tickets.put({ id: TICKET, productId: null, ownerTeamId: null, place: 'PENDING_TRIAGE' });
      expect(expectErr(await escalate(), TicketNotEscalatableError).reason).toBe('PENDING_TRIAGE');
    });

    it.each<[string, string, string]>([
      ['an unknown team', UNKNOWN_TEAM, 'NOT_FOUND'],
      ['a value that is not an id', 'tech', 'NOT_FOUND'],
      ['a team of another product', OTHER_TEAM, 'OTHER_PRODUCT'],
      ['the help desk', HELP_DESK, 'HELP_DESK_LEVEL'],
    ])('refuses %s as the target', async (_, teamId, reason) => {
      expect(expectErr(await escalate({ teamId }), InvalidEscalationTargetError).reason).toBe(reason);
    });

    it('answers "not found" for a ticket that does not exist', async () => {
      expectErr(await escalate({ ticketId: '00000000-0000-7000-8000-0000000000ff' }), EscalatedTicketNotFoundError);
    });
  });

  describe('TakeEscalation (any active member of the target team)', () => {
    it.each([['a member', SPECIALIST], ['the team supervisor', TECH_LEAD]])('lets %s take it', async (_, actor) => {
      const id = await anEscalation();
      expect(expectOk(await new TakeEscalation(deps).execute({ actor, escalationId: id }))).toEqual({ escalationId: id, state: 'IN_PROGRESS' });
    });

    it.each<[string, ActorRef, new () => Error]>([
      ['the help desk', HELPER, EscalationActionNotAllowedError],
      ['a product supervisor outside the team', PRODUCT_SUPERVISOR, EscalationActionNotAllowedError],
      ['another team', BILLER, EscalationNotFoundError],
      ['another product', OUTSIDER, EscalationNotFoundError],
      ['the customer', CUSTOMER, EscalationNotFoundError],
    ])('refuses %s', async (_, actor, error) => {
      const id = await anEscalation();
      expectErr(await new TakeEscalation(deps).execute({ actor, escalationId: id }), error as never);
    });

    it('answers "not found" for an id that is not one', async () => {
      expectErr(await new TakeEscalation(deps).execute({ actor: SPECIALIST, escalationId: 'nope' }), EscalationNotFoundError);
    });
  });

  // ADR-0071 §1, §2: any member of the team of the current leg or a SUPERVISOR and above of the product chooses, among the active members of that team.
  describe('AssignEscalation (ADR-0071)', () => {
    const assign = (actor: ActorRef, escalationId: string, agentId: string) => new AssignEscalation(deps, agents).execute({ actor, escalationId, agentId });
    const outboxTypes = () => escalations.outbox.map((event) => event.type);

    it.each<[string, ActorRef]>([
      ['a member', SPECIALIST],
      ['a supervisor of the team', TECH_LEAD],
      ['a product supervisor outside the team', PRODUCT_SUPERVISOR],
      ['a help desk member who supervises the product', HELP_DESK_SUPERVISOR],
    ])('lets %s assign a PENDING escalation to a member: it stays PENDING, held by them and untaken (ADR-0130 §1)', async (_, actor) => {
      const id = await anEscalation();
      expect(expectOk(await assign(actor, id, idOf(COLLEAGUE)))).toEqual({ escalationId: id, state: 'PENDING' });
      expect(escalations.snapshots().find((s) => s.id === id)?.legs.at(-1)).toMatchObject({ takenBy: idOf(COLLEAGUE), takenAt: null });
      expect(escalations.outbox.at(-1)).toMatchObject({ type: 'escalations.escalation-assigned', payload: { agentId: idOf(COLLEAGUE), previousAgentId: null } });
    });

    it.each<[string, ActorRef, new () => Error]>([
      ['the help desk', HELPER, EscalationActionNotAllowedError],
      ['another team', BILLER, EscalationNotFoundError],
      ['another product', OUTSIDER, EscalationNotFoundError],
      ['the customer', CUSTOMER, EscalationNotFoundError],
    ])('refuses %s, writing nothing', async (_, actor, error) => {
      const id = await anEscalation();
      const before = outboxTypes();
      expectErr(await assign(actor, id, idOf(COLLEAGUE)), error as never);
      expect(outboxTypes()).toEqual(before);
    });

    // ADR-0130 §1: not taking it any more, also when a member assigns it to themselves.
    it('keeps it PENDING and untaken when a member assigns it to themselves, with the assignment event', async () => {
      const id = await anEscalation();
      expect(expectOk(await assign(SPECIALIST, id, idOf(SPECIALIST))).state).toBe('PENDING');
      expect(escalations.snapshots().find((s) => s.id === id)?.legs.at(-1)).toMatchObject({ takenBy: idOf(SPECIALIST), takenAt: null });
      expect(escalations.outbox.at(-1)).toMatchObject({ type: 'escalations.escalation-assigned', payload: { agentId: idOf(SPECIALIST), previousAgentId: null } });
      expect(outboxTypes()).not.toContain('escalations.escalation-taken');
    });

    it('reassigns a PENDING assigned escalation, which stays PENDING, naming who had it; the same assignee changes nothing', async () => {
      const id = await anEscalation();
      expectOk(await assign(SPECIALIST, id, idOf(SPECIALIST)));
      expect(expectOk(await assign(TECH_LEAD, id, idOf(COLLEAGUE))).state).toBe('PENDING');
      expect(escalations.outbox.at(-1)).toMatchObject({ type: 'escalations.escalation-assigned', payload: { agentId: idOf(COLLEAGUE), previousAgentId: idOf(SPECIALIST) } });
      const before = outboxTypes();
      expectOk(await assign(TECH_LEAD, id, idOf(COLLEAGUE)));
      expect(outboxTypes()).toEqual(before);
    });

    it.each<[string, string]>([
      ['an agent of another team', idOf(BILLER)],
      ['an agent of the help desk', idOf(HELPER)],
      ['a product supervisor who is not a member (themselves)', idOf(PRODUCT_SUPERVISOR)],
      ['a value that is not an agent id', 'jane@example.test'],
    ])('refuses %s as the assignee (422), writing nothing', async (_, agentId) => {
      const id = await anEscalation();
      const before = outboxTypes();
      expectErr(await assign(PRODUCT_SUPERVISOR, id, agentId), AssigneeNotInTeamError);
      expect(outboxTypes()).toEqual(before);
    });

    it('refuses a member who no longer holds a role in the product (deactivated, before leaving the team; ADR-0071 §7)', async () => {
      const id = await anEscalation();
      agents.revoke(idOf(COLLEAGUE), PRODUCT);
      expectErr(await assign(SPECIALIST, id, idOf(COLLEAGUE)), AssigneeNotInTeamError);
    });

    it('refuses a member of the team whose role in the product is VIEWER (ADR-0121: never assignable)', async () => {
      const id = await anEscalation();
      agents.grant(idOf(COLLEAGUE), PRODUCT, 'VIEWER');
      expectErr(await assign(SPECIALIST, id, idOf(COLLEAGUE)), AssigneeNotInTeamError);
    });

    it('reassigns one somebody holds, naming who had it; a reassignment to who holds it changes nothing', async () => {
      const id = await takenBy(SPECIALIST);
      expect(expectOk(await assign(TECH_LEAD, id, idOf(COLLEAGUE))).state).toBe('IN_PROGRESS');
      expect(escalations.outbox.at(-1)).toMatchObject({ type: 'escalations.escalation-assigned', payload: { agentId: idOf(COLLEAGUE), previousAgentId: idOf(SPECIALIST) }, actor: { type: 'AGENT', id: idOf(TECH_LEAD) } });
      const before = outboxTypes();
      const version = escalations.snapshots().find((s) => s.id === id)?.version;
      expectOk(await assign(SPECIALIST, id, idOf(COLLEAGUE)));
      expect(outboxTypes()).toEqual(before);
      expect(escalations.snapshots().find((s) => s.id === id)?.version).toBe(version);
    });

    it('refuses a closed escalation (409)', async () => {
      const id = await takenBy();
      expectOk(await new ResolveEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, resolution: 'Fixed' }));
      expectErr(await assign(SPECIALIST, id, idOf(COLLEAGUE)), EscalationTransitionNotAllowedError);
    });

    it('answers "not found" for an id that is not one', async () => {
      expectErr(await assign(SPECIALIST, 'nope', idOf(COLLEAGUE)), EscalationNotFoundError);
    });
  });

  // ADR-0071 §9: back to the queue of the same team, untaken, on the same leg; the same people who assign.
  describe('ReleaseEscalation (ADR-0071 §9)', () => {
    const release = (actor: ActorRef, escalationId: string) => new ReleaseEscalation(deps).execute({ actor, escalationId });

    it.each<[string, ActorRef]>([
      ['the agent who holds it', SPECIALIST],
      ['another member', COLLEAGUE],
      ['a product supervisor outside the team', PRODUCT_SUPERVISOR],
    ])('lets %s release an IN_PROGRESS escalation: PENDING, untaken, naming who released it', async (_, actor) => {
      const id = await takenBy(SPECIALIST);
      expect(expectOk(await release(actor, id))).toEqual({ escalationId: id, state: 'PENDING' });
      expect(escalations.outbox.at(-1)).toMatchObject({ type: 'escalations.escalation-released', payload: { agentId: idOf(SPECIALIST), releasedBy: idOf(actor) } });
      expect(escalations.snapshots().find((s) => s.id === id)?.legs).toHaveLength(1);
      expect(tickets.closed).toEqual([]);
    });

    // ADR-0130 §4: letting go of an assignment nobody took.
    it.each<[string, ActorRef]>([
      ['the assignee', COLLEAGUE],
      ['another member', SPECIALIST],
      ['a product supervisor outside the team', PRODUCT_SUPERVISOR],
    ])('lets %s release a PENDING assigned escalation: still PENDING, with nobody, with the same event', async (_, actor) => {
      const id = await anEscalation();
      expectOk(await new AssignEscalation(deps, agents).execute({ actor: TECH_LEAD, escalationId: id, agentId: idOf(COLLEAGUE) }));
      expect(expectOk(await release(actor, id))).toEqual({ escalationId: id, state: 'PENDING' });
      expect(escalations.outbox.at(-1)).toMatchObject({ type: 'escalations.escalation-released', payload: { agentId: idOf(COLLEAGUE), releasedBy: idOf(actor) } });
      expect(escalations.snapshots().find((s) => s.id === id)?.legs.at(-1)).toMatchObject({ takenBy: null, takenAt: null });
    });

    it('keeps one that waits for information waiting', async () => {
      const id = await takenBy();
      expectOk(await new RequestEscalationInformation(deps).execute({ actor: SPECIALIST, escalationId: id, question: 'Which browser?' }));
      expect(expectOk(await release(COLLEAGUE, id)).state).toBe('AWAITING_INFORMATION');
    });

    it.each<[string, ActorRef, new () => Error]>([
      ['the help desk', HELPER, EscalationActionNotAllowedError],
      ['another team', BILLER, EscalationNotFoundError],
      ['the customer', CUSTOMER, EscalationNotFoundError],
    ])('refuses %s', async (_, actor, error) => {
      const id = await takenBy();
      expectErr(await release(actor, id), error as never);
    });

    it('refuses one nobody holds (409)', async () => {
      expectErr(await release(SPECIALIST, await anEscalation()), EscalationTransitionNotAllowedError);
    });
  });

  describe('information requests (ADR-0055 §4)', () => {
    it('the target team asks, the help desk answers; the ticket does not move', async () => {
      const id = await takenBy();
      const asked = expectOk(await new RequestEscalationInformation(deps).execute({ actor: COLLEAGUE, escalationId: id, question: 'Which browser?' }));
      expect(asked.state).toBe('AWAITING_INFORMATION');
      expectErr(await new ProvideEscalationInformation(deps).execute({ actor: SPECIALIST, escalationId: id, answer: 'Firefox' }), EscalationActionNotAllowedError);
      expect(expectOk(await new ProvideEscalationInformation(deps).execute({ actor: HELPER, escalationId: id, answer: 'Firefox' })).state).toBe('IN_PROGRESS');
      expect(tickets.closed).toEqual([]);
      expect(tickets.opened).toHaveLength(1);
    });

    it('refuses a question from the help desk', async () => {
      const id = await takenBy();
      expectErr(await new RequestEscalationInformation(deps).execute({ actor: HELPER, escalationId: id, question: '?' }), EscalationActionNotAllowedError);
    });
  });

  describe('ResolveEscalation (the taker or a SUPERVISOR of the target team)', () => {
    it.each([['the taker', SPECIALIST], ['a supervisor of the team', TECH_LEAD]])('lets %s resolve', async (_, actor) => {
      const id = await takenBy();
      expect(expectOk(await new ResolveEscalation(deps).execute({ actor, escalationId: id, resolution: 'Fixed' })).state).toBe('RESOLVED');
    });

    it.each<[string, ActorRef, new () => Error]>([
      ['a team member who did not take it', COLLEAGUE, EscalationActionNotAllowedError],
      ['the help desk', HELPER, EscalationActionNotAllowedError],
      ['a product supervisor outside the team', PRODUCT_SUPERVISOR, EscalationActionNotAllowedError],
    ])('refuses %s', async (_, actor, error) => {
      const id = await takenBy();
      expectErr(await new ResolveEscalation(deps).execute({ actor, escalationId: id, resolution: 'Fixed' }), error as never);
    });

    it('closes the window when it was the last open escalation of the ticket: something to tell the customer', async () => {
      const id = await takenBy();
      expectOk(await new ResolveEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, resolution: 'Fixed' }));
      expect(tickets.closed).toEqual([{ ticketId: TICKET, closesWindow: true, anyResolved: true }]);
    });

    it('keeps the window open while another escalation of the ticket is open', async () => {
      const id = await takenBy();
      await anEscalation();
      expectOk(await new ResolveEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, resolution: 'Fixed' }));
      expect(tickets.closed).toEqual([{ ticketId: TICKET, closesWindow: false, anyResolved: true }]);
    });
  });

  describe('ReturnEscalation (ADR-0055 §2)', () => {
    it('returns to the help desk; the last one closes the window with nothing resolved (the ticket goes back to REOPEN)', async () => {
      const id = await anEscalation();
      expect(expectOk(await new ReturnEscalation(deps).execute({ actor: COLLEAGUE, escalationId: id, reason: 'Not ours' })).state).toBe('RETURNED');
      expect(tickets.closed).toEqual([{ ticketId: TICKET, closesWindow: true, anyResolved: false }]);
    });

    it('closes the window as resolved when another escalation of the same window was resolved', async () => {
      const resolved = await takenBy();
      const returned = await anEscalation();
      expectOk(await new ResolveEscalation(deps).execute({ actor: SPECIALIST, escalationId: resolved, resolution: 'Fixed' }));
      expectOk(await new ReturnEscalation(deps).execute({ actor: SPECIALIST, escalationId: returned, reason: 'Duplicate' }));
      expect(tickets.closed.at(-1)).toEqual({ ticketId: TICKET, closesWindow: true, anyResolved: true });
    });

    it('does not count a resolution of an earlier window', async () => {
      const earlier = await takenBy();
      expectOk(await new ResolveEscalation(deps).execute({ actor: SPECIALIST, escalationId: earlier, resolution: 'Fixed' }));
      const later = await anEscalation();
      expect(tickets.opened.at(-1)).toMatchObject({ windowKey: later, opensWindow: true });
      expectOk(await new ReturnEscalation(deps).execute({ actor: SPECIALIST, escalationId: later, reason: 'Not ours' }));
      expect(tickets.closed.at(-1)).toEqual({ ticketId: TICKET, closesWindow: true, anyResolved: false });
    });

    it('refuses the help desk', async () => {
      const id = await anEscalation();
      expectErr(await new ReturnEscalation(deps).execute({ actor: HELPER, escalationId: id, reason: 'Never mind' }), EscalationActionNotAllowedError);
    });
  });

  describe('RedirectEscalation (ADR-0004, ADR-0055 §3)', () => {
    it('moves it to another team of the product; the new team sees it and the old one no longer does', async () => {
      const id = await takenBy();
      expect(expectOk(await new RedirectEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, teamId: DEV, reason: 'Code' })).state).toBe('PENDING');
      expectOk(await new TakeEscalation(deps).execute({ actor: DEVELOPER, escalationId: id }));
      expectErr(await new GetEscalation(deps).execute({ actor: SPECIALIST, escalationId: id }), EscalationNotFoundError);
      expect(tickets.closed).toEqual([]);
    });

    it('refuses a third redirect, an unknown team and the help desk', async () => {
      const id = await anEscalation();
      expectOk(await new RedirectEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, teamId: BILLING, reason: 'Billing' }));
      expect(expectErr(await new RedirectEscalation(deps).execute({ actor: BILLER, escalationId: id, teamId: UNKNOWN_TEAM, reason: 'x' }), InvalidEscalationTargetError).reason).toBe('NOT_FOUND');
      expect(expectErr(await new RedirectEscalation(deps).execute({ actor: BILLER, escalationId: id, teamId: HELP_DESK, reason: 'x' }), InvalidEscalationTargetError).reason).toBe('HELP_DESK_LEVEL');
      expectOk(await new RedirectEscalation(deps).execute({ actor: BILLER, escalationId: id, teamId: DEV, reason: 'Code' }));
      expectErr(await new RedirectEscalation(deps).execute({ actor: DEVELOPER, escalationId: id, teamId: ONBOARDING, reason: 'x' }), RedirectLimitReachedError);
    });
  });

  describe('AddEscalationNote (ADR-0056 §1, amending ADR-0055 §6)', () => {
    it.each<[string, ActorRef]>([
      ['a member of the target team', SPECIALIST],
      ['another member of the target team', COLLEAGUE],
      ['a member of the help desk that owns the ticket', HELPER],
    ])('lets %s add a note to an open escalation', async (_, actor) => {
      const id = await anEscalation();
      expect(expectOk(await new AddEscalationNote(deps).execute({ actor, escalationId: id, body: 'Looking' }))).toEqual({ escalationId: id, noteId: expect.any(String) });
      expect(escalations.snapshots()[0]?.notes).toEqual([expect.objectContaining({ authorId: (actor as { agentId: string }).agentId, body: 'Looking' })]);
    });

    it.each<[string, ActorRef, new () => Error]>([
      ['a supervisor of the product in neither team', PRODUCT_SUPERVISOR, EscalationActionNotAllowedError],
      ['a member of another specialist team', BILLER, EscalationNotFoundError],
      ['an agent of another product', OUTSIDER, EscalationNotFoundError],
      ['the customer', CUSTOMER, EscalationNotFoundError],
    ])('refuses %s', async (_, actor, error) => {
      const id = await anEscalation();
      expectErr(await new AddEscalationNote(deps).execute({ actor, escalationId: id, body: 'Me too' }), error as never);
      expect(escalations.snapshots()[0]?.notes).toEqual([]);
    });

    it('refuses the team an escalation was redirected away from', async () => {
      const id = await anEscalation();
      expectOk(await new RedirectEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, teamId: BILLING, reason: 'Billing' }));
      expectErr(await new AddEscalationNote(deps).execute({ actor: SPECIALIST, escalationId: id, body: 'Still here' }), EscalationNotFoundError);
      expectOk(await new AddEscalationNote(deps).execute({ actor: BILLER, escalationId: id, body: 'Ours now' }));
    });

    it.each<[string, ActorRef]>([
      ['the target team', SPECIALIST],
      ['the help desk', HELPER],
    ])('refuses a note from %s on a closed escalation', async (_, actor) => {
      const id = await anEscalation();
      expectOk(await new ReturnEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, reason: 'Not ours' }));
      expectErr(await new AddEscalationNote(deps).execute({ actor, escalationId: id, body: 'Late' }), EscalationTransitionNotAllowedError);
    });
  });

  // ADR-0056 §5: «Mis derivaciones», the open escalations of the tickets an agent works as help desk.
  describe('ListMyHelpDeskEscalations', () => {
    const assigned: Record<string, string[]> = {};
    const helpDeskTickets: HelpDeskTickets = { openAssignedTo: (actor) => Promise.resolve(assigned[actor.agentId] ?? []) };
    const list = (query: Omit<Parameters<ListMyHelpDeskEscalations['execute']>[0], 'actor'> & { readonly actor?: ActorRef }) =>
      new ListMyHelpDeskEscalations(deps, helpDeskTickets).execute({ actor: HELPER, ...query });

    it('lists the open escalations of every ticket of the help desk by default, and of the tickets assigned to the agent, waiting ones first, then the oldest', async () => {
      assigned[(HELPER as { agentId: string }).agentId] = [TICKET];
      const first = await anEscalation();
      const second = await anEscalation();
      expectOk(await new TakeEscalation(deps).execute({ actor: SPECIALIST, escalationId: second }));
      expectOk(await new RequestEscalationInformation(deps).execute({ actor: SPECIALIST, escalationId: second, question: 'Which card?' }));
      const other = await anEscalation(TICKET_2);
      const returned = await anEscalation();
      expectOk(await new ReturnEscalation(deps).execute({ actor: SPECIALIST, escalationId: returned, reason: 'Not ours' }));

      expect(expectOk(await list({})).items.map((row) => row.id)).toEqual([second, first, other]); // ADR-0062 §1: «Todas» by default
      expect(expectOk(await list({ scope: 'all' })).items.map((row) => row.id)).toEqual([second, first, other]);
      expect(expectOk(await list({ scope: 'assigned' })).items.map((row) => row.id)).toEqual([second, first]);
      expect(expectOk(await list({})).items.map((row) => row.closedAt)).toEqual([null, null, null]);
    });

    // ADR-0062 §1-2: «Derivé yo», the escalations the agent opened whoever the ticket is assigned to, open by default or closed.
    describe('the escalations the agent opened', () => {
      const PARTNER = agent('00000000-0000-7000-8000-00000000a009', [HELP_DESK]);
      let clock: FakeClock;
      beforeEach(() => {
        clock = new FakeClock();
        deps = { ...deps, contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()) };
      });
      const resolved = async (id: string): Promise<void> => {
        expectOk(await new TakeEscalation(deps).execute({ actor: SPECIALIST, escalationId: id }));
        expectOk(await new ResolveEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, resolution: 'Refunded' }));
      };
      const returned = async (id: string): Promise<void> => {
        expectOk(await new ReturnEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, reason: 'Not ours' }));
      };
      /** In the order of opening: mine open, the partner's open, mine resolved, mine returned (closed later), the partner's resolved, mine waiting. */
      const seed = async () => {
        const open = await anEscalation();
        await escalate({ actor: PARTNER, ticketId: TICKET_2 });
        const resolvedFirst = await anEscalation(TICKET_2);
        const returnedLater = await anEscalation();
        const partners = expectOk(await escalate({ actor: PARTNER })).escalationId;
        const waiting = await anEscalation(TICKET_2);
        expectOk(await new TakeEscalation(deps).execute({ actor: SPECIALIST, escalationId: waiting }));
        expectOk(await new RequestEscalationInformation(deps).execute({ actor: SPECIALIST, escalationId: waiting, question: 'Which card?' }));
        clock.advance({ minutes: 5 });
        await resolved(resolvedFirst);
        clock.advance({ minutes: 5 });
        await resolved(partners);
        clock.advance({ minutes: 5 });
        await returned(returnedLater);
        return { open, resolvedFirst, returnedLater, waiting };
      };

      it('lists the open ones the agent opened, waiting ones first, even when nobody assigned the ticket to them', async () => {
        const { open, waiting } = await seed();
        expect(expectOk(await list({ scope: 'opened' })).items.map((row) => row.id)).toEqual([waiting, open]);
        expect(expectOk(await list({ scope: 'opened', state: 'open' })).items.map((row) => row.id)).toEqual([waiting, open]);
      });

      it('lists the closed ones the agent opened, resolved or returned, the most recently closed first, with when they closed', async () => {
        const { resolvedFirst, returnedLater } = await seed();
        const page = expectOk(await list({ scope: 'opened', state: 'closed' }));
        expect(page.items.map((row) => [row.id, row.state, row.closedAt])).toEqual([
          [returnedLater, 'RETURNED', new Date('2026-01-01T00:15:00.000Z')],
          [resolvedFirst, 'RESOLVED', new Date('2026-01-01T00:05:00.000Z')],
        ]);
        const first = expectOk(await list({ scope: 'opened', state: 'closed', limit: 1 }));
        expect(first.items.map((row) => row.id)).toEqual([returnedLater]);
        const next = expectOk(await list({ scope: 'opened', state: 'closed', limit: 1, cursor: first.nextCursor ?? '' }));
        expect([next.items.map((row) => row.id), next.nextCursor]).toEqual([[resolvedFirst], null]);
      });

      it('lists only the escalations of the agent\'s CURRENT help desk teams: whoever left the help desk sees none of what they opened', async () => {
        await seed();
        const former = agent((HELPER as { agentId: string }).agentId, [TECH]);
        expect(expectOk(await list({ actor: former, scope: 'opened' }))).toEqual({ items: [], nextCursor: null });
        expect(expectOk(await list({ actor: former, scope: 'opened', state: 'closed' }))).toEqual({ items: [], nextCursor: null });
      });

      it('refuses a cursor of another view or state', async () => {
        await seed();
        const cursorOf = async (query: Parameters<typeof list>[0]) => expectOk(await list({ ...query, limit: 1 })).nextCursor ?? '';
        const [all, assignedToMe, openedOpen, openedClosed] = [await cursorOf({}), await cursorOf({ scope: 'all' }), await cursorOf({ scope: 'opened' }), await cursorOf({ scope: 'opened', state: 'closed' })];
        assigned[(HELPER as { agentId: string }).agentId] = [TICKET, TICKET_2];
        const mineCursor = await cursorOf({ scope: 'assigned' });
        expect([all, assignedToMe, openedOpen, openedClosed, mineCursor].every((cursor) => cursor !== '')).toBe(true);
        for (const [query, cursor] of [
          [{ scope: 'assigned' }, all],
          [{ scope: 'opened' }, all],
          [{ scope: 'all' }, mineCursor],
          [{ scope: 'all' }, openedOpen],
          [{ scope: 'opened', state: 'closed' }, openedOpen],
          [{ scope: 'opened' }, openedClosed],
          [{ scope: 'assigned' }, openedClosed],
        ] as const) expect(expectErr(await list({ ...query, cursor }), InvalidListQueryError).field).toBe('cursor');
        // ADR-0129 §6: a state goes with any view now (the lists of every state are in `escalation-queries.spec.ts`).
        expectOk(await list({ scope: 'all', state: 'closed' }));
        expectOk(await list({ state: 'open' }));
      });
    });

    it('pages with an opaque cursor that crosses from the waiting group to the others', async () => {
      const first = await anEscalation();
      const second = await anEscalation(TICKET_2);
      expectOk(await new TakeEscalation(deps).execute({ actor: SPECIALIST, escalationId: second }));
      expectOk(await new RequestEscalationInformation(deps).execute({ actor: SPECIALIST, escalationId: second, question: 'Which card?' }));
      const page = expectOk(await list({ scope: 'all', limit: 1 }));
      expect(page.items.map((row) => row.id)).toEqual([second]);
      const next = expectOk(await list({ scope: 'all', limit: 1, cursor: page.nextCursor ?? '' }));
      expect([next.items.map((row) => row.id), next.nextCursor]).toEqual([[first], null]);
      expect(expectErr(await list({ scope: 'all', cursor: 'not-a-cursor' }), InvalidListQueryError).field).toBe('cursor');
      expect(expectErr(await list({ scope: 'all', limit: 0 }), InvalidListQueryError).field).toBe('limit');
    });

    it('answers nothing to an agent who is in no help desk team (a specialist, a supervisor of the product only), and refuses a customer', async () => {
      await anEscalation();
      expect(expectOk(await list({ actor: SPECIALIST, scope: 'all' }))).toEqual({ items: [], nextCursor: null });
      expect(expectOk(await list({ actor: PRODUCT_SUPERVISOR, scope: 'all' }))).toEqual({ items: [], nextCursor: null });
      expect(expectOk(await list({ actor: OUTSIDER, scope: 'all' }))).toEqual({ items: [], nextCursor: null });
      expectErr(await list({ actor: CUSTOMER }), EscalationQueueNotAllowedError);
    });
  });

  it('writes nothing when a command is refused', async () => {
    const id = await anEscalation();
    const before = escalations.outbox.length;
    expectErr(await new ResolveEscalation(deps).execute({ actor: TECH_LEAD, escalationId: id, resolution: 'Fixed' }), EscalationTransitionNotAllowedError); // PENDING: nobody took it
    expect(escalations.outbox).toHaveLength(before);
    expect(tickets.closed).toEqual([]);
  });

  describe('reads', () => {
    it('GetEscalation shows the texts to the help desk, the target team and the product supervisors; nobody else learns it exists', async () => {
      const id = await takenBy();
      for (const actor of [HELPER, SPECIALIST, PRODUCT_SUPERVISOR]) {
        const view = expectOk(await new GetEscalation(deps).execute({ actor, escalationId: id }));
        expect(view).toMatchObject({ id, state: 'IN_PROGRESS', teamId: TECH, level: 2, takerId: SPECIALIST.type === 'AGENT' ? SPECIALIST.agentId : null, reason: 'Login fails', summary: 'Since the update', ticketIds: [TICKET], tickets: [DIGEST] });
      }
      for (const actor of [BILLER, OUTSIDER, CUSTOMER]) expectErr(await new GetEscalation(deps).execute({ actor, escalationId: id }), EscalationNotFoundError);
    });

    it('ListTicketEscalations lists what the actor may read of the ticket; a stranger is told the ticket does not exist', async () => {
      const tech = await anEscalation();
      expectOk(await escalate({ teamId: BILLING }));
      expect(expectOk(await new ListTicketEscalations(deps).execute({ actor: HELPER, ticketId: TICKET })).map((row) => row.teamId)).toEqual([TECH, BILLING]);
      expect(expectOk(await new ListTicketEscalations(deps).execute({ actor: SPECIALIST, ticketId: TICKET })).map((row) => row.id)).toEqual([tech]);
      expect(expectOk(await new ListTicketEscalations(deps).execute({ actor: HELPER, ticketId: TICKET })).map((row) => row.tickets)).toEqual([[DIGEST], [DIGEST]]);
      expectErr(await new ListTicketEscalations(deps).execute({ actor: OUTSIDER, ticketId: TICKET }), EscalatedTicketNotFoundError);
      expectErr(await new ListTicketEscalations(deps).execute({ actor: DEVELOPER, ticketId: TICKET }), EscalatedTicketNotFoundError);
    });

    // Review round 4: the digest of a ticket (its subject and excerpt are personal data) reaches only who may read that ticket (ticketing's readerOf:
    // who sees it, or a team any of its escalations passed through); an escalation they read lists it without the ticket otherwise.
    it('names a ticket only to whoever may read it, in every read that carries the tickets', async () => {
      const id = await anEscalation();
      const OTHER_DESK = '00000000-0000-7000-8000-0000000000c7';
      tickets.put({ id: TICKET, productId: PRODUCT, ownerTeamId: OTHER_DESK, place: 'OPEN' }); // HELPER still reads the escalation, no longer the ticket
      const mine = new ListMyHelpDeskEscalations(deps, { openAssignedTo: () => Promise.resolve([]) });

      expect(expectOk(await new GetEscalation(deps).execute({ actor: HELPER, escalationId: id })).tickets).toEqual([]);
      expect(expectOk(await new ListTicketEscalations(deps).execute({ actor: HELPER, ticketId: TICKET })).map((row) => row.tickets)).toEqual([[]]);
      expect(expectOk(await mine.execute({ actor: HELPER, scope: 'all' })).items.map((row) => row.tickets)).toEqual([[]]);
      // A member of a team the escalation reached reads the ticket through it (ADR-0055 §6), and a supervisor of the product sees it.
      expect(expectOk(await new GetEscalation(deps).execute({ actor: SPECIALIST, escalationId: id })).tickets).toEqual([DIGEST]);
      expect(expectOk(await new ListTeamEscalations(deps).execute({ actor: COLLEAGUE, teamId: TECH })).items.map((row) => row.tickets)).toEqual([[DIGEST]]);
      expect(expectOk(await new GetEscalation(deps).execute({ actor: PRODUCT_SUPERVISOR, escalationId: id })).tickets).toEqual([DIGEST]);
    });

    // ADR-0191 §5: an agent reads that the data are frozen where the content was, and the privacy officer reads it whole where they already read the ticket.
    describe('of a ticket whose data are frozen', () => {
      const FROZEN = { ...DIGEST, frozenAt: FROZEN_AT } as const;
      const WITHHELD = { ...FROZEN, subject: null, excerpt: '', contentWithheld: true } as const;
      const mine = () => new ListMyHelpDeskEscalations(deps, { openAssignedTo: () => Promise.resolve([]) });

      it('shows the ticket without its content in every list, and whole to the privacy officer', async () => {
        await anEscalation();
        ticketDigests.put(FROZEN);
        const listsOf = async (wear: (actor: ActorRef) => ActorRef) => [
          expectOk(await new ListTicketEscalations(deps).execute({ actor: wear(HELPER), ticketId: TICKET })).map((row) => row.tickets),
          expectOk(await new ListTeamEscalations(deps).execute({ actor: wear(COLLEAGUE), teamId: TECH })).items.map((row) => row.tickets),
          expectOk(await mine().execute({ actor: wear(HELPER), scope: 'all' })).items.map((row) => row.tickets),
        ];
        expect(await listsOf((actor) => actor)).toEqual([[[WITHHELD]], [[WITHHELD]], [[WITHHELD]]]);
        expect(await listsOf(officer)).toEqual([[[FROZEN]], [[FROZEN]], [[FROZEN]]]);
      });

      it('withholds every text of the escalation that was opened for it, and keeps its teams, its times and who did each thing', async () => {
        const id = await takenBy();
        expectOk(await new RequestEscalationInformation(deps).execute({ actor: SPECIALIST, escalationId: id, question: 'Which browser does Jane use?' }));
        expectOk(await new ProvideEscalationInformation(deps).execute({ actor: HELPER, escalationId: id, answer: 'Jane uses Firefox' }));
        expectOk(await new AddEscalationNote(deps).execute({ actor: SPECIALIST, escalationId: id, body: 'Called Jane' }));
        expectOk(await new ReturnEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, reason: 'Jane has to answer' }));
        const before = expectOk(await new GetEscalation(deps).execute({ actor: HELPER, escalationId: id }));
        ticketDigests.put(FROZEN);

        for (const actor of [HELPER, SPECIALIST, PRODUCT_SUPERVISOR]) {
          const view = expectOk(await new GetEscalation(deps).execute({ actor, escalationId: id }));
          expect(view).toEqual({
            ...before,
            reason: '',
            summary: '',
            legs: before.legs.map((leg) => ({ ...leg, reason: null })),
            informationRequests: before.informationRequests.map((request) => ({ ...request, question: '', answer: '' })),
            notes: before.notes.map((note) => ({ ...note, body: '' })),
            closure: { ...before.closure, text: '' },
            tickets: [WITHHELD],
            frozenAt: FROZEN_AT,
            contentWithheld: true,
          });
        }
        expect(expectOk(await new GetEscalation(deps).execute({ actor: officer(HELPER), escalationId: id }))).toEqual({ ...before, tickets: [FROZEN], frozenAt: FROZEN_AT });
      });

      it('tells a question that nobody answered from one whose answer is withheld', async () => {
        const id = await takenBy();
        expectOk(await new RequestEscalationInformation(deps).execute({ actor: SPECIALIST, escalationId: id, question: 'Which browser?' }));
        ticketDigests.put(FROZEN);
        expect(expectOk(await new GetEscalation(deps).execute({ actor: HELPER, escalationId: id })).informationRequests).toMatchObject([{ question: '', answer: null }]);
      });

      it('withholds the texts from whoever reads the escalation and not its ticket', async () => {
        const id = await anEscalation();
        ticketDigests.put(FROZEN);
        tickets.put({ id: TICKET, productId: PRODUCT, ownerTeamId: '00000000-0000-7000-8000-0000000000c7', place: 'OPEN' }); // HELPER still reads the escalation, no longer the ticket
        expect(expectOk(await new GetEscalation(deps).execute({ actor: HELPER, escalationId: id }))).toMatchObject({ reason: '', summary: '', tickets: [], contentWithheld: true });
      });
    });

    it('ListTeamEscalations pages the queue of a team for its members and the product supervisors, newest first, by state', async () => {
      const first = await anEscalation();
      const second = await anEscalation(TICKET_2);
      expectOk(await new TakeEscalation(deps).execute({ actor: SPECIALIST, escalationId: first }));
      const page = expectOk(await new ListTeamEscalations(deps).execute({ actor: COLLEAGUE, teamId: TECH, limit: 1 }));
      expect(page.items.map((row) => row.id)).toEqual([second]);
      const next = expectOk(await new ListTeamEscalations(deps).execute({ actor: COLLEAGUE, teamId: TECH, limit: 1, cursor: page.nextCursor ?? '' }));
      expect(next).toEqual({ items: [expect.objectContaining({ id: first, state: 'IN_PROGRESS', ticketIds: [TICKET], tickets: [DIGEST] })], nextCursor: null });
      expect(page.items[0]?.tickets).toEqual([DIGEST_2]);
      expect(ticketDigests.asked.at(-1)).toEqual([TICKET]); // one read of the tickets for the whole page
      expect(expectOk(await new ListTeamEscalations(deps).execute({ actor: PRODUCT_SUPERVISOR, teamId: TECH, state: 'PENDING' })).items.map((row) => row.id)).toEqual([second]);
      expectErr(await new ListTeamEscalations(deps).execute({ actor: HELPER, teamId: TECH }), EscalationQueueNotAllowedError);
      expectErr(await new ListTeamEscalations(deps).execute({ actor: OUTSIDER, teamId: TECH }), EscalationQueueNotAllowedError);
      expectErr(await new ListTeamEscalations(deps).execute({ actor: COLLEAGUE, teamId: TECH, cursor: 'garbage!' }), InvalidListQueryError);
    });
  });
});
