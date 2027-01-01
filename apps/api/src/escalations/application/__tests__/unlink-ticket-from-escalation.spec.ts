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
import {
  EscalationFrozenError,
  EscalatedTicketNotFoundError,
  EscalationActionNotAllowedError,
  EscalationNotFoundError,
  EscalationTransitionNotAllowedError,
  TicketNotUnlinkableError,
} from '../../domain/escalation.errors.js';
import { EscalateTicket } from '../escalate-ticket.js';
import { ResolveEscalation, ReturnEscalation, TakeEscalation } from '../escalation-actions.js';
import type { EscalationDeps } from '../escalation-deps.js';
import { EscalationPolicy } from '../escalation.policy.js';
import { EscalationSlaKeeper } from '../escalation-sla-keeper.js';
import { LevelSlaNotices } from '../level-sla-notices.js';
import { LevelSlaViews } from '../level-sla-views.js';
import { LinkTicketToEscalation } from '../link-ticket-to-escalation.js';
import { UnlinkTicketFromEscalation } from '../unlink-ticket-from-escalation.js';
import { SlaReadUnavailableError } from '../ports/sla-read-unavailable.error.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const ORIGIN = '00000000-0000-7000-8000-0000000000b1';
const TICKET = '00000000-0000-7000-8000-0000000000b2';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH = '00000000-0000-7000-8000-0000000000c2';
const BILLING = '00000000-0000-7000-8000-0000000000c3';
const OTHER_TEAM = '00000000-0000-7000-8000-0000000000c6';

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
const PRODUCT_SUPERVISOR = agent('00000000-0000-7000-8000-00000000a005', [], 'SUPERVISOR');
const BILLER = agent('00000000-0000-7000-8000-00000000a006', [BILLING]);
const OUTSIDER = agent('00000000-0000-7000-8000-00000000a007', [OTHER_TEAM], 'AGENT', OTHER_PRODUCT);

