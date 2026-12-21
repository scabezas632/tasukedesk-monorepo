import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { CustomFieldSortField, TicketColumnOrder, TicketListCriteria, TicketListRow } from '../../../application/ports/ticket-list.reader.js';
import { TicketAccessPolicy } from '../../../application/ticket-access.policy.js';
import type { SortDirection } from '../../../application/ticket-cursor.js';
import type { SlaClockSnapshot } from '../../../domain/sla-clock.js';
import { Ticket } from '../../../domain/ticket.js';
import type { TicketSnapshot } from '../../../domain/ticket.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import type { TicketSlaSnapshot } from '../../../domain/ticket-sla.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { ADA, CONTACT, GRACE, PRODUCT_A, PRODUCT_B, STATUS_NEW, STATUS_OPEN, TEAM_1 } from './ticket-list.reader.contract.js';
import type { TicketListReaderWorld } from './ticket-list.reader.contract.js';

const T0 = new Date('2026-06-01T12:00:00.000Z').getTime();
const STATUS_GONE = '00000000-0000-7000-8000-0000000000c3'; // a status no order lists
const STATUS_EMPTY = '00000000-0000-7000-8000-0000000000c4'; // a status listed that holds no ticket
const AGENT_3 = '00000000-0000-7000-8000-0000000000e3';
const FIELD = '00000000-0000-7000-8000-00000000f101';

const supervisor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT_A, role: 'SUPERVISOR' }], teamIds: [] };
const scope = new TicketAccessPolicy().listScopeOf(supervisor) ?? { wholeProductIds: [], memberProductIds: [], teamIds: [] };

const clock = (dueAt: Date | null): SlaClockSnapshot => ({ targetMinutes: 480, elapsedMinutes: 10, state: dueAt === null ? 'STOPPED' : 'RUNNING', since: new Date(T0), dueAt, breachedAt: null, metAt: dueAt === null ? new Date(T0) : null });
const dueIn = (minutes: number | null): TicketSlaSnapshot => ({ policyId: null, pausedForCustomerReply: false, firstResponse: clock(null), resolution: clock(minutes === null ? null : new Date(T0 + minutes * 60_000)), noticesSent: [], suspended: false, firstResponseSuspended: false });

/**
 * ADR-0161 §5, §9: the order by a column of the inbox, the contract both the in-memory and the Mongo list reader pass. Every order, in both directions: the tickets without a
 * value last in BOTH, a tie in the `triage` order whatever the direction, and a walk of pages two by two that sees every ticket once.
 */
