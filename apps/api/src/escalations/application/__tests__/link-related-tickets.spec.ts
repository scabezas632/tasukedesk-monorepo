import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeEscalatedTickets, FakeEscalationTeamDirectory, FakeEscalationTicketDigests, FakeLevelSlaTermsDirectory, FakeRelatedTicketsReader } from '../../../../test/fakes/fake-escalation-ports.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEscalationNames } from '../../../../test/in-memory/in-memory-escalation-names.js';
import { InMemoryEscalationRepository } from '../../../../test/in-memory/in-memory-escalation.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { AgentActors } from '../../../shared/application/agent-actors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { MAX_TICKETS } from '../../domain/escalation.js';
import { EscalateTicket } from '../escalate-ticket.js';
import { GetEscalation } from '../escalation-queries.js';
import type { EscalationDeps } from '../escalation-deps.js';
import { EscalationPolicy } from '../escalation.policy.js';
import { EscalationSlaKeeper } from '../escalation-sla-keeper.js';
import { LevelSlaNotices } from '../level-sla-notices.js';
import { LevelSlaViews } from '../level-sla-views.js';
import { LINK_RELATED_TICKETS_TASK, LinkRelatedTickets } from '../link-related-tickets.js';
import { LinkTicketToEscalation } from '../link-ticket-to-escalation.js';
import type { EscalationTicketLinkCommand } from '../link-ticket-to-escalation.js';
import type { EscalatedTicketPlace } from '../ports/escalated-tickets.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const ORIGIN = '00000000-0000-7000-8000-0000000000b1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH = '00000000-0000-7000-8000-0000000000c2';
const OTHER_HELP_DESK = '00000000-0000-7000-8000-0000000000c6';
const HELPER_ID = '00000000-0000-7000-8000-00000000a001';
const ticketId = (n: number): string => `00000000-0000-7000-8000-${(0x100 + n).toString(16).padStart(12, '0')}`;

const helper = (teamIds: string[] = [HELP_DESK]): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: HELPER_ID, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds });

/** The agent each id acts as now, set by the test: `None` for one that was deactivated. */
class FakeAgentActors implements AgentActors {
  readonly actors = new Map<string, ActorRef>();
  readonly asked: string[] = [];
  actorOf(_tenantId: string, agentId: string): Promise<Option<Extract<ActorRef, { type: 'AGENT' }>>> {
    this.asked.push(agentId);
    const actor = this.actors.get(agentId);
    return Promise.resolve(actor?.type === 'AGENT' ? Some(actor) : None);
  }
}

const T0 = new Date('2026-10-21T09:00:00.000Z');

