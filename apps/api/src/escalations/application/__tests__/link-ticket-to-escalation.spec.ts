import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeEscalatedTickets, FakeEscalationTeamDirectory, FakeEscalationTicketDigests, FakeLevelSlaTermsDirectory, levelSlaOn, noRelatedLinks } from '../../../../test/fakes/fake-escalation-ports.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEscalationNames } from '../../../../test/in-memory/in-memory-escalation-names.js';
import { InMemoryEscalationRepository } from '../../../../test/in-memory/in-memory-escalation.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { MAX_TICKETS } from '../../domain/escalation.js';
import {
  EscalationFrozenError,
  EscalatedTicketNotFoundError,
  EscalationActionNotAllowedError,
  EscalationLimitReachedError,
  EscalationNotFoundError,
  EscalationTransitionNotAllowedError,
  TicketNotLinkableError,
} from '../../domain/escalation.errors.js';
import { EscalateTicket } from '../escalate-ticket.js';
import { ReturnEscalation } from '../escalation-actions.js';
import type { EscalationDeps } from '../escalation-deps.js';
import { EscalationPolicy } from '../escalation.policy.js';
import { EscalationSlaKeeper } from '../escalation-sla-keeper.js';
import { LevelSlaNotices } from '../level-sla-notices.js';
import { LevelSlaViews } from '../level-sla-views.js';
import { LinkTicketToEscalation } from '../link-ticket-to-escalation.js';
import type { EscalatedTicketPlace } from '../ports/escalated-tickets.js';
import { SlaReadUnavailableError } from '../ports/sla-read-unavailable.error.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const ORIGIN = '00000000-0000-7000-8000-0000000000b1';
const TICKET = '00000000-0000-7000-8000-0000000000b2';
const OTHER = '00000000-0000-7000-8000-0000000000b3';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH = '00000000-0000-7000-8000-0000000000c2';
const BILLING = '00000000-0000-7000-8000-0000000000c3';
const ONBOARDING = '00000000-0000-7000-8000-0000000000c5';
const OTHER_HELP_DESK = '00000000-0000-7000-8000-0000000000c6';
const CONTACT = '00000000-0000-7000-8000-0000000000d1';
const COMPANY = '00000000-0000-7000-8000-0000000000d2';

const agent = (agentId: string, teamIds: string[], role: ProductRole = 'AGENT', productIds: string[] = [PRODUCT]): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: productIds.map((productId) => ({ productId, role })),
  teamIds,
});
const HELPER = agent('00000000-0000-7000-8000-00000000a001', [HELP_DESK]);
const SPECIALIST = agent('00000000-0000-7000-8000-00000000a002', [TECH]);
const PRODUCT_SUPERVISOR = agent('00000000-0000-7000-8000-00000000a005', [], 'SUPERVISOR');
const OUTSIDER = agent('00000000-0000-7000-8000-00000000a007', [OTHER_HELP_DESK], 'AGENT', [OTHER_PRODUCT]);
/** A member of the help desks of both products and of onboarding: sees every ticket below, so the product rule answers, never a 404. */
const MULTI = agent('00000000-0000-7000-8000-00000000a009', [HELP_DESK, OTHER_HELP_DESK, ONBOARDING], 'AGENT', [PRODUCT, OTHER_PRODUCT]);

const T0 = new Date('2026-10-18T09:00:00.000Z');

