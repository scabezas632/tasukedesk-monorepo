import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { EscalationQueueReader } from '../../../application/ports/escalation-queue.reader.js';
import { Escalation, EscalationState, OPEN_ESCALATION_STATES } from '../../../domain/escalation.js';
import type { EscalationRepository } from '../../../domain/escalation.repository.js';

export interface EscalationRepositoryWorld {
  readonly repository: EscalationRepository;
  readonly queue: EscalationQueueReader;
  reset(): Promise<void>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const OTHER_TICKET = '00000000-0000-7000-8000-0000000000b2';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH = { id: '00000000-0000-7000-8000-0000000000c2', productId: PRODUCT, level: 2 };
const DEV = { id: '00000000-0000-7000-8000-0000000000c4', productId: PRODUCT, level: 3 };
const HELPER = '00000000-0000-7000-8000-00000000a001';
const SPECIALIST = '00000000-0000-7000-8000-00000000a002';

/** The suite both the in-memory and the Mongo stores must pass (tdd-workflow, contract tests). */
export function escalationRepositoryContract(make: () => Promise<EscalationRepositoryWorld>): void {
  let world: EscalationRepositoryWorld;
  let contexts: DefaultDomainContextFactory;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  });
  const ctxOf = (agentId: string): DomainContext =>
    contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] } }));
  const anEscalation = (ticketId = TICKET, windowKey: string | null = null): Escalation =>
    expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId, windowKey, target: TECH, reason: 'Login fails', summary: 'Jane cannot log in' }, ctxOf(HELPER)));
  const saved = async (escalation: Escalation): Promise<Escalation> => {
    expectOk(await world.repository.save(escalation));
    return (await world.repository.findById(escalation.id)).unwrap();
  };

  describe('EscalationRepository contract', () => {
    it('persists and reloads every field, texts, legs, requests, notes and closure included, with the version', async () => {
      let escalation = await saved(anEscalation());
      expectOk(escalation.take(ctxOf(SPECIALIST)));
      expectOk(escalation.requestInformation('Which browser?', ctxOf(SPECIALIST)));
      expectOk(escalation.provideInformation('Firefox', ctxOf(HELPER)));
      expectOk(escalation.addNote('Checked the logs', ctxOf(SPECIALIST)));
      expectOk(escalation.redirect(DEV, 'Needs code', ctxOf(SPECIALIST)));
      escalation = await saved(escalation);
      expectOk(escalation.take(ctxOf(SPECIALIST)));
      expectOk(escalation.resolve('Deployed a fix', ctxOf(SPECIALIST)));
      const expected = { ...escalation.toSnapshot(), version: 3 };
      expect((await saved(escalation)).toSnapshot()).toEqual(expected);
    });

    it('persists and reloads the level clocks of every leg (ADR-0058 §6)', async () => {
      const escalation = anEscalation();
      const calendar = { businessMinutesBetween: (from: Date, to: Date) => (to.getTime() - from.getTime()) / 60_000, addBusinessMinutes: (from: Date, minutes: number) => new Date(from.getTime() + minutes * 60_000) };
      escalation.startLevelSla({ priority: 'HIGH', targets: { takeMinutes: 120, resolveMinutes: 540 }, calendar }, ctxOf(HELPER));
      expectOk(escalation.take(ctxOf(SPECIALIST)));
      expectOk(escalation.redirect(DEV, 'Needs code', ctxOf(SPECIALIST)));
      escalation.keepLevelSla(calendar, ctxOf(SPECIALIST));
      escalation.startLevelSla({ priority: 'HIGH', targets: { takeMinutes: 60, resolveMinutes: 480 }, calendar }, ctxOf(SPECIALIST));
      // the due stretches of its notices (moved on by priority changes) are kept too
      const snapshot = escalation.toSnapshot();
      const last = snapshot.legs[1];
      if (last?.sla === null || last === undefined) throw new Error('the second leg has clocks');
      const stretched = Escalation.fromSnapshot({ ...snapshot, legs: [snapshot.legs[0] as never, { ...last, sla: { ...last.sla, rounds: { TAKE: { AT_RISK: 2, BREACHED: 1 }, RESOLVE: { AT_RISK: 1, BREACHED: 0 } } } }] });
      const reloaded = (await saved(stretched)).toSnapshot();
      expect(reloaded.legs.map((leg) => leg.sla)).toEqual(stretched.toSnapshot().legs.map((leg) => leg.sla));
      expect(reloaded.legs[1]?.sla?.rounds).toEqual({ TAKE: { AT_RISK: 2, BREACHED: 1 }, RESOLVE: { AT_RISK: 1, BREACHED: 0 } });
      expect(reloaded.legs[0]?.sla?.take.metAt).not.toBeNull();
      expect(reloaded.legs[1]?.sla?.resolve).toMatchObject({ state: 'RUNNING', targetMinutes: 480 });
    });

    it('finds the ids of the escalations of a product whose level clocks run since before an instant, in id order after a cursor (ADR-0059 §3)', async () => {
      const calendar = { businessMinutesBetween: (from: Date, to: Date) => (to.getTime() - from.getTime()) / 60_000, addBusinessMinutes: (from: Date, minutes: number) => new Date(from.getTime() + minutes * 60_000) };
      const legTerms = { priority: 'NORMAL' as const, targets: { takeMinutes: 240, resolveMinutes: 1080 }, calendar };
      const withClocks = async (act: (escalation: Escalation) => void = () => undefined): Promise<string> => {
        const escalation = anEscalation();
        escalation.startLevelSla(legTerms, ctxOf(HELPER));
        act(escalation);
        escalation.keepLevelSla(calendar, ctxOf(SPECIALIST));
        expectOk(await world.repository.save(escalation));
        return escalation.id;
      };
      const pending = await withClocks();
      const taken = await withClocks((escalation) => expectOk(escalation.take(ctxOf(SPECIALIST))));
      await withClocks((escalation) => {
        expectOk(escalation.take(ctxOf(SPECIALIST)));
        expectOk(escalation.requestInformation('Which browser?', ctxOf(SPECIALIST)));
      }); // its time to take is met and its time to resolve paused: none runs
      await withClocks((escalation) => expectOk(escalation.returnToHelpDesk('Not ours', ctxOf(SPECIALIST))));
      expectOk(await world.repository.save(anEscalation())); // no clocks
      const since = (await world.repository.findById(pending)).unwrap().levelSla?.take.since as Date;
      const later = new Date(since.getTime() + 60_000);
      const ids = [pending, taken].sort();

      expect(await world.repository.findIdsWithLevelSlaRunningSince(PRODUCT, later, 10)).toEqual(ids);
      expect(await world.repository.findIdsWithLevelSlaRunningSince(PRODUCT, since, 10)).toEqual([]);
      expect(await world.repository.findIdsWithLevelSlaRunningSince(PRODUCT, later, 1)).toEqual([ids[0]]);
      expect(await world.repository.findIdsWithLevelSlaRunningSince(PRODUCT, later, 10, ids[0])).toEqual([ids[1]]);
      expect(await world.repository.findIdsWithLevelSlaRunningSince('00000000-0000-7000-8000-0000000000ab', later, 10)).toEqual([]);
      expect(await world.repository.findIdsWithLevelSlaRunningSince('not-an-id', later, 10)).toEqual([]);
      expect(await inTenant(OTHER_TENANT_ID, () => world.repository.findIdsWithLevelSlaRunningSince(PRODUCT, later, 10))).toEqual([]);
    });

    it('returns None for an unknown id and for a value that is not an id, and finds any spelling of an id', async () => {
      const escalation = await saved(anEscalation());
      expect((await world.repository.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
      expect((await world.repository.findById('not-an-id')).isNone()).toBe(true);
      expect((await world.repository.findById(escalation.id.toUpperCase())).isSome()).toBe(true);
    });

    it('returns Err(ConcurrencyError) on a stale write and on a second creation of the same id', async () => {
      const escalation = anEscalation();
      expectOk(await world.repository.save(escalation));
      expectErr(await world.repository.save(Escalation.fromSnapshot({ ...escalation.toSnapshot(), version: 0 })), ConcurrencyError);
      const stale = (await world.repository.findById(escalation.id)).unwrap();
      const fresh = (await world.repository.findById(escalation.id)).unwrap();
      expectOk(fresh.take(ctxOf(SPECIALIST)));
      expectOk(await world.repository.save(fresh));
      expectOk(stale.addNote('late', ctxOf(SPECIALIST)));
      expectErr(await world.repository.save(stale), ConcurrencyError);
    });

    it('finds the escalations of a ticket, oldest first, and none of another ticket or tenant', async () => {
      const first = await saved(anEscalation());
      const second = await saved(anEscalation(TICKET, first.id));
      await saved(anEscalation(OTHER_TICKET));
      expect((await world.repository.findByTicket(TICKET)).map((e) => [e.id, e.windowKeyOf(TICKET)])).toEqual([
        [first.id, first.id],
        [second.id, first.id],
      ]);
      expect(await world.repository.findByTicket('not-an-id')).toEqual([]);
      expect(await inTenant(OTHER_TENANT_ID, () => world.repository.findByTicket(TICKET))).toEqual([]);
      expect((await inTenant(OTHER_TENANT_ID, () => world.repository.findById(first.id))).isNone()).toBe(true);
    });
  });

  describe('EscalationQueueReader contract', () => {
    it('pages the escalations at a team now, newest first, by state, after a cursor, asking one row more than the limit', async () => {
      const a = await saved(anEscalation());
      const b = await saved(anEscalation(OTHER_TICKET));
      const c = anEscalation(TICKET, a.id);
      expectOk(c.redirect(DEV, 'Code', ctxOf(SPECIALIST)));
      await saved(c);
      const taken = (await world.repository.findById(b.id)).unwrap();
      expectOk(taken.take(ctxOf(SPECIALIST)));
      await saved(taken);

      const page = await world.queue.page({ teamId: TECH.id, states: OPEN_ESCALATION_STATES, limit: 1, after: undefined });
      expect(page.map((row) => row.id)).toEqual([b.id, a.id]);
      expect(page[0]).toEqual({
        id: b.id, productId: PRODUCT, ticketIds: [OTHER_TICKET], ownerTeamId: HELP_DESK, state: 'IN_PROGRESS', teamId: TECH.id, level: 2, takerId: SPECIALIST, redirectCount: 0,
        openedAt: b.toSnapshot().openedAt, legStartedAt: b.toSnapshot().openedAt, levelSla: null,
      });
      expect((await world.queue.page({ teamId: TECH.id, states: OPEN_ESCALATION_STATES, limit: 5, after: b.id })).map((row) => row.id)).toEqual([a.id]);
      expect((await world.queue.page({ teamId: TECH.id, states: [EscalationState.PENDING], limit: 5, after: undefined })).map((row) => row.id)).toEqual([a.id]);
      expect((await world.queue.page({ teamId: DEV.id, states: OPEN_ESCALATION_STATES, limit: 5, after: undefined })).map((row) => [row.id, row.level, row.redirectCount])).toEqual([[c.id, 3, 1]]);
      expect(await inTenant(OTHER_TENANT_ID, () => world.queue.page({ teamId: TECH.id, states: OPEN_ESCALATION_STATES, limit: 5, after: undefined }))).toEqual([]);

      // Ids in any spelling of the same UUID read the same page; text that is no UUID reads nothing (never a fault).
      expect((await world.queue.page({ teamId: TECH.id.toUpperCase(), states: OPEN_ESCALATION_STATES, limit: 5, after: b.id.toUpperCase() })).map((row) => row.id)).toEqual([a.id]);
      expect(await world.queue.page({ teamId: 'not-a-uuid', states: OPEN_ESCALATION_STATES, limit: 5, after: undefined })).toEqual([]);
      expect(await world.queue.page({ teamId: TECH.id, states: OPEN_ESCALATION_STATES, limit: 5, after: 'not-a-uuid' })).toEqual([]);
    });

    // ADR-0056 §5: the open escalations of a help desk's tickets, those waiting for it first, then the others, the oldest first in each group.
    it('pages the open escalations of help desk tickets, awaiting information first, oldest first, after a cursor of either group', async () => {
      const [a, b, c, closed] = [anEscalation(), anEscalation(OTHER_TICKET), anEscalation(TICKET), anEscalation(OTHER_TICKET)];
      expectOk(b.take(ctxOf(SPECIALIST)));
      expectOk(b.requestInformation('Which card?', ctxOf(SPECIALIST)));
      expectOk(closed.returnToHelpDesk('Not ours', ctxOf(SPECIALIST)));
      for (const escalation of [a, b, c, closed]) await saved(escalation);
      const ids = (rows: readonly { readonly id: string }[]) => rows.map((row) => row.id);
      const page = (query: Partial<Parameters<typeof world.queue.helpDeskPage>[0]>) => world.queue.helpDeskPage({ ownerTeamIds: [HELP_DESK], ticketIds: undefined, limit: 5, after: undefined, ...query });

      expect(ids(await page({}))).toEqual([b.id, a.id, c.id]);
      expect(ids(await page({ limit: 1 }))).toEqual([b.id, a.id]);
      expect(ids(await page({ after: { awaiting: true, id: b.id } }))).toEqual([a.id, c.id]);
      expect(ids(await page({ after: { awaiting: false, id: a.id } }))).toEqual([c.id]);
      expect(ids(await page({ ticketIds: [TICKET] }))).toEqual([a.id, c.id]);
      expect(await page({ ticketIds: [] })).toEqual([]);
      expect(await page({ ownerTeamIds: [TECH.id] })).toEqual([]);
      expect(await inTenant(OTHER_TENANT_ID, () => page({}))).toEqual([]);
    });
  });
}