/** ADR-0066 §5: unlinking corrects a link made by mistake; for the unlinked ticket it is as if this escalation closed without being resolved. */
describe('UnlinkTicketFromEscalation (ADR-0066 §5)', () => {
  let escalations: InMemoryEscalationRepository;
  let tickets: FakeEscalatedTickets;
  let digests: FakeEscalationTicketDigests;
  let terms: FakeLevelSlaTermsDirectory;
  let logger: FakeAppLogger;
  let deps: EscalationDeps;

  beforeEach(() => {
    const clock = new FakeClock(new Date('2026-10-18T09:00:00.000Z'));
    escalations = new InMemoryEscalationRepository();
    tickets = new FakeEscalatedTickets();
    tickets.put({ id: ORIGIN, productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'OPEN' });
    tickets.put({ id: TICKET, productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'OPEN' });
    const teams = new FakeEscalationTeamDirectory();
    teams.put({ id: TECH, productId: PRODUCT, level: 2, memberIds: [] });
    teams.put({ id: BILLING, productId: PRODUCT, level: 2, memberIds: [] });
    digests = new FakeEscalationTicketDigests();
    digests.put({ id: ORIGIN, number: 'IBU-1', subject: null, excerpt: 'x', priority: 'HIGH' });
    digests.put({ id: TICKET, number: 'IBU-2', subject: null, excerpt: 'y', priority: 'NORMAL' });
    terms = new FakeLevelSlaTermsDirectory();
    logger = new FakeAppLogger();
    terms.configure(PRODUCT, levelSlaOn());
    deps = {
      escalations,
      queue: escalations,
      tickets,
      ticketDigests: digests,
      teams,
      policy: new EscalationPolicy(),
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()),
      levelSla: new EscalationSlaKeeper({ terms, tickets: digests, logger, notices: new LevelSlaNotices(new InMemoryScheduler(new FakeIdGenerator())) }),
      slaViews: new LevelSlaViews({ terms, clock }),
      clock,
      names: new InMemoryEscalationNames(),
    };
  });

  const escalate = async (ticketId = ORIGIN, teamId = TECH): Promise<string> =>
    expectOk(await new EscalateTicket(deps, noRelatedLinks()).execute({ actor: HELPER, ticketId, teamId, reason: 'Login fails', summary: 'Since Monday' })).escalationId;
  const link = async (escalationId: string, ticketId = TICKET): Promise<void> => {
    expect(expectOk(await new LinkTicketToEscalation(deps).execute({ actor: HELPER, escalationId, ticketId })).linked).toBe(true);
  };
  const unlink = (escalationId: string, ticketId = TICKET, actor: ActorRef = HELPER) => new UnlinkTicketFromEscalation(deps).execute({ actor, escalationId, ticketId });
  const resolve = async (escalationId: string, actor: ActorRef): Promise<void> => {
    expectOk(await new TakeEscalation(deps).execute({ actor, escalationId }));
    expectOk(await new ResolveEscalation(deps).execute({ actor, escalationId, resolution: 'Fixed' }));
  };
  const snapshotOf = (id: string) => escalations.snapshots().find((snapshot) => snapshot.id === id);
  const written = () => ({ events: escalations.outbox.map((event) => event.type), closed: [...tickets.closed], versions: escalations.snapshots().map((s) => [s.id, s.version, s.tickets.length]) });

  it('takes no frozen ticket out of it (ADR-0191 §5)', async () => {
    const id = await escalate();
    await link(id);
    const before = written();
    tickets.put({ id: TICKET, productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'ON_HOLD', frozen: true });
    expectErr(await unlink(id), EscalationFrozenError);
    expect(written()).toEqual(before);
  });

  it('unlinks a ticket that has no other open escalation: it leaves its window to the REOPEN role status', async () => {
    const id = await escalate();
    await link(id);

    expect(expectOk(await unlink(id.toUpperCase(), TICKET.toUpperCase()))).toEqual({ escalationId: id, ticketId: TICKET, unlinked: true });

    expect(snapshotOf(id)?.tickets.map((link) => link.ticketId)).toEqual([ORIGIN]);
    expect(tickets.closed).toEqual([{ ticketId: TICKET, closesWindow: true, anyResolved: false }]);
    const event = escalations.outbox.at(-1);
    expect(event?.type).toBe('escalations.ticket-unlinked');
    expect(event?.payload).toEqual({ escalationId: id, productId: PRODUCT, ticketId: TICKET, windowKey: id, teamId: TECH }); // ids only
  });

  it('leaves the window to PENDING_COMMUNICATION when another escalation of that window was resolved', async () => {
    const id = await escalate();
    const own = await escalate(TICKET, BILLING); // TICKET's window, keyed by its own escalation
    await link(id); // joins that window
    await resolve(own, BILLER); // the window stays open: the escalation of ORIGIN still is
    expect(tickets.closed).toEqual([{ ticketId: TICKET, closesWindow: false, anyResolved: true }]);

    expectOk(await unlink(id));

    expect(tickets.closed.at(-1)).toEqual({ ticketId: TICKET, closesWindow: true, anyResolved: true });
  });

  it('keeps the ticket in its window while another escalation of it is open: nothing moves, but the ticket is told', async () => {
    const id = await escalate();
    await escalate(TICKET, BILLING);
    await link(id);
    expectOk(await unlink(id));
    expect(tickets.closed).toEqual([{ ticketId: TICKET, closesWindow: false, anyResolved: false }]);
  });

  it('never unlinks the origin ticket (TICKET_NOT_UNLINKABLE, ORIGIN), and writes nothing', async () => {
    const id = await escalate();
    await link(id);
    const before = written();
    expect(expectErr(await unlink(id, ORIGIN), TicketNotUnlinkableError).reason).toBe('ORIGIN');
    expect(written()).toEqual(before);
  });

  it('is idempotent: unlinking a ticket that is not linked answers success with no event and no write', async () => {
    const id = await escalate();
    await link(id);
    expectOk(await unlink(id));
    const before = written();
    expect(expectOk(await unlink(id))).toEqual({ escalationId: id, ticketId: TICKET, unlinked: false });
    expect(written()).toEqual(before);
  });

  it('applies the access rules of a link: 404 for what the actor may not see, 403 outside the help desk, 409 once closed', async () => {
    const id = await escalate();
    await link(id);
    const before = written();
    expectErr(await unlink(id, TICKET, OUTSIDER), EscalationNotFoundError);
    expectErr(await unlink(id, TICKET, SPECIALIST), EscalatedTicketNotFoundError);
    expectErr(await unlink(id, TICKET, PRODUCT_SUPERVISOR), EscalationActionNotAllowedError);
    expect(written()).toEqual(before);
    expectOk(await new ReturnEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, reason: 'Not ours' }));
    const closed = written();
    expect(expectErr(await unlink(id), EscalationTransitionNotAllowedError).state).toBe('RETURNED');
    expect(written()).toEqual(closed);
  });

  it('retargets the level clocks to the ticket that governs after it, which may lengthen them (ADR-0066 §3)', async () => {
    const id = await escalate(); // ORIGIN HIGH: 540 minutes to resolve
    digests.put({ id: TICKET, number: 'IBU-2', subject: null, excerpt: 'y', priority: 'URGENT' });
    await link(id);
    expect(snapshotOf(id)?.legs.at(-1)?.sla).toMatchObject({ priority: 'URGENT', resolve: { targetMinutes: 240 } });
    expectOk(await unlink(id));
    expect(snapshotOf(id)?.legs.at(-1)?.sla).toMatchObject({ priority: 'HIGH', resolve: { targetMinutes: 540 } });
  });

  describe('closing an escalation with several linked tickets (unchanged: each ticket leaves or keeps its own window)', () => {
    it('returns: every linked ticket without another open escalation leaves its window to REOPEN', async () => {
      const id = await escalate();
      await link(id);
      expectOk(await new ReturnEscalation(deps).execute({ actor: SPECIALIST, escalationId: id, reason: 'Not ours' }));
      expect(tickets.closed).toEqual([
        { ticketId: ORIGIN, closesWindow: true, anyResolved: false },
        { ticketId: TICKET, closesWindow: true, anyResolved: false },
      ]);
    });

    it('resolves: each ticket learns whether its window closes, and that an escalation of it was resolved', async () => {
      const id = await escalate();
      await escalate(TICKET, BILLING);
      await link(id);
      await resolve(id, SPECIALIST);
      expect(tickets.closed).toEqual([
        { ticketId: ORIGIN, closesWindow: true, anyResolved: true },
        { ticketId: TICKET, closesWindow: false, anyResolved: true },
      ]);
    });
  });

  describe('a level SLA read that cannot answer never blocks an unlink (R3 review)', () => {
    const unavailable = (): SlaReadUnavailableError => new SlaReadUnavailableError({ cause: new Error('store unavailable: ACME Corp') });

    it.each([
      ['the facts of the linked tickets', () => { digests.slaFactsOfMany = () => Promise.reject(unavailable()); }],
      ['the terms directory', () => { terms.termsOf = () => Promise.reject(unavailable()); }],
    ])('unlinks the ticket when %s cannot be read: the clocks stay as they are, logged with ids only', async (_, breakRead) => {
      const id = await escalate(); // ORIGIN HIGH: 540 minutes to resolve
      digests.put({ id: TICKET, number: 'IBU-2', subject: null, excerpt: 'y', priority: 'URGENT' });
      await link(id); // TICKET governs: 240
      breakRead();

      expect(expectOk(await unlink(id)).unlinked).toBe(true);

      expect(snapshotOf(id)?.tickets.map((t) => t.ticketId)).toEqual([ORIGIN]);
      expect(escalations.outbox.at(-1)?.type).toBe('escalations.ticket-unlinked');
      expect(snapshotOf(id)?.legs.at(-1)?.sla).toMatchObject({ priority: 'URGENT', resolve: { targetMinutes: 240 } }); // until the next change
      const warnings = logger.warnings.filter((line) => line.event === 'escalation_sla_unavailable');
      expect(warnings.length).toBeGreaterThan(0);
      for (const warning of warnings) expect(warning.fields).toEqual({ escalationId: id, productId: PRODUCT });
      expect(JSON.stringify(logger.warnings)).not.toMatch(/ACME|store unavailable/);
    });

    it('lets a failure of the read other than an unavailable store surface, and unlinks nothing', async () => {
      const id = await escalate();
      await link(id);
      const bug = new TypeError('Cannot read properties of undefined');
      digests.slaFactsOfMany = () => Promise.reject(bug);

      await expect(unlink(id)).rejects.toBe(bug);

      expect(snapshotOf(id)?.tickets.map((t) => t.ticketId)).toEqual([ORIGIN, TICKET]);
      expect(escalations.outbox.map((event) => event.type)).not.toContain('escalations.ticket-unlinked');
      expect(logger.warnings.filter((line) => line.event === 'escalation_sla_unavailable')).toEqual([]);
    });
  });
});