export function ticketListColumnOrderContract(make: () => Promise<TicketListReaderWorld>): void {
  describe('the order by a column of the inbox (ADR-0161 §5, §9)', () => {
    let world: TicketListReaderWorld;
    let sequence = 0;
    const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    beforeEach(async () => {
      world = await make();
      await world.reset();
    });

    /** Stores a ticket of product A created (and last answered) `minutes` after T0; answers its id. */
    const seed = async (override: Partial<TicketSnapshot> & { minutes?: number; statusId?: string; statusCategory?: 'NEW' | 'OPEN' } = {}): Promise<string> => {
      sequence += 1;
      const { minutes = sequence, statusId, statusCategory, ...rest } = override;
      const opened = expectOk(
        Ticket.open(
          {
            number: expectOk(TicketNumber.of('IBU', sequence)),
            productId: PRODUCT_A,
            ownerTeamId: TEAM_1,
            statusId: STATUS_NEW,
            workflowVersion: 1,
            source: 'API',
            contactId: CONTACT,
            contact: { displayName: 'Jane Doe', email: 'jane.canary@acme.example.com', companyId: null },
            firstMessageId: ctx.nextId(),
            firstMessageBody: 'My invoice is wrong',
          },
          ctx,
        ),
      );
      const base = opened.toSnapshot();
      const state = statusId === undefined ? base.state : { type: 'PRODUCT' as const, statusId, statusCategory: statusCategory ?? 'NEW', workflowVersion: 1 };
      const snapshot: TicketSnapshot = { ...base, state, version: 0, createdAt: new Date(T0 + minutes * 60_000), lastMessageAt: new Date(T0 + minutes * 60_000), ...rest };
      expectOk(await world.tickets.save(Ticket.fromSnapshot(snapshot)));
      return snapshot.id;
    };

    const rowsOf = async (order: TicketColumnOrder, extra: Partial<TicketListCriteria> = {}): Promise<TicketListRow[]> => [...(await world.reader.page({ scope, limit: 50, columnOrder: order, ...extra }))];
    const idsOf = async (order: TicketColumnOrder, extra: Partial<TicketListCriteria> = {}): Promise<string[]> => (await rowsOf(order, extra)).map((row) => row.id);
    /** The pages of two, each from the last row of the one before (as the use case reads it again), until there are no more: what a client sees paging. */
    const walk = async (order: TicketColumnOrder, extra: Partial<TicketListCriteria> = {}): Promise<string[]> => {
      const seen: string[] = [];
      let after: TicketListRow | undefined;
      for (let pages = 0; pages < 40; pages += 1) {
        const rows = await rowsOf(order, { ...extra, limit: 2, ...(after === undefined ? {} : { columnAfter: after }) });
        seen.push(...rows.map((row) => row.id));
        if (rows.length < 2) return seen;
        after = rows[rows.length - 1];
      }
      throw new Error('The walk does not end');
    };
    /** Both ways of reading an order give the expected tickets in the expected order: one page, and pages of two. */
    const expectOrder = async (order: TicketColumnOrder, expected: readonly string[], extra: Partial<TicketListCriteria> = {}): Promise<void> => {
      expect(await idsOf(order, extra)).toEqual(expected);
      expect(await walk(order, extra)).toEqual(expected);
    };
    const both = async (build: (direction: SortDirection) => TicketColumnOrder, asc: readonly string[], desc: readonly string[], extra: Partial<TicketListCriteria> = {}): Promise<void> => {
      await expectOrder(build('asc'), asc, extra);
      await expectOrder(build('desc'), desc, extra);
    };

    it('orders by priority in either direction, the tickets of a priority in the order of triage whatever the direction', async () => {
      const normalLate = await seed({ minutes: 1 });
      const urgent = await seed({ minutes: 2, priority: 'URGENT' });
      const normalDue = await seed({ minutes: 3, sla: dueIn(100) }); // the nearest due instant first within a priority
      const low = await seed({ minutes: 4, priority: 'LOW' });
      const high = await seed({ minutes: 5, priority: 'HIGH' });
      await both((direction) => ({ by: 'priority', direction }), [urgent, high, normalDue, normalLate, low], [low, normalDue, normalLate, high, urgent]);
    });

    it('orders by status group by group, as the use case listed them: a ticket of a status not listed is not in the answer, and an empty group costs nothing', async () => {
      const [n1, o1, n2] = [await seed({ minutes: 1 }), await seed({ minutes: 2, statusId: STATUS_OPEN, statusCategory: 'OPEN' }), await seed({ minutes: 3 })];
      const o2 = await seed({ minutes: 4, statusId: STATUS_OPEN, statusCategory: 'OPEN', priority: 'URGENT' });
      await seed({ minutes: 5, statusId: STATUS_GONE, statusCategory: 'OPEN' });
      await expectOrder({ by: 'status', groups: [STATUS_EMPTY, STATUS_OPEN, STATUS_NEW] }, [o2, o1, n1, n2]);
      await expectOrder({ by: 'status', groups: [STATUS_NEW, STATUS_EMPTY, STATUS_OPEN] }, [n1, n2, o2, o1]);
      expect(await idsOf({ by: 'status', groups: [] })).toEqual([]);
    });

    it('orders by assignee group by group with nobody last in both directions; an agent not listed is not in the answer', async () => {
      const [a1, g1, nobody] = [await seed({ minutes: 1, assigneeId: ADA }), await seed({ minutes: 2, assigneeId: GRACE }), await seed({ minutes: 3 })];
      const a2 = await seed({ minutes: 4, assigneeId: ADA, priority: 'URGENT' });
      const g2 = await seed({ minutes: 5, assigneeId: GRACE });
      await seed({ minutes: 6, assigneeId: AGENT_3 });
      await expectOrder({ by: 'assignee', groups: [GRACE, ADA] }, [g1, g2, a2, a1, nobody]);
      await expectOrder({ by: 'assignee', groups: [ADA, GRACE] }, [a2, a1, g1, g2, nobody]);
      await expectOrder({ by: 'assignee', groups: [] }, [nobody]);
    });

    it('orders by subject without telling letter case or accents apart, and the tickets without one last in both directions', async () => {
      const [banana, alamoAccent, alamo, zeta] = [await seed({ minutes: 1, subject: 'banana' }), await seed({ minutes: 2, subject: 'Álamo' }), await seed({ minutes: 3, subject: 'alamo' }), await seed({ minutes: 4, subject: 'Zeta' })];
      const [none, noneUrgent] = [await seed({ minutes: 5, subject: null }), await seed({ minutes: 6, subject: null, priority: 'URGENT' })];
      // «Álamo» and «alamo» are the same text: they tie, and the tie goes on in the order of triage (the older activity first) in both directions
      await both((direction) => ({ by: 'subject', direction }), [alamoAccent, alamo, banana, zeta, noneUrgent, none], [zeta, banana, alamoAccent, alamo, noneUrgent, none]);
    });

    it('orders by the due instant of the SLA, the tickets without a running clock last in both directions, a tie in the order of triage', async () => {
      const [late, soon] = [await seed({ minutes: 1, sla: dueIn(300) }), await seed({ minutes: 2, sla: dueIn(100) })];
      const [none, noneUrgent] = [await seed({ minutes: 3 }), await seed({ minutes: 4, priority: 'URGENT' })];
      const soonUrgent = await seed({ minutes: 5, sla: dueIn(100), priority: 'URGENT' }); // the same instant as `soon`: the priority decides
      await both((direction) => ({ by: 'due', direction }), [soonUrgent, soon, late, noneUrgent, none], [late, soonUrgent, soon, noneUrgent, none]);
    });

    it('orders by the last message, a tie in the order of triage', async () => {
      const [newest, oldest, same] = [await seed({ minutes: 1, lastMessageAt: new Date(T0 + 50 * 60_000) }), await seed({ minutes: 2, lastMessageAt: new Date(T0 + 10 * 60_000) }), await seed({ minutes: 3, lastMessageAt: new Date(T0 + 30 * 60_000) })];
      const sameUrgent = await seed({ minutes: 4, lastMessageAt: new Date(T0 + 30 * 60_000), priority: 'URGENT' });
      await both((direction) => ({ by: 'lastMessage', direction }), [oldest, sameUrgent, same, newest], [newest, sameUrgent, same, oldest]);
    });

    it('keeps the scope in the query: a ticket of a product the agent does not see is never read, in any order', async () => {
      const seen = await seed({ minutes: 1, subject: 'a visible one' });
      await seed({ minutes: 2, subject: 'a hidden one', productId: PRODUCT_B });
      await expectOrder({ by: 'subject', direction: 'asc' }, [seen]);
      await expectOrder({ by: 'lastMessage', direction: 'desc' }, [seen]);
      await expectOrder({ by: 'priority', direction: 'asc' }, [seen]);
    });

    it('applies the filters of the list to every order', async () => {
      const newOne = await seed({ minutes: 1, subject: 'b' });
      await seed({ minutes: 2, subject: 'a', statusId: STATUS_OPEN, statusCategory: 'OPEN' });
      const newTwo = await seed({ minutes: 3, subject: 'c' });
      await expectOrder({ by: 'subject', direction: 'asc' }, [newOne, newTwo], { statusCategories: ['NEW'] });
      await expectOrder({ by: 'subject', direction: 'desc' }, [newTwo, newOne], { statusIds: [STATUS_NEW] });
    });

    describe('by a custom field (ADR-0161 §9)', () => {
      const field = (type: CustomFieldSortField['type'], options: readonly string[] = []): CustomFieldSortField => ({ fieldId: FIELD, type, options });
      const valueOf = (type: CustomFieldSortField['type'], data: string | number | boolean | string[]) => ({ fieldId: FIELD, key: 'f', type, fill: 'MANUAL' as const, value: data });
      const withValue = (type: CustomFieldSortField['type'], data: string | number | boolean | string[], extra: Partial<TicketSnapshot> & { minutes: number }) => seed({ customFields: [valueOf(type, data)], ...extra });
      const byField = (f: CustomFieldSortField) => (direction: SortDirection): TicketColumnOrder => ({ by: 'customField', direction, field: f });
      const more: Partial<TicketListCriteria> = { customFieldColumns: [FIELD] }; // the rows carry the value, as the use case asks to read the last row again

      it('orders a NUMBER by its value, the tickets without one last in both directions, a tie in the order of triage', async () => {
        const [ten, small, none] = [await withValue('NUMBER', 10, { minutes: 1 }), await withValue('NUMBER', 2.5, { minutes: 2 }), await seed({ minutes: 3 })];
        const tenUrgent = await withValue('NUMBER', 10, { minutes: 4, priority: 'URGENT' });
        await both(byField(field('NUMBER')), [small, tenUrgent, ten, none], [tenUrgent, ten, small, none], more);
      });

      it('orders a TEXT without telling letter case or accents apart, a ticket without one last', async () => {
        const beta = await withValue('TEXT', 'beta', { minutes: 1 });
        const [alefAccent, alef] = [await withValue('TEXT', 'Álef', { minutes: 2 }), await withValue('TEXT', 'alef', { minutes: 3 })];
        const none = await seed({ minutes: 5 });
        await both(byField(field('TEXT')), [alefAccent, alef, beta, none], [beta, alefAccent, alef, none], more);
      });

      it('orders a DATE by the day', async () => {
        const [march, january, none] = [await withValue('DATE', '2026-03-01', { minutes: 1 }), await withValue('DATE', '2026-01-15', { minutes: 2 }), await seed({ minutes: 3 })];
        await both(byField(field('DATE')), [january, march, none], [march, january, none], more);
      });

      it('orders a CHECKBOX no, then yes', async () => {
        const [no, yes, none] = [await withValue('CHECKBOX', false, { minutes: 1 }), await withValue('CHECKBOX', true, { minutes: 2 }), await seed({ minutes: 3 })];
        await both(byField(field('CHECKBOX')), [no, yes, none], [yes, no, none], more);
      });

      it('orders a SELECT by the place of its option in the list, an option no longer in it after the listed ones', async () => {
        const options = ['low', 'mid', 'high'];
        const [high, low, gone, none] = [await withValue('SELECT', 'high', { minutes: 1 }), await withValue('SELECT', 'low', { minutes: 2 }), await withValue('SELECT', 'gone', { minutes: 3 }), await seed({ minutes: 4 })];
        await both(byField(field('SELECT', options)), [low, high, gone, none], [gone, high, low, none], more);
      });

      it('orders a MULTI_SELECT by its first option in the list, an empty list being no value', async () => {
        const options = ['a', 'b', 'c'];
        const [cb, ac, empty, gone, none] = [
          await withValue('MULTI_SELECT', ['c', 'b'], { minutes: 1 }),
          await withValue('MULTI_SELECT', ['a', 'c'], { minutes: 2 }),
          await withValue('MULTI_SELECT', [], { minutes: 3 }),
          await withValue('MULTI_SELECT', ['gone'], { minutes: 4 }),
          await seed({ minutes: 5 }),
        ];
        await both(byField(field('MULTI_SELECT', options)), [ac, cb, gone, empty, none], [gone, cb, ac, empty, none], more);
      });

      it('orders a FILE by whether it has files: the tickets with files together, the ones without last in both directions', async () => {
        const [one, none, two] = [await withValue('FILE', ['x'], { minutes: 1 }), await seed({ minutes: 3 }), await withValue('FILE', ['y', 'z'], { minutes: 4 })];
        const empty = await withValue('FILE', [], { minutes: 2 });
        await both(byField(field('FILE')), [one, two, empty, none], [one, two, empty, none], more);
      });
    });
  });
}