/** ADR-0076 §2: escalating a ticket links its related tickets, one at a time, as the agent who escalated, recording the ones that could not be linked. */
describe('escalating a ticket with related tickets (ADR-0076 §2)', () => {
  let clock: FakeClock;
  let escalations: InMemoryEscalationRepository;
  let tickets: FakeEscalatedTickets;
  let related: FakeRelatedTicketsReader;
  let scheduler: InMemoryScheduler;
  let actors: FakeAgentActors;
  let deps: EscalationDeps;
  let linkRelated: LinkRelatedTickets;

  beforeEach(() => {
    clock = new FakeClock(T0);
    escalations = new InMemoryEscalationRepository();
    tickets = new FakeEscalatedTickets();
    tickets.put({ id: ORIGIN, productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'OPEN' });
    const teams = new FakeEscalationTeamDirectory();
    teams.put({ id: TECH, productId: PRODUCT, level: 2, memberIds: [] });
    const digests = new FakeEscalationTicketDigests();
    const terms = new FakeLevelSlaTermsDirectory();
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    deps = {
      escalations,
      queue: escalations,
      tickets,
      ticketDigests: digests,
      teams,
      policy: new EscalationPolicy(),
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()),
      levelSla: new EscalationSlaKeeper({ terms, tickets: digests, logger: new FakeAppLogger(), notices: new LevelSlaNotices(scheduler) }),
      slaViews: new LevelSlaViews({ terms, clock }),
      clock,
      names: new InMemoryEscalationNames(),
    };
    related = new FakeRelatedTicketsReader();
    actors = new FakeAgentActors();
    actors.actors.set(HELPER_ID, helper());
    linkRelated = new LinkRelatedTickets({ escalations, related, actors, link: new LinkTicketToEscalation(deps), unitOfWork: deps.unitOfWork });
  });

  const relatedTicket = (n: number, place: EscalatedTicketPlace | 'PENDING_TRIAGE' = 'OPEN', productId = PRODUCT, ownerTeamId = HELP_DESK): string => {
    const id = ticketId(n);
    tickets.put({ id, productId, ownerTeamId, place });
    related.put(ORIGIN, [id], T0);
    return id;
  };
  const escalate = async (): Promise<string> =>
    expectOk(await new EscalateTicket(deps, { reader: related, scheduler }).execute({ actor: helper(), ticketId: ORIGIN, teamId: TECH, reason: 'Login fails', summary: 'Since Monday' })).escalationId;
  const run = (escalationId: string) => linkRelated.execute({ tenantId: TEST_TENANT_ID, escalationId, ticketId: ORIGIN, agentId: HELPER_ID });
  const snapshotOf = (id: string) => escalations.snapshots().find((snapshot) => snapshot.id === id);

  describe('EscalateTicket', () => {
    it('schedules the link of the related tickets in its own unit of work, ids only, once per escalation', async () => {
      relatedTicket(1);
      const escalationId = await escalate();
      expect(scheduler.tasks.map((task) => [task.type, task.payload, task.runAt, task.dedupeKey])).toEqual([
        [LINK_RELATED_TICKETS_TASK, { escalationId, ticketId: ORIGIN, agentId: HELPER_ID }, T0, `${LINK_RELATED_TICKETS_TASK}:${escalationId}`],
      ]);
    });

    it('schedules nothing for a ticket without related tickets', async () => {
      await escalate();
      expect(scheduler.tasks.filter((task) => task.type === LINK_RELATED_TICKETS_TASK)).toEqual([]);
    });
  });

  describe('LinkRelatedTickets', () => {
    it('links each related ticket as the agent who escalated, each one opening its window, and records no skip', async () => {
      const [first, second] = [relatedTicket(1), relatedTicket(2)];
      const escalationId = await escalate();
      expect(await run(escalationId)).toEqual({ linked: 2, skipped: [] });
      expect(snapshotOf(escalationId)?.tickets.map((link) => link.ticketId)).toEqual([ORIGIN, first, second]);
      expect(tickets.opened.slice(1)).toEqual([
        { ticketId: first, windowKey: escalationId, opensWindow: true, actor: 'AGENT' },
        { ticketId: second, windowKey: escalationId, opensWindow: true, actor: 'AGENT' },
      ]);
      expect(escalations.outbox.filter((event) => event.type === 'escalations.ticket-linked').map((event) => event.actor)).toEqual([
        { type: 'AGENT', id: HELPER_ID },
        { type: 'AGENT', id: HELPER_ID },
      ]);
      expect(snapshotOf(escalationId)?.relatedLinkSkips).toEqual([]);
    });

    it('is idempotent: a second run links nothing again and records the same skips', async () => {
      const [linked, solved] = [relatedTicket(1), relatedTicket(2, 'SOLVED')];
      const escalationId = await escalate();
      await run(escalationId);
      const [events, version] = [escalations.outbox.length, snapshotOf(escalationId)?.version];
      expect(await run(escalationId)).toEqual({ linked: 0, skipped: [{ ticketId: solved, reason: 'SOLVED' }] });
      expect(escalations.outbox).toHaveLength(events);
      expect(snapshotOf(escalationId)?.version).toBe(version);
      expect(snapshotOf(escalationId)?.tickets.map((link) => link.ticketId)).toEqual([ORIGIN, linked]);
    });

    it('skips, with the reason of ADR-0066 §2, a related ticket that takes no escalation or is of another product; a SOLVED one is not reopened', async () => {
      const [solved, closed, discarded, triage, foreign, open] = [
        relatedTicket(1, 'SOLVED'),
        relatedTicket(2, 'CLOSED'),
        relatedTicket(3, 'DISCARDED'),
        relatedTicket(4, 'PENDING_TRIAGE'),
        relatedTicket(5, 'OPEN', OTHER_PRODUCT, OTHER_HELP_DESK),
        relatedTicket(6),
      ];
      // an agent of both help desks sees the other product's ticket, so the product rule answers (related tickets are of one product: a safety net)
      actors.actors.set(HELPER_ID, { ...helper([HELP_DESK, OTHER_HELP_DESK]), memberships: [{ productId: PRODUCT, role: 'AGENT' }, { productId: OTHER_PRODUCT, role: 'AGENT' }] } as ActorRef);
      const escalationId = await escalate();
      const outcome = await run(escalationId);
      expect(outcome.linked).toBe(1);
      expect(snapshotOf(escalationId)?.relatedLinkSkips).toEqual([
        { ticketId: solved, reason: 'SOLVED' },
        { ticketId: closed, reason: 'CLOSED' },
        { ticketId: discarded, reason: 'DISCARDED' },
        { ticketId: triage, reason: 'PENDING_TRIAGE' },
        { ticketId: foreign, reason: 'OTHER_PRODUCT' },
      ]);
      expect(tickets.opened.map((change) => change.ticketId)).toEqual([ORIGIN, open]); // nothing moved the SOLVED one
    });

    it(`stops linking at ${MAX_TICKETS} tickets per escalation and records the rest as over the cap`, async () => {
      const ids = Array.from({ length: MAX_TICKETS + 1 }, (_, n) => relatedTicket(n + 1));
      const escalationId = await escalate();
      const outcome = await run(escalationId);
      expect(outcome.linked).toBe(MAX_TICKETS - 1); // the origin ticket is one of the 50
      expect(snapshotOf(escalationId)?.tickets).toHaveLength(MAX_TICKETS);
      expect(outcome.skipped).toEqual(ids.slice(MAX_TICKETS - 1).map((id) => ({ ticketId: id, reason: 'ESCALATION_LIMIT_REACHED' })));
    });

    it.each([
      ['was deactivated', () => actors.actors.delete(HELPER_ID)],
      ['left the help desk', () => actors.actors.set(HELPER_ID, helper([]))],
    ])('skips every related ticket when the agent who escalated %s since, linking none', async (_, change) => {
      const [first, second] = [relatedTicket(1), relatedTicket(2)];
      const escalationId = await escalate();
      change();
      expect(await run(escalationId)).toEqual({ linked: 0, skipped: [first, second].map((id) => ({ ticketId: id, reason: 'NOT_ALLOWED' })) });
      expect(snapshotOf(escalationId)?.tickets).toHaveLength(1);
    });

    it('links only the tickets related by the time of the escalation: a relation made afterwards links nothing on its own', async () => {
      const before = relatedTicket(1);
      const escalationId = await escalate();
      tickets.put({ id: ticketId(2), productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'OPEN' });
      related.put(ORIGIN, [ticketId(2)], new Date(T0.getTime() + 1));
      expect(await run(escalationId)).toEqual({ linked: 1, skipped: [] });
      expect(snapshotOf(escalationId)?.tickets.map((link) => link.ticketId)).toEqual([ORIGIN, before]);
    });

    it('records the related tickets as left out when the escalation closed before the link ran', async () => {
      const first = relatedTicket(1);
      const escalationId = await escalate();
      const escalation = (await escalations.findById(escalationId)).unwrap();
      expectOk(escalation.returnToHelpDesk('Not ours', deps.contexts.create({ actor: helper() })));
      expectOk(await escalations.save(escalation));
      expect(await run(escalationId)).toEqual({ linked: 0, skipped: [{ ticketId: first, reason: 'ESCALATION_CLOSED' }] });
    });

    it('records them as left out when the data of the escalated ticket were frozen before the link ran (ADR-0191 §5)', async () => {
      const first = relatedTicket(1);
      const escalationId = await escalate();
      tickets.put({ id: ORIGIN, productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'ON_HOLD', frozen: true });
      expect(await run(escalationId)).toEqual({ linked: 0, skipped: [{ ticketId: first, reason: 'FROZEN' }] });
    });

    it('passes by a ticket linked by an earlier run when it runs again after the escalation closed', async () => {
      const first = relatedTicket(1);
      const escalationId = await escalate();
      await run(escalationId);
      const escalation = (await escalations.findById(escalationId)).unwrap();
      expectOk(escalation.returnToHelpDesk('Not ours', deps.contexts.create({ actor: helper() })));
      expectOk(await escalations.save(escalation));
      expect(await run(escalationId)).toEqual({ linked: 0, skipped: [] });
      expect(snapshotOf(escalationId)?.tickets.map((link) => link.ticketId)).toEqual([ORIGIN, first]);
    });

    it('rethrows a link failure that is not about the ticket, and a second run converges: earlier links passed by, the skips recorded once', async () => {
      const [first, second, solved] = [relatedTicket(1), relatedTicket(2), relatedTicket(3, 'SOLVED')];
      const escalationId = await escalate();
      const inner = new LinkTicketToEscalation(deps);
      let failOn: string | undefined = second;
      const flaky = {
        execute: (command: EscalationTicketLinkCommand) =>
          command.ticketId === failOn ? ((failOn = undefined), Promise.resolve(Err(new ConcurrencyError('Escalation', escalationId)))) : inner.execute(command),
      } as Pick<LinkTicketToEscalation, 'execute'>;
      const flakyRun = new LinkRelatedTickets({ escalations, related, actors, link: flaky, unitOfWork: deps.unitOfWork });
      const again = () => flakyRun.execute({ tenantId: TEST_TENANT_ID, escalationId, ticketId: ORIGIN, agentId: HELPER_ID });

      await expect(again()).rejects.toBeInstanceOf(ConcurrencyError);
      expect(snapshotOf(escalationId)?.tickets.map((link) => link.ticketId)).toEqual([ORIGIN, first]);
      expect(snapshotOf(escalationId)?.relatedLinkSkips).toEqual([]);

      expect(await again()).toEqual({ linked: 1, skipped: [{ ticketId: solved, reason: 'SOLVED' }] });
      expect(snapshotOf(escalationId)?.tickets.map((link) => link.ticketId)).toEqual([ORIGIN, first, second]);
      expect(tickets.opened.map((change) => change.ticketId)).toEqual([ORIGIN, first, second]);
      const version = snapshotOf(escalationId)?.version;
      expect(await again()).toEqual({ linked: 0, skipped: [{ ticketId: solved, reason: 'SOLVED' }] });
      expect(snapshotOf(escalationId)?.version).toBe(version);
    });

    it('rethrows when recording the skips fails, and a second run records them once without linking anything twice', async () => {
      const [first, solved] = [relatedTicket(1), relatedTicket(2, 'SOLVED')];
      const escalationId = await escalate();
      let failSave = true;
      const flakyStore = {
        findById: (id: string) => escalations.findById(id),
        save: (escalation: Parameters<InMemoryEscalationRepository['save']>[0]) =>
          failSave ? ((failSave = false), Promise.resolve(Err(new ConcurrencyError('Escalation', escalationId)))) : escalations.save(escalation),
      };
      const flakyRun = new LinkRelatedTickets({ escalations: flakyStore, related, actors, link: new LinkTicketToEscalation(deps), unitOfWork: deps.unitOfWork });
      const again = () => flakyRun.execute({ tenantId: TEST_TENANT_ID, escalationId, ticketId: ORIGIN, agentId: HELPER_ID });

      await expect(again()).rejects.toBeInstanceOf(ConcurrencyError);
      expect(snapshotOf(escalationId)?.tickets.map((link) => link.ticketId)).toEqual([ORIGIN, first]);
      expect(snapshotOf(escalationId)?.relatedLinkSkips).toEqual([]);
      const linkedEvents = escalations.outbox.filter((event) => event.type === 'escalations.ticket-linked').length;
      const version = snapshotOf(escalationId)?.version ?? 0;

      expect(await again()).toEqual({ linked: 0, skipped: [{ ticketId: solved, reason: 'SOLVED' }] });
      expect(snapshotOf(escalationId)?.relatedLinkSkips).toEqual([{ ticketId: solved, reason: 'SOLVED' }]);
      expect(snapshotOf(escalationId)?.version).toBe(version + 1);
      expect(escalations.outbox.filter((event) => event.type === 'escalations.ticket-linked')).toHaveLength(linkedEvents);
    });

    it('shows the related tickets left out to the help desk that escalated, and to nobody else', async () => {
      const solved = relatedTicket(1, 'SOLVED');
      const escalationId = await escalate();
      await run(escalationId);
      expect(expectOk(await new GetEscalation(deps).execute({ actor: helper(), escalationId })).relatedLinkSkips).toEqual([{ ticketId: solved, reason: 'SOLVED' }]);
      const specialist: ActorRef = { ...helper([TECH]), agentId: '00000000-0000-7000-8000-00000000a002' } as ActorRef;
      expect(expectOk(await new GetEscalation(deps).execute({ actor: specialist, escalationId })).relatedLinkSkips).toEqual([]);
    });
  });
});
