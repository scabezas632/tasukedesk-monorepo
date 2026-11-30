import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeOpenEscalationsReader, FakeWorkflowDirectory, slaKeeper, FakeSlaTermsDirectory, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { InvalidTicketDataError, InvalidTransitionError, TicketHasOpenDependenciesError, TicketNotFoundError, TicketNotModifiableError, TransitionNotAllowedError, TransitionValidationFailedError } from '../../domain/ticketing.errors.js';
import { TicketDependency } from '../../domain/ticket-dependency.js';
import { InMemoryTicketDependencyRepository } from '../../../../test/in-memory/in-memory-ticket-dependency.repository.js';
import type { TransitionConditions } from '../ports/workflow.directory.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { TransitionTicket } from '../transition-ticket.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { startClocksOf } from '../../../../test/support/sla-clocks.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000b2';
const NEW_STATUS = '00000000-0000-7000-8000-0000000000c1';
const IN_PROGRESS = '00000000-0000-7000-8000-0000000000c2';
const SOLVED = '00000000-0000-7000-8000-0000000000c3';
const ARCHIVED = '00000000-0000-7000-8000-0000000000c4';
const CLOSED = '00000000-0000-7000-8000-0000000000c5';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const JOHN = '00000000-0000-7000-8000-0000000000ca';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const LINUS = '00000000-0000-7000-8000-0000000000e3';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const SECRET_EMAIL = 'jane.canary@acme.example.com';
const SECRET_NAME = 'Jane Canary';

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[], options: { productId?: string; tenantAdmin?: boolean } = {}): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: options.tenantAdmin ?? false,
  memberships: role === null ? [] : [{ productId: options.productId ?? PRODUCT, role }],
  teamIds,
});
const ada = agent(ADA, 'AGENT', [TEAM]);
const customer = (contactId = JANE, productId = PRODUCT): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId, companyScope: false });
const anyone: TransitionConditions = { minimumRole: null, assigneeOnly: false, teamIds: [] };