/** ADR-0066 §1-§3, §6: the help desk that owns a ticket links it to an open escalation of its product, as if it escalated it there. */
describe('LinkTicketToEscalation (ADR-0066)', () => {
  let escalations: InMemoryEscalationRepository;
  let tickets: FakeEscalatedTickets;
  let digests: FakeEscalationTicketDigests;
  let terms: FakeLevelSlaTermsDirectory;
  let logger: FakeAppLogger;
  let deps: EscalationDeps;

  beforeEach(() => {
    const clock = new FakeClock(T0);
    escalations = new InMemoryEscalationRepository();
    tickets = new FakeEscalatedTickets();
    tickets.put({ id: ORIGIN, productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'OPEN' });
    tickets.put({ id: TICKET, productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'NEW' });
    const teams = new FakeEscalationTeamDirectory();
    teams.put({ id: TECH, productId: PRODUCT, level: 2, memberIds: [] });
    teams.put({ id: BILLING, productId: PRODUCT, level: 2, memberIds: [] });
    digests = new FakeEscalationTicketDigests();
    digests.put({ id: ORIGIN, number: 'IBU-1', subject: null, excerpt: 'x', priority: 'HIGH' });
    digests.put({ id: TICKET, number: 'IBU-2', subject: null, excerpt: 'y', priority: 'NORMAL' });
    terms = new FakeLevelSlaTermsDirectory();
    logger = new FakeAppLogger();
    terms.configure(PRODUCT, levelSlaOn());
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    deps = {
      escalations,
      queue: escalations,
      tickets,
      ticketDigests: digests,
      teams,
      policy: new EscalationPolicy(),
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()),
      levelSla: new EscalationSlaKeeper({ terms, tickets: digests, logger, notices: new LevelSlaNotices(scheduler) }),
      slaViews: new LevelSlaViews({ terms, clock }),
      clock,
      names: new InMemoryEscalationNames(),
    };
  });

  const escalate = async (ticketId = ORIGIN, teamId = TECH): Promise<string> =>
    expectOk(await new EscalateTicket(deps, noRelatedLinks()).execute({ actor: HELPER, ticketId, teamId, reason: 'Login fails', summary: 'Since Monday' })).escalationId;
  const link = (escalationId: string, ticketId = TICKET, actor: ActorRef = HELPER) => new LinkTicketToEscalation(deps).execute({ actor, escalationId, ticketId });
  const snapshotOf = (id: string) => escalations.snapshots().find((snapshot) => snapshot.id === id);
  const eventTypes = (): string[] => escalations.outbox.map((event) => event.type);

  /** What the setup wrote, so a refused link can be shown to write nothing. */
  const written = () => ({ events: eventTypes(), opened: [...tickets.opened], versions: escalations.snapshots().map((s) => [s.id, s.version, s.tickets.length]) });

  it('links a ticket without open escalations: opens its window keyed by the escalation, which moves it and schedules its notice', async () => {
    const id = await escalate();
    digests.setCustomer(TICKET, { contactId: CONTACT, companyId: COMPANY });

    expect(expectOk(await link(id.toUpperCase(), TICKET.toUpperCase()))).toEqual({ escalationId: id, ticketId: TICKET, linked: true });

    expect(snapshotOf(id)?.tickets).toEqual([
      { ticketId: ORIGIN, windowKey: id },
      { ticketId: TICKET, windowKey: id, customer: { contactId: CONTACT, companyId: COMPANY } }, // ids only, for the history of the customer
    ]);
    // `opensWindow`: ticketing moves the ticket to the INTERNAL_REVIEW role status and schedules the ADR-0053 notice of that window
    expect(tickets.opened.at(-1)).toEqual({ ticketId: TICKET, windowKey: id, opensWindow: true, actor: 'AGENT' });
    const event = escalations.outbox.at(-1);
    expect(event?.type).toBe('escalations.ticket-linked');
    expect(event?.payload).toEqual({ escalationId: id, productId: PRODUCT, ticketId: TICKET, windowKey: id, teamId: TECH }); // ids only (golden rule 7)
  });

  it('joins the window of a ticket that has an open escalation already: the ticket does not move and gets no second notice', async () => {
    const id = await escalate();
    const own = await escalate(TICKET, BILLING); // TICKET's window, keyed by its first escalation
    expectOk(await link(id));
    expect(snapshotOf(id)?.tickets.at(-1)).toMatchObject({ ticketId: TICKET, windowKey: own });
    expect(tickets.opened.at(-1)).toEqual({ ticketId: TICKET, windowKey: own, opensWindow: false, actor: 'AGENT' });
  });

  it('is idempotent: linking a linked ticket again answers success with no event and no write, before any rule of the ticket', async () => {
    const id = await escalate();
    expectOk(await link(id));
    const before = written();
    tickets.put({ id: TICKET, productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'SOLVED' }); // would be refused if it were not linked
    expect(expectOk(await link(id))).toEqual({ escalationId: id, ticketId: TICKET, linked: false });
    expect(expectOk(await link(id, ORIGIN))).toEqual({ escalationId: id, ticketId: ORIGIN, linked: false });
    expect(written()).toEqual(before);
  });

  describe('refusals, in this order: nobody learns what they may not, and a refused link writes nothing', () => {
    it('answers ESCALATION_NOT_FOUND for an unknown escalation, a value that is not an id, or one the actor may not read', async () => {
      const id = await escalate();
      const before = written();
      expectErr(await link('00000000-0000-7000-8000-0000000000ff'), EscalationNotFoundError);
      expectErr(await link('not-an-id'), EscalationNotFoundError);
      expectErr(await link(id, TICKET, OUTSIDER), EscalationNotFoundError);
      expect(written()).toEqual(before);
    });

    it('answers TICKET_NOT_FOUND for a ticket the actor does not see, or that does not exist', async () => {
      const id = await escalate();
      const before = written();
      expectErr(await link(id, TICKET, SPECIALIST), EscalatedTicketNotFoundError); // reads the escalation, not the help desk's ticket
      expectErr(await link(id, '00000000-0000-7000-8000-0000000000fe'), EscalatedTicketNotFoundError);
      expectErr(await link(id, 'IBU-2'), EscalatedTicketNotFoundError);
      expect(written()).toEqual(before);
    });

    it('answers ESCALATION_ACTION_NOT_ALLOWED to whoever sees both and is not of the help desk that owns the ticket', async () => {
      const id = await escalate();
      const before = written();
      expectErr(await link(id, TICKET, PRODUCT_SUPERVISOR), EscalationActionNotAllowedError);
      expect(written()).toEqual(before);
    });

    it('answers INVALID_ESCALATION_TRANSITION once the escalation is closed: its history does not change', async () => {
      const id = await escalate();
      expectOk(await new ReturnEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, reason: 'Not ours' }));
      const before = written();
      expect(expectErr(await link(id), EscalationTransitionNotAllowedError).state).toBe('RETURNED');
      expect(written()).toEqual(before);
    });

    it.each<[EscalatedTicketPlace, string | null]>([
      ['PENDING_TRIAGE', null],
      ['DISCARDED', PRODUCT],
      ['SOLVED', PRODUCT],
      ['CLOSED', PRODUCT],
    ])('answers TICKET_NOT_LINKABLE for a ticket %s, with that reason', async (place, productId) => {
      const id = await escalate();
      tickets.put({ id: TICKET, productId, ownerTeamId: productId === null ? null : HELP_DESK, place });
      const before = written();
      expect(expectErr(await link(id), TicketNotLinkableError).reason).toBe(place);
      expect(written()).toEqual(before);
    });

    it('links nothing frozen, nor anything to an escalation whose ticket is (ADR-0191 §5)', async () => {
      const id = await escalate();
      const before = written();
      tickets.put({ id: TICKET, productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'OPEN', frozen: true });
      expect(expectErr(await link(id), TicketNotLinkableError).reason).toBe('FROZEN');
      tickets.put({ id: TICKET, productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'OPEN' });
      tickets.put({ id: ORIGIN, productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'ON_HOLD', frozen: true });
      expectErr(await link(id), EscalationFrozenError);
      expect(written()).toEqual(before);
    });

    it('answers TICKET_NOT_LINKABLE OTHER_PRODUCT for a ticket of another product, or of another owner team', async () => {
      const id = await escalate();
      tickets.put({ id: OTHER, productId: OTHER_PRODUCT, ownerTeamId: OTHER_HELP_DESK, place: 'OPEN' });
      const before = written();
      expect(expectErr(await link(id, OTHER, MULTI), TicketNotLinkableError).reason).toBe('OTHER_PRODUCT');
      tickets.put({ id: OTHER, productId: PRODUCT, ownerTeamId: ONBOARDING, place: 'OPEN' });
      expect(expectErr(await link(id, OTHER, MULTI), TicketNotLinkableError).reason).toBe('OTHER_PRODUCT');
      expect(written()).toEqual(before);
    });

    it(`answers ESCALATION_LIMIT_REACHED (tickets) past ${MAX_TICKETS} linked tickets`, async () => {
      const id = await escalate();
      for (let n = 1; n < MAX_TICKETS; n += 1) {
        const ticketId = `00000000-0000-7000-8000-${(0x1000 + n).toString(16).padStart(12, '0')}`;
        tickets.put({ id: ticketId, productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'OPEN' });
        expectOk(await link(id, ticketId));
      }
      const before = written();
      expect(expectErr(await link(id), EscalationLimitReachedError).what).toBe('tickets');
      expect(written()).toEqual(before);
    });
  });

  it('retargets the level clocks to the linked ticket when it governs (ADR-0066 §3)', async () => {
    const id = await escalate(); // HIGH: 540 minutes to resolve
    expect(snapshotOf(id)?.legs.at(-1)?.sla).toMatchObject({ priority: 'HIGH', resolve: { targetMinutes: 540 } });
    digests.put({ id: TICKET, number: 'IBU-2', subject: null, excerpt: 'y', priority: 'URGENT' });
    expectOk(await link(id));
    expect(snapshotOf(id)?.legs.at(-1)?.sla).toMatchObject({ priority: 'URGENT', resolve: { targetMinutes: 240 } });
  });

  describe('a level SLA read that cannot answer never blocks a link (R3 review)', () => {
    const unavailable = (): SlaReadUnavailableError => new SlaReadUnavailableError({ cause: new Error('store unavailable: ACME Corp') });

    it.each([
      ['the facts of the linked tickets', () => { digests.slaFactsOfMany = () => Promise.reject(unavailable()); }],
      ['the terms directory', () => { terms.termsOf = () => Promise.reject(unavailable()); }],
    ])('links the ticket when %s cannot be read: the clocks stay as they are, logged with ids only', async (_, breakRead) => {
      const id = await escalate(); // HIGH: 540 minutes to resolve
      digests.put({ id: TICKET, number: 'IBU-2', subject: null, excerpt: 'y', priority: 'URGENT' }); // would govern if it could be read
      breakRead();

      expect(expectOk(await link(id)).linked).toBe(true);

      expect(snapshotOf(id)?.tickets.map((t) => t.ticketId)).toEqual([ORIGIN, TICKET]);
      expect(eventTypes().at(-1)).toBe('escalations.ticket-linked');
      expect(snapshotOf(id)?.legs.at(-1)?.sla).toMatchObject({ priority: 'HIGH', resolve: { targetMinutes: 540 } });
      const warnings = logger.warnings.filter((line) => line.event === 'escalation_sla_unavailable');
      expect(warnings.length).toBeGreaterThan(0);
      for (const warning of warnings) expect(warning.fields).toEqual({ escalationId: id, productId: PRODUCT });
      expect(JSON.stringify(logger.warnings)).not.toMatch(/ACME|store unavailable/);
    });

    it('lets a failure of the read other than an unavailable store surface, and links nothing', async () => {
      const id = await escalate();
      const bug = new TypeError('Cannot read properties of undefined');
      digests.slaFactsOfMany = () => Promise.reject(bug);

      await expect(link(id)).rejects.toBe(bug);

      expect(snapshotOf(id)?.tickets.map((t) => t.ticketId)).toEqual([ORIGIN]);
      expect(eventTypes()).not.toContain('escalations.ticket-linked');
      expect(logger.warnings.filter((line) => line.event === 'escalation_sla_unavailable')).toEqual([]);
    });
  });
});
