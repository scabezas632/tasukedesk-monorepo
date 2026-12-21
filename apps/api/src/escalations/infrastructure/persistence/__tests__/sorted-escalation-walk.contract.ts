import { beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { decodeSortedCursor, encodeSortedCursor } from '../../../application/escalation-queue-cursor.js';
import { ESCALATION_SORTS, ESCALATION_STATE_ORDER } from '../../../application/ports/escalation-queue.reader.js';
import type { EscalationQueueReader, EscalationSort, EscalationSortDirection, SortedEscalationPage, SortedSource } from '../../../application/ports/escalation-queue.reader.js';
import type { EscalationOrderCopies } from '../../../application/ports/escalation-order-copies.js';
import { CLOSED_ESCALATION_STATES, Escalation, isOpenEscalationState, OPEN_ESCALATION_STATES } from '../../../domain/escalation.js';
import type { EscalationState } from '../../../domain/escalation.js';
import type { EscalationRepository } from '../../../domain/escalation.repository.js';
import { NO_LEVEL_SLA_DUE } from '../../../domain/level-sla.js';

type Store = EscalationRepository & EscalationQueueReader & EscalationOrderCopies;

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TEAMS = ['c2', 'c3', 'c4'].map((end) => `00000000-0000-7000-8000-0000000000${end}`);
const AGENTS = ['a001', 'a002', 'a003'].map((end) => `00000000-0000-7000-8000-00000000${end}`);
const EVERY_MINUTE = { businessMinutesBetween: (from: Date, to: Date) => (to.getTime() - from.getTime()) / 60_000, addBusinessMinutes: (from: Date, minutes: number) => new Date(from.getTime() + minutes * 60_000) };
/** Subjects that are equal without case or accents, repeated, empty and missing: every kind of tie. */
const SUBJECTS: ReadonlyArray<string | null> = ['Árbol', 'arbol', 'ARBOL', 'Beta', 'beta ', null, '', 'Zeta', 'álamo', 'Alamo', 'Ñandú', 'nandu', 'Gamma', 'Beta'];
const ALL_STATES = [...OPEN_ESCALATION_STATES, ...CLOSED_ESCALATION_STATES];

/** What the test knows of each escalation, apart from the store: enough to order them on its own. */
interface Known {
  readonly id: string;
  readonly state: EscalationState;
  readonly teamId: string;
  readonly holderId: string | null;
  readonly openedAt: number;
  readonly due: number;
  readonly closedAt: number;
  readonly rank: number | null;
  readonly subject: string | null;
  readonly openedBy: string;
  readonly ticketId: string;
}

const SOURCES: ReadonlyArray<[string, SortedSource]> = [
  ['the queue of some teams', { kind: 'queue', scope: { teamIds: TEAMS.slice(0, 2) }, holderId: undefined }],
  ['the queue of a product', { kind: 'queue', scope: { productId: PRODUCT }, holderId: undefined }],
  ['what an agent holds', { kind: 'queue', scope: { productId: PRODUCT }, holderId: AGENTS[1] }],
  ['a help desk', { kind: 'helpDesk', ownerTeamIds: [HELP_DESK], ticketIds: undefined, openedBy: undefined }],
  ['what an agent escalated', { kind: 'helpDesk', ownerTeamIds: [HELP_DESK], ticketIds: undefined, openedBy: AGENTS[0] }],
];

const reads = (source: SortedSource, row: Known): boolean =>
  source.kind === 'helpDesk'
    ? source.openedBy === undefined || row.openedBy === source.openedBy
    : ('productId' in source.scope || source.scope.teamIds.includes(row.teamId)) && (source.holderId === undefined || row.holderId === source.holderId);

/** The order of ADR-0161 §9 worked out apart from the store: by the column, no value last in both directions, then the default order of the list. */
function expectedOrder(rows: readonly Known[], kind: SortedSource['kind'], sort: EscalationSort, direction: EscalationSortDirection, teamOrder: readonly string[], holderOrder: readonly string[]): string[] {
  const collator = new Intl.Collator('es', { sensitivity: 'base' });
  const groupOf = (row: Known): number => (kind === 'queue' ? (isOpenEscalationState(row.state) ? 0 : 1) : row.state === 'AWAITING_INFORMATION' ? 0 : isOpenEscalationState(row.state) ? 1 : 2);
  const keyOf = (row: Known): number => (isOpenEscalationState(row.state) ? row.due : -row.closedAt);
  const byDefault = (a: Known, b: Known): number => groupOf(a) - groupOf(b) || keyOf(a) - keyOf(b) || (kind === 'helpDesk' && groupOf(a) < 2 ? 1 : -1) * a.id.localeCompare(b.id);
  const valueOf = (row: Known): number | string | null => {
    switch (sort) {
      case 'priority':
        return row.rank;
      case 'subject':
        return row.subject === '' ? null : row.subject;
      case 'due':
        return row.due >= NO_LEVEL_SLA_DUE.getTime() ? null : row.due;
      case 'state':
        return ESCALATION_STATE_ORDER.indexOf(row.state);
      case 'team':
        return teamOrder.indexOf(row.teamId);
      case 'assignee':
        return row.holderId === null ? null : holderOrder.indexOf(row.holderId);
      case 'opened':
        return row.openedAt;
    }
  };
  return [...rows]
    .sort((a, b) => {
      const [left, right] = [valueOf(a), valueOf(b)];
      if (left === null || right === null) return left === right ? byDefault(a, b) : left === null ? 1 : -1;
      const byValue = typeof left === 'string' ? collator.compare(left, String(right)) : left - Number(right);
      return byValue === 0 ? byDefault(a, b) : direction === 'asc' ? byValue : -byValue;
    })
    .map((row) => row.id);
}

/** ADR-0161 §9: every page of every sorted list, on data full of ties, through the real cursors: each escalation exactly once and in the order worked out apart. Run by both stores. */
export function sortedEscalationWalkContract(make: () => Promise<Store>): void {
  describe('the walk of a sorted list (ADR-0161 §9)', () => {
    let store: Store;
    let known: Known[];

    beforeAll(async () => {
      store = await make();
      known = [];
      const clock = new FakeClock(new Date('2026-12-21T08:00:00.000Z'));
      const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
      const ctx = (agentId: string) => contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] } }));
      for (const [index, subject] of SUBJECTS.entries()) {
        const teamId = TEAMS[index % 3] ?? '';
        const openedBy = AGENTS[index % 2] ?? '';
        const ticketId = `00000000-0000-7000-8000-0000000001${String(index).padStart(2, '0')}`;
        const escalation = expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId, windowKey: null, target: { id: teamId, productId: PRODUCT, level: 2 }, reason: 'Login fails', summary: 'Cannot log in' }, ctx(openedBy)));
        if (index % 4 !== 3) escalation.startLevelSla({ policyId: null, priority: 'HIGH', targets: { takeMinutes: 60 + (index % 3) * 30, resolveMinutes: 600 }, calendar: EVERY_MINUTE }, ctx(openedBy));
        const holderId = index % 3 === 0 ? null : (AGENTS[index % 3] ?? null);
        if (holderId === null) {
          if (index % 7 === 6) expectOk(escalation.returnToHelpDesk('Not ours', ctx(openedBy)));
        } else {
          expectOk(escalation.take(ctx(holderId)));
          if (index % 5 === 1) expectOk(escalation.requestInformation('Which one?', ctx(holderId)));
          if (index % 5 === 2) expectOk(escalation.resolve('Fixed', ctx(holderId)));
        }
        escalation.keepLevelSla(EVERY_MINUTE, ctx(openedBy));
        expectOk(await store.save(escalation));
        const rank = index % 6 === 5 ? null : index % 4;
        if (rank !== null) await store.writeFirstTicket(escalation.id, { ticketId, version: 1, priorityRank: rank, subject });
        const { state, openedAt, closure } = escalation.toSnapshot();
        known.push({ id: escalation.id, state, teamId, holderId, openedAt: openedAt.getTime(), due: escalation.levelSlaDueKey.getTime(), closedAt: closure?.at.getTime() ?? 0, rank, subject: rank === null ? null : subject, openedBy, ticketId });
        if (index % 2 === 0) clock.advance({ minutes: 1 }); // pairs opened at the same instant
      }
    });

    it('is on data with every state, so no group of a list goes untested', () => {
      expect([...new Set(known.map((row) => row.state))].sort()).toEqual([...ALL_STATES].sort());
    });

    const walk = async (page: Omit<SortedEscalationPage, 'after'>): Promise<string[]> => {
      const list = page.source.kind === 'queue' ? 'queue' : 'all';
      const seen: string[] = [];
      let cursor: string | undefined;
      for (let pages = 0; pages <= SUBJECTS.length; pages += 1) {
        const after = cursor === undefined ? undefined : decodeSortedCursor(list, page.sort, page.direction, cursor).unwrap();
        const rows = (await store.sortedPage({ ...page, after })) ?? [];
        seen.push(...rows.slice(0, page.limit).map((row) => row.id));
        const last = rows[page.limit - 1]?.order;
        if (rows.length <= page.limit || last === undefined) return seen;
        cursor = encodeSortedCursor(list, page.sort, page.direction, last);
        expect(Buffer.from(cursor, 'base64url').toString()).not.toMatch(/rbol|beta|zeta|lamo|and[uú]|gamma/i); // never a subject
      }
      throw new Error('the pages never ended');
    };

    describe.each(SOURCES)('%s', (_, source) => {
      it.each(ESCALATION_SORTS.flatMap((sort) => (['asc', 'desc'] as const).map((direction) => [sort, direction] as const)))('by %s, %s: every escalation once, in its order, whatever the size of the page', async (sort, direction) => {
        const rows = known.filter((row) => reads(source, row));
        const [teamOrder, holderOrder] = [[...TEAMS].reverse(), [...AGENTS].reverse()]; // as their names would order them, not by id
        const expected = expectedOrder(rows, source.kind, sort, direction, teamOrder, holderOrder);
        for (const limit of [1, 3, 100]) expect(await walk({ source, states: ALL_STATES, sort, direction, teamOrder, holderOrder, limit })).toEqual(expected);
      });
    });

    it('starts nowhere from an escalation the list does not read, of another team or another organization, and reads nothing of it', async () => {
      const [mine, theirs] = [known.find((row) => row.teamId === TEAMS[0]), known.find((row) => row.teamId === TEAMS[2])];
      if (mine === undefined || theirs === undefined) throw new Error('the seed has a row in each team');
      const from = (id: string) => ({ id, noValue: false, value: null, group: 0, tie: 0 });
      const base = { states: ALL_STATES, sort: 'subject', direction: 'asc', teamOrder: [], holderOrder: [], limit: 5 } as const;
      expect(await store.sortedPage({ ...base, source: { kind: 'queue', scope: { teamIds: [mine.teamId] }, holderId: undefined }, after: from(theirs.id) })).toBeUndefined();
      const whole = { kind: 'queue', scope: { productId: PRODUCT }, holderId: undefined } as const;
      await inTenant(OTHER_TENANT_ID, async () => {
        expect(await store.sortedPage({ ...base, source: whole, after: from(mine.id) })).toBeUndefined();
        expect(await store.sortedPage({ ...base, sort: 'opened', source: whole, after: undefined })).toEqual([]);
        expect(await store.sortedParties({ source: whole, states: ALL_STATES, field: 'team' })).toEqual([]);
        expect(await store.idsWithFirstTicket(mine.ticketId, 5)).toEqual([]);
        expect(await store.writeFirstTicket(mine.id, { ticketId: mine.ticketId, version: 99, priorityRank: 0, subject: 'Other' })).toBe(false);
      });
    });
  });
}