describe('TransitionTicket (docs/04 "Cambiar estado", ADR-0017, ADR-0020, ADR-0027: the workflow of the ticket decides)', () => {
  let tickets: InMemoryTicketRepository;
  let workflows: FakeWorkflowDirectory;
  let escalations: FakeOpenEscalationsReader;
  let dependencies: InMemoryTicketDependencyRepository;
  let transition: TransitionTicket;
  let ticketId: string;
  let sequence = 1041;
  const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);

  /** A ticket in NEW (workflow version 3, owned by TEAM), stored as the store hands it back. */
  const store = async (override: Partial<TicketSnapshot> = {}): Promise<string> => {
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', (sequence += 1))), // one number per ticket: the store refuses a repeated one
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: NEW_STATUS,
          workflowVersion: 3,
          source: 'API',
          contactId: JANE,
          contact: { displayName: SECRET_NAME, email: SECRET_EMAIL, companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My invoice is wrong',
        },
        contexts.create({ actor: customer() }),
      ),
    );
    const { id } = opened;
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), ...override, id, version: 0 })));
    tickets.outbox.length = 0;
    return id;
  };
  const move = (actor: ActorRef, toStatusId = IN_PROGRESS, extra: { ticketId?: string; correlationId?: string; confirmOpenDependencies?: boolean } = {}) =>
    transition.execute({
      actor,
      ticketId: extra.ticketId ?? ticketId,
      toStatusId,
      ...(extra.correlationId === undefined ? {} : { correlationId: extra.correlationId }),
      ...(extra.confirmOpenDependencies === undefined ? {} : { confirmOpenDependencies: extra.confirmOpenDependencies }),
    });
  const unchanged = async (): Promise<void> => {
    expect((await tickets.findById(ticketId)).unwrap().toSnapshot()).toMatchObject({ version: 1, state: { statusId: NEW_STATUS, statusCategory: 'NEW' } });
    expect(tickets.outbox).toEqual([]);
  };

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    workflows = new FakeWorkflowDirectory();
    escalations = new FakeOpenEscalationsReader();
    dependencies = new InMemoryTicketDependencyRepository();
    transition = new TransitionTicket(tickets, workflows, escalations, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts, slaKeeper(), dependencies);
    workflows.add({ productId: PRODUCT, version: 3, from: NEW_STATUS, to: IN_PROGRESS, toCategory: StatusCategory.OPEN, conditions: anyone });
    workflows.add({ productId: PRODUCT, version: 3, from: IN_PROGRESS, to: SOLVED, toCategory: StatusCategory.SOLVED, conditions: anyone, validators: ['NO_OPEN_ESCALATIONS'] });
    workflows.add({ productId: PRODUCT, version: 3, from: NEW_STATUS, to: ARCHIVED, toCategory: StatusCategory.OPEN, conditions: anyone, toArchived: true });
    ticketId = await store();
  });

  describe('the move', () => {
    it('puts the ticket in the status the workflow leads to and answers it with its category, saving once', async () => {
      expect(expectOk(await move(ada, IN_PROGRESS, { correlationId: 'corr-1' }))).toEqual({ statusId: IN_PROGRESS, statusCategory: 'OPEN' });
      expect((await tickets.findById(ticketId)).unwrap().toSnapshot()).toMatchObject({ version: 2, state: { type: 'PRODUCT', statusId: IN_PROGRESS, statusCategory: 'OPEN', workflowVersion: 3 } });
      expect(tickets.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
        ['ticketing.ticket-status-changed', { type: 'AGENT', id: ADA }, 'corr-1', { ticketId, productId: PRODUCT, fromStatusId: NEW_STATUS, toStatusId: IN_PROGRESS, from: 'NEW', to: 'OPEN', workflowVersion: 3 }],
      ]);
    });

    it('takes any spelling of the status id, and finds the ticket by any spelling of its id', async () => {
      expectOk(await move(ada, IN_PROGRESS.toUpperCase(), { ticketId: ticketId.toUpperCase() }));
      expect((await tickets.findById(ticketId)).unwrap().toSnapshot().state).toMatchObject({ statusId: IN_PROGRESS });
    });

    it('lets a SUPERVISOR who is in no team move it: they see every team of the product', async () => {
      expectOk(await move(agent(GRACE, 'SUPERVISOR', [])));
    });

    it('moves it along the workflow version the ticket runs on, not the current one', async () => {
      workflows.add({ productId: PRODUCT, version: 4, from: NEW_STATUS, to: SOLVED, toCategory: StatusCategory.SOLVED, conditions: anyone }); // a later version has a new edge
      expectErr(await move(ada, SOLVED), InvalidTransitionError); // the ticket runs on version 3, which has no edge to SOLVED from NEW
      await unchanged();
    });

    it('never puts a name, an address or the number in an event', async () => {
      expectOk(await move(ada));
      const text = JSON.stringify(tickets.outbox);
      const { number } = (await tickets.findById(ticketId)).unwrap();
      expect(number).toMatch(/^IBU-\d+$/); // the number the ticket really has
      for (const secret of [SECRET_EMAIL, SECRET_NAME, number, 'canary', 'Jane']) expect(text).not.toContain(secret);
    });
  });

  // ADR-0085 §5: a rule's automation moves the tickets of its product only, through the same use case and conditions as anyone (ADR-0084 §3).
  describe('an AUTOMATION actor (ADR-0085 §5)', () => {
    const RULE = '00000000-0000-7000-8000-0000000000f1';
    const automation = (productId = PRODUCT): ActorRef => ({ type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId, ruleId: RULE });

    it('moves a ticket of its rule\'s product, and the event names the rule', async () => {
      expect(expectOk(await move(automation()))).toEqual({ statusId: IN_PROGRESS, statusCategory: 'OPEN' });
      expect(tickets.outbox.map((e) => [e.type, e.actor])).toEqual([['ticketing.ticket-status-changed', { type: 'AUTOMATION', id: RULE }]]);
    });

    it('is told a ticket of another product does not exist, and changes nothing', async () => {
      expectErr(await move(automation(OTHER_PRODUCT)), TicketNotFoundError);
      await unchanged();
    });

    it('is told a ticket in triage does not exist', async () => {
      const triage = await store({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      expectErr(await move(automation(), IN_PROGRESS, { ticketId: triage }), TicketNotFoundError);
    });

    it('does not take a transition that asks for a role, the assignee or a team', async () => {
      workflows.add({ productId: PRODUCT, version: 3, from: NEW_STATUS, to: CLOSED, toCategory: StatusCategory.CLOSED, conditions: { ...anyone, minimumRole: 'AGENT' } });
      expectErr(await move(automation(), CLOSED), TransitionNotAllowedError);
      await unchanged();
    });
  });

  // ADR-0126 §2: the actor of an integration (Linear) moves the tickets of its product only, under the same conditions and validators as anyone (golden rule 6).
  describe('an INTEGRATION actor (ADR-0126 §2)', () => {
    const CONNECTION = '00000000-0000-7000-8000-00000000c0c1';
    const integration = (productId = PRODUCT): ActorRef => ({ type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'LINEAR', productId, connectionId: CONNECTION });

    it('moves a ticket of its product, and the event names the connection', async () => {
      expect(expectOk(await move(integration()))).toEqual({ statusId: IN_PROGRESS, statusCategory: 'OPEN' });
      expect(tickets.outbox.map((e) => [e.type, e.actor])).toEqual([['ticketing.ticket-status-changed', { type: 'INTEGRATION', id: CONNECTION }]]);
    });

    it('is told a ticket of another product, or in triage, does not exist, and changes nothing', async () => {
      expectErr(await move(integration(OTHER_PRODUCT)), TicketNotFoundError);
      await unchanged();
      const triage = await store({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      expectErr(await move(integration(), IN_PROGRESS, { ticketId: triage }), TicketNotFoundError);
    });

    // The integration goes through the same loader as an agent, so every refusal that is about the ticket (not about who asks) is the same for both.
    it.each<[string, Partial<TicketSnapshot>, typeof TicketNotFoundError | typeof TicketNotModifiableError]>([
      ['DISCARDED', { state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-05-30T00:00:00.000Z'), previous: { statusId: NEW_STATUS, statusCategory: 'NEW', workflowVersion: 3 } } }, TicketNotModifiableError],
      ['moved to another product', { state: { type: 'DISCARDED', reason: 'MOVED', discardedAt: new Date('2026-05-30T00:00:00.000Z'), previous: { statusId: NEW_STATUS, statusCategory: 'NEW', workflowVersion: 3 }, movedToTicketId: '00000000-0000-7000-8000-0000000000f9' } }, TicketNotModifiableError],
      ['CLOSED', { state: { type: 'PRODUCT', statusId: CLOSED, statusCategory: 'CLOSED', workflowVersion: 3 } }, TicketNotModifiableError],
      ['in triage', { state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null }, TicketNotFoundError],
      ['discarded from triage', { state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-05-30T00:00:00.000Z'), previous: null }, productId: null, ownerTeamId: null }, TicketNotFoundError],
    ])('is refused a ticket that is %s exactly as an agent of its help desk is', async (_, override, expected) => {
      const id = await store(override);
      tickets.outbox.length = 0;
      const asAgent = await move(ada, IN_PROGRESS, { ticketId: id });
      const asIntegration = await move(integration(), IN_PROGRESS, { ticketId: id });
      expect(asAgent.isErr() && asAgent.unwrapErr()).toBeInstanceOf(expected);
      expect(asIntegration.isErr() && asIntegration.unwrapErr()).toBeInstanceOf(expected);
      expect(tickets.outbox).toEqual([]);
    });

    it('does not take a transition that asks for a role, the assignee or a team', async () => {
      workflows.add({ productId: PRODUCT, version: 3, from: NEW_STATUS, to: CLOSED, toCategory: StatusCategory.CLOSED, conditions: { ...anyone, teamIds: [TEAM] } });
      expectErr(await move(integration(), CLOSED), TransitionNotAllowedError);
      await unchanged();
    });

    it('cannot solve a ticket with open escalations (golden rule 6): the ticket stays where it is', async () => {
      expectOk(await move(integration(), IN_PROGRESS));
      tickets.outbox.length = 0;
      escalations.open(ticketId);
      expect(expectErr(await move(integration(), SOLVED), TransitionValidationFailedError).code).toBe('TRANSITION_VALIDATION_FAILED');
      expect((await tickets.findById(ticketId)).unwrap().toSnapshot().state).toMatchObject({ statusId: IN_PROGRESS });
      expect(tickets.outbox).toEqual([]);
    });
  });

  describe('who may ask: they must see the ticket (golden rule 9); the conditions of the transition do the rest', () => {
    it.each<[string, ActorRef]>([
      ['another contact', customer(JOHN)],
      ['the contact in another product', customer(JANE, OTHER_PRODUCT)],
      ['an AGENT of a specialist team', agent(GRACE, 'AGENT', [SPECIALISTS])],
      ['a platform admin without a membership', agent(GRACE, null, [], { tenantAdmin: true })],
      ['an AGENT of another product', agent(GRACE, 'AGENT', [TEAM], { productId: OTHER_PRODUCT })],
      ['a service', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000a9', scopes: ['tickets:create', 'tickets:read'] }],
      ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }],
    ])('tells %s that the ticket does not exist', async (_, actor) => {
      expectErr(await move(actor), TicketNotFoundError);
      await unchanged();
    });

    // ADR-0063 §7: the current assignee of another team of the product moves it like the owner team, under every condition; only while they have it.
    it('lets the current assignee of another team of the product move it, and tells them the ticket does not exist once it is on somebody else', async () => {
      const grace = agent(GRACE, 'AGENT', [SPECIALISTS]);
      ticketId = await store({ assigneeId: GRACE });
      expect(expectOk(await move(grace))).toEqual({ statusId: IN_PROGRESS, statusCategory: 'OPEN' });
      ticketId = await store({ assigneeId: ADA });
      expectErr(await move(grace), TicketNotFoundError);
      await unchanged();
      ticketId = await store({ assigneeId: GRACE });
      workflows.add({ productId: PRODUCT, version: 3, from: NEW_STATUS, to: IN_PROGRESS, toCategory: StatusCategory.OPEN, conditions: { ...anyone, teamIds: [TEAM] } });
      expectErr(await move(grace), TransitionNotAllowedError); // the conditions still hold: no team the transition names
    });

    it('refuses the customer who owns the ticket: they know it exists, and the status is the help desk\'s to change', async () => {
      expectErr(await move(customer()), TransitionNotAllowedError);
      await unchanged();
    });

    it.each([['an unknown ticket', '00000000-0000-7000-8000-0000000000ff'], ['an id that is not a UUID', 'IBU-1042']])('does not find %s', async (_, id) => {
      expectErr(await move(ada, IN_PROGRESS, { ticketId: id }), TicketNotFoundError);
    });
  });

  describe('the conditions of the transition (ADR-0017, docs/03): a minimum role, only the assignee, members of some teams; all of them must hold', () => {
    const guarded = (conditions: Partial<TransitionConditions>) => {
      workflows.add({ productId: PRODUCT, version: 3, from: NEW_STATUS, to: IN_PROGRESS, toCategory: StatusCategory.OPEN, conditions: { ...anyone, ...conditions } });
    };

    it.each([
      ['an AGENT, for a transition that asks for SUPERVISOR', agent(ADA, 'AGENT', [TEAM]), { minimumRole: 'SUPERVISOR' as const }, false],
      ['a SUPERVISOR, for a transition that asks for SUPERVISOR', agent(GRACE, 'SUPERVISOR', []), { minimumRole: 'SUPERVISOR' as const }, true],
      ['a PRODUCT_ADMIN, for a transition that asks for SUPERVISOR (a role includes the ones below it)', agent(GRACE, 'PRODUCT_ADMIN', []), { minimumRole: 'SUPERVISOR' as const }, true],
      ['an AGENT, for a transition that asks for AGENT', agent(ADA, 'AGENT', [TEAM]), { minimumRole: 'AGENT' as const }, true],
      ['a member of the owner team who is not the assignee, for a transition only the assignee may make', agent(LINUS, 'AGENT', [TEAM]), { assigneeOnly: true }, false],
      ['the assignee, for a transition only the assignee may make', agent(ADA, 'AGENT', [TEAM]), { assigneeOnly: true }, true],
      ['a member of the owner team who is in none of the teams the transition names', agent(ADA, 'AGENT', [TEAM]), { teamIds: [SPECIALISTS] }, false],
      ['a member of one of the teams the transition names', agent(ADA, 'AGENT', [TEAM]), { teamIds: [SPECIALISTS, TEAM] }, true],
      ['a SUPERVISOR who is in no team, for a transition that names teams (no role replaces membership)', agent(GRACE, 'SUPERVISOR', []), { teamIds: [TEAM] }, false],
      ['the assignee with too low a role, for a transition that asks for both', agent(ADA, 'AGENT', [TEAM]), { assigneeOnly: true, minimumRole: 'SUPERVISOR' as const }, false],
    ])('%s: allowed is %s', async (_, actor, conditions, allowed) => {
      ticketId = await store({ assigneeId: ADA });
      guarded(conditions);
      const result = await move(actor);
      if (allowed) expectOk(result);
      else expectErr(result, TransitionNotAllowedError);
    });

    it('writes nothing when the conditions do not hold, and the refusal says nothing of who does hold them', async () => {
      guarded({ minimumRole: 'PRODUCT_ADMIN' });
      const error = expectErr(await move(ada), TransitionNotAllowedError);
      expect(error.message).not.toMatch(/PRODUCT_ADMIN|SUPERVISOR|team|assignee/i);
      await unchanged();
    });
  });

  describe('the workflow of the ticket (ADR-0027)', () => {
    it('refuses a transition the version does not have, naming no status', async () => {
      const error = expectErr(await move(ada, SOLVED), InvalidTransitionError); // NEW has no edge to SOLVED
      expect(error.reason).toBe('NOT_IN_WORKFLOW');
      expect(error.message).not.toContain(SOLVED);
      await unchanged();
    });

    it('refuses the status the ticket is already in: there is no edge from a status to itself', async () => {
      expect(expectErr(await move(ada, NEW_STATUS), InvalidTransitionError).reason).toBe('NOT_IN_WORKFLOW');
      await unchanged();
    });

    // ADR-0027: archiving a status does not rewrite the versions already published, so a version can still lead to it; ticketing treats it as unavailable.
    it('refuses a transition into a status that was archived since the version was published', async () => {
      expect(expectErr(await move(ada, ARCHIVED), InvalidTransitionError).reason).toBe('STATUS_ARCHIVED');
      await unchanged();
    });

    it('lets a ticket that sits in an archived status leave it by the edges of its version', async () => {
      ticketId = await store({ state: { type: 'PRODUCT', statusId: ARCHIVED, statusCategory: 'OPEN', workflowVersion: 3 } });
      workflows.add({ productId: PRODUCT, version: 3, from: ARCHIVED, to: IN_PROGRESS, toCategory: StatusCategory.OPEN, conditions: anyone });
      expect(expectOk(await move(ada, IN_PROGRESS))).toEqual({ statusId: IN_PROGRESS, statusCategory: 'OPEN' });
    });

    it('refuses a status that is not an id, without asking the workflow', async () => {
      const asked = vi.spyOn(workflows, 'transitionOf');
      expect(expectErr(await move(ada, 'en-progreso'), InvalidTicketDataError).field).toBe('statusId');
      expect(asked).not.toHaveBeenCalled();
      await unchanged();
    });
  });

  describe('the validators of the transition (golden rule 6: no SOLVED while it has open escalations)', () => {
    beforeEach(async () => {
      ticketId = await store({ state: { type: 'PRODUCT', statusId: IN_PROGRESS, statusCategory: 'OPEN', workflowVersion: 3 } });
    });

    it('refuses to solve a ticket that has an open escalation, writing nothing', async () => {
      escalations.open(ticketId);
      const error = expectErr(await move(ada, SOLVED), TransitionValidationFailedError);
      expect(error.validator).toBe('NO_OPEN_ESCALATIONS');
      expect((await tickets.findById(ticketId)).unwrap().toSnapshot()).toMatchObject({ version: 1, state: { statusId: IN_PROGRESS } });
      expect(tickets.outbox).toEqual([]);
    });

    it('solves it when it has none, and asks about THIS ticket only', async () => {
      escalations.open('00000000-0000-7000-8000-0000000000fe'); // another ticket's
      expect(expectOk(await move(ada, SOLVED))).toEqual({ statusId: SOLVED, statusCategory: 'SOLVED' });
      expect(escalations.asked).toEqual([ticketId]);
    });

    it('asks only when the transition carries the validator', async () => {
      ticketId = await store();
      expectOk(await move(ada, IN_PROGRESS));
      expect(escalations.asked).toEqual([]);
    });

    it('checks the conditions before the validators: who may not make the transition learns nothing of the escalations', async () => {
      workflows.add({ productId: PRODUCT, version: 3, from: IN_PROGRESS, to: SOLVED, toCategory: StatusCategory.SOLVED, conditions: { ...anyone, minimumRole: 'SUPERVISOR' }, validators: ['NO_OPEN_ESCALATIONS'] });
      escalations.open(ticketId);
      expectErr(await move(ada, SOLVED), TransitionNotAllowedError);
      expect(escalations.asked).toEqual([]);
    });

    it('treats a validator it does not know as a fault, never as one that passes', async () => {
      workflows.add({ productId: PRODUCT, version: 3, from: IN_PROGRESS, to: SOLVED, toCategory: StatusCategory.SOLVED, conditions: anyone, validators: ['RESOLUTION_NOTE' as never] });
      await expect(move(ada, SOLVED)).rejects.toThrow(/validator/i);
    });
  });

  // ADR-0110 §3: a weak block in the use case, not a validator of the workflow; golden rule 6 keeps its own, unconditional check first.
  describe('open dependencies on other products (ADR-0110 §3: resolving asks for the explicit confirmation)', () => {
    const OTHER_TEAM = '00000000-0000-7000-8000-0000000000b3';
    const TI_SOLVED = '00000000-0000-7000-8000-0000000000d3';
    const TI_CLOSED = '00000000-0000-7000-8000-0000000000d5';
    const TI_OPEN = '00000000-0000-7000-8000-0000000000d2';

    /** A ticket of another product in that state, opened by an internal request from the ticket under test. */
    const dependentIn = async (state: TicketSnapshot['state']): Promise<string> => {
      const dependentId = await store({ productId: OTHER_PRODUCT, ownerTeamId: OTHER_TEAM, state });
      const opened = expectOk(TicketDependency.open({ originTicketId: ticketId, originProductId: PRODUCT, dependentTicketId: dependentId, dependentProductId: OTHER_PRODUCT, openedBy: ADA }, contexts.create({ actor: ada })));
      expectOk(await dependencies.save(opened));
      return dependentId;
    };
    const open = { type: 'PRODUCT' as const, statusId: TI_OPEN, statusCategory: 'OPEN' as const, workflowVersion: 1 };
    const numberOf = async (id: string): Promise<string> => (await tickets.findById(id)).unwrap().number;
    const statusChanges = () => tickets.outbox.filter((e) => e.type === 'ticketing.ticket-status-changed');

    beforeEach(async () => {
      ticketId = await store({ state: { type: 'PRODUCT', statusId: IN_PROGRESS, statusCategory: 'OPEN', workflowVersion: 3 } });
      workflows.add({ productId: PRODUCT, version: 3, from: IN_PROGRESS, to: CLOSED, toCategory: StatusCategory.CLOSED, conditions: anyone });
    });

    it('refuses to solve a ticket with an open dependency, listing it by id, number and product, and writes nothing', async () => {
      const dependent = await dependentIn(open);
      tickets.outbox.length = 0;
      const error = expectErr(await move(ada, SOLVED), TicketHasOpenDependenciesError);
      expect(error.code).toBe('TICKET_HAS_OPEN_DEPENDENCIES');
      expect(error.openDependencies).toEqual([{ ticketId: dependent, number: await numberOf(dependent), productId: OTHER_PRODUCT }]);
      expect(error.problemMembers).toEqual({ openDependencies: [{ ticketId: dependent, number: await numberOf(dependent), productId: OTHER_PRODUCT }] });
      expect((await tickets.findById(ticketId)).unwrap().toSnapshot()).toMatchObject({ version: 1, state: { statusId: IN_PROGRESS } });
      expect(tickets.outbox).toEqual([]);
    });

    it('refuses a direct move from an open category to a CLOSED category status the same way', async () => {
      await dependentIn(open);
      expectErr(await move(ada, CLOSED), TicketHasOpenDependenciesError);
    });

    // Decision of the product owner, 2026-11-13: what was already solved closes without confirming, so a rule that closes solved tickets keeps working.
    it('closes a ticket that is already in a SOLVED category without asking, and the event names no dependency', async () => {
      ticketId = await store({ state: { type: 'PRODUCT', statusId: SOLVED, statusCategory: 'SOLVED', workflowVersion: 3 } });
      workflows.add({ productId: PRODUCT, version: 3, from: SOLVED, to: CLOSED, toCategory: StatusCategory.CLOSED, conditions: anyone });
      await dependentIn(open);
      tickets.outbox.length = 0;
      expect(expectOk(await move(ada, CLOSED))).toEqual({ statusId: CLOSED, statusCategory: 'CLOSED' });
      expect(statusChanges()[0]?.payload).not.toHaveProperty('openDependencyTicketIds');
    });

    it('treats a confirmation of false as no confirmation', async () => {
      await dependentIn(open);
      expectErr(await move(ada, SOLVED, { confirmOpenDependencies: false }), TicketHasOpenDependenciesError);
    });

    it('solves it with the confirmation, and the event records which dependent tickets were open, by id only', async () => {
      const first = await dependentIn(open);
      await dependentIn({ ...open, statusCategory: 'WAITING_CUSTOMER' });
      const resolved = await dependentIn({ ...open, statusId: TI_SOLVED, statusCategory: 'SOLVED' });
      const all = dependencies.all().map((d) => d.dependentTicketId);
      tickets.outbox.length = 0;
      expect(expectOk(await move(ada, SOLVED, { confirmOpenDependencies: true }))).toEqual({ statusId: SOLVED, statusCategory: 'SOLVED' });
      const [changed] = statusChanges();
      expect(changed?.payload).toMatchObject({ ticketId, to: 'SOLVED', openDependencyTicketIds: all.filter((id) => id !== resolved) });
      expect(changed?.payload['openDependencyTicketIds']).toContain(first);
      expect(JSON.stringify(changed?.payload)).not.toContain(await numberOf(first));
    });

    it.each<[string, TicketSnapshot['state']]>([
      ['SOLVED', { ...open, statusId: TI_SOLVED, statusCategory: 'SOLVED' }],
      ['CLOSED', { ...open, statusId: TI_CLOSED, statusCategory: 'CLOSED' }],
      ['DISCARDED', { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-05-30T00:00:00.000Z'), previous: { statusId: TI_OPEN, statusCategory: 'OPEN', workflowVersion: 1 } }],
    ])('counts a dependent ticket that is %s as resolved: no confirmation is asked and the event names none', async (_, state) => {
      await dependentIn(state);
      tickets.outbox.length = 0;
      expectOk(await move(ada, SOLVED));
      expect(statusChanges()[0]?.payload).not.toHaveProperty('openDependencyTicketIds');
    });

    it('records nothing about dependencies when the confirmation came but none was open', async () => {
      expectOk(await move(ada, SOLVED, { confirmOpenDependencies: true }));
      expect(statusChanges()[0]?.payload).not.toHaveProperty('openDependencyTicketIds');
    });

    it('does not ask about dependencies for a move that does not resolve the ticket', async () => {
      ticketId = await store();
      await dependentIn(open);
      const asked = vi.spyOn(dependencies, 'listByOriginTicket');
      expectOk(await move(ada, IN_PROGRESS));
      expect(asked).not.toHaveBeenCalled();
    });

    it('keeps golden rule 6 first and without exception: an open escalation refuses even with the confirmation', async () => {
      await dependentIn(open);
      escalations.open(ticketId);
      expect(expectErr(await move(ada, SOLVED, { confirmOpenDependencies: true }), TransitionValidationFailedError).validator).toBe('NO_OPEN_ESCALATIONS');
      expectErr(await move(ada, SOLVED), TransitionValidationFailedError);
    });

    it('learns nothing of the dependencies for whoever may not make the transition', async () => {
      await dependentIn(open);
      workflows.add({ productId: PRODUCT, version: 3, from: IN_PROGRESS, to: SOLVED, toCategory: StatusCategory.SOLVED, conditions: { ...anyone, minimumRole: 'SUPERVISOR' } });
      const asked = vi.spyOn(dependencies, 'listByOriginTicket');
      expectErr(await move(ada, SOLVED), TransitionNotAllowedError);
      expect(asked).not.toHaveBeenCalled();
    });
  });

  describe('the state of the ticket', () => {
    it('refuses a CLOSED ticket even if the workflow had an edge out of it: it is immutable', async () => {
      ticketId = await store({ state: { type: 'PRODUCT', statusId: CLOSED, statusCategory: 'CLOSED', workflowVersion: 3 } });
      workflows.add({ productId: PRODUCT, version: 3, from: CLOSED, to: IN_PROGRESS, toCategory: StatusCategory.OPEN, conditions: anyone });
      expect(expectErr(await move(ada), TicketNotModifiableError).reason).toBe('CLOSED');
    });

    it('refuses a DISCARDED ticket: it is in no workflow', async () => {
      ticketId = await store({ state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: clock.now(), previous: { statusId: NEW_STATUS, statusCategory: 'NEW', workflowVersion: 3 } } });
      expect(expectErr(await move(ada), TicketNotModifiableError).reason).toBe('DISCARDED');
    });

    it('hands a concurrent modification back, writing no event', async () => {
      vi.spyOn(tickets, 'save').mockResolvedValueOnce(Err(new ConcurrencyError('Ticket', ticketId)));
      expectErr(await move(ada), ConcurrencyError);
      expect(tickets.outbox).toEqual([]);
    });
  });

  describe('SLA clocks (ADR-0058 §8, golden rule 5)', () => {
    it('stops the resolution clock when the ticket enters a SOLVED category status, counting the time until then, in the unit of work of the move', async () => {
      const terms = new FakeSlaTermsDirectory();
      terms.configure(PRODUCT, slaOn());
      await startClocksOf(tickets, ticketId, contexts.create({ actor: ada }));
      const withSla = new TransitionTicket(tickets, workflows, escalations, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts, slaKeeper(terms), dependencies);
      expectOk(await withSla.execute({ actor: ada, ticketId, toStatusId: IN_PROGRESS }));
      clock.advance({ minutes: 45 });
      expectOk(await withSla.execute({ actor: ada, ticketId, toStatusId: SOLVED }));
      expect((await tickets.findById(ticketId)).unwrap().slaClocks?.resolution).toMatchObject({ state: 'STOPPED', elapsedMinutes: 45, metAt: clock.now(), dueAt: null });
    });
  });
});
