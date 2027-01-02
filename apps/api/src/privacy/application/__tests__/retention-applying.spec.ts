import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryDataRetentionStore } from '../../../../test/in-memory/in-memory-data-retention.store.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryPersonalDataRequestStore } from '../../../../test/in-memory/in-memory-personal-data-request.store.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { cutsOf } from '../../domain/data-retention.js';
import type { TicketCuts } from '../../domain/data-retention.js';
import { ERASING_CONTEXTS } from '../../domain/erasure-run.js';
import type { ErasingContext } from '../../domain/erasure-run.js';
import { PersonalDataRequest } from '../../domain/personal-data-request.js';
import { PersonalDataHolders } from '../ports/personal-data-holder.js';
import type { ErasureTarget } from '../ports/personal-data-holder.js';
import { ApplyRetention } from '../retention-applying.js';
import type { RetentionStep, RetentionStepInput } from '../retention-applying.js';
import { EraseExpiredTickets } from '../expired-tickets-erasing.js';

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const ANA = '019a0000-0000-7000-8000-0000000000c1';
const ticketId = (n: number): string => `019a0000-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`;
const NOW = new Date('2027-03-10T15:00:00.000Z');
const TOMORROW = new Date('2027-03-11T15:00:00.000Z');
const TERMS = { ticketMonths: 12, auditMonths: 24, products: [] };
const contexts = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: true, memberships: [], teamIds: [] } });

describe('what is deleted every day because its period is over', () => {
  let store: InMemoryDataRetentionStore;
  let events: InMemoryEventRecorder;
  let logger: FakeAppLogger;
  let asked: RetentionStepInput[];

  beforeEach(async () => {
    store = new InMemoryDataRetentionStore();
    events = new InMemoryEventRecorder();
    logger = new FakeAppLogger();
    asked = [];
    const retention = await store.current();
    retention.configure(TERMS, 0, ctx()).unwrap();
    (await store.save(retention)).unwrap();
  });

  const step = (kind: RetentionStep['kind'], run: RetentionStep['run']): RetentionStep => ({ kind, run: (input) => (asked.push(input), run(input)) });
  const apply = (steps: readonly RetentionStep[], begun: readonly string[] = []) => new ApplyRetention({ retention: store, steps, events, contexts, logger }).execute({ tenantId: TEST_TENANT_ID, begun });

  it('takes the periods saved now, tells how many were deleted and comes back the next day', async () => {
    const steps = [step('TICKETS', () => Promise.resolve({ deleted: 3, more: false })), step('AUDIT', () => Promise.resolve({ deleted: 0, more: false }))];
    expect(await apply(steps, [ticketId(1)])).toEqual({ begun: [], runAt: TOMORROW });
    expect(asked).toEqual([{ cuts: cutsOf(TERMS, NOW), at: NOW, begun: [ticketId(1)] }, { cuts: cutsOf(TERMS, NOW), at: NOW, begun: [] }]);
    expect(events.events.map(({ type, payload, actor, productId }) => ({ type, payload, actor: actor.type, productId }))).toEqual([{ type: 'privacy.retention-applied', payload: { kind: 'TICKETS', deleted: 3 }, actor: 'SYSTEM', productId: null }]);
    expect(logger.infos).toEqual([{ event: 'retention_applied', fields: { kind: 'TICKETS', deleted: 3 } }]);
  });

  it('comes back at once while there is more, with what was left begun', async () => {
    expect(await apply([step('TICKETS', () => Promise.resolve({ deleted: 0, more: true, begun: [ticketId(2)] })), step('AUDIT', () => Promise.resolve({ deleted: 9, more: false }))])).toEqual({ begun: [ticketId(2)], runAt: NOW });
    expect(asked).toHaveLength(1); // the next kind waits for it: a contact stays while they have a ticket
    expect(await apply([step('TICKETS', () => Promise.resolve({ deleted: 0, more: false })), step('AUDIT', () => Promise.resolve({ deleted: 9, more: true }))])).toEqual({ begun: [], runAt: NOW });
  });

  it('goes on with the others when one fails, and tries that one again the next day from where it was', async () => {
    const broken = step('TICKETS', () => Promise.reject(new Error('ana@example.test')));
    expect(await apply([broken, step('AUDIT', () => Promise.resolve({ deleted: 9, more: false }))], [ticketId(1)])).toEqual({ begun: [ticketId(1)], runAt: TOMORROW });
    expect(events.events.map(({ payload }) => payload)).toEqual([{ kind: 'AUDIT', deleted: 9 }]);
    expect(logger.errors).toEqual([{ event: 'retention_step_failed', fields: { kind: 'TICKETS', reason: 'Error' } }]); // never its message, which could name somebody
  });

  it('tells it again when it could not be written down that something was deleted', async () => {
    const tickets = step('TICKETS', () => Promise.resolve({ deleted: 1, more: true, begun: [ticketId(2)] }));
    const record = events.record.bind(events);
    events.record = () => Promise.reject(new Error('down'));
    expect(await apply([tickets], [ticketId(1)])).toEqual({ begun: [ticketId(1)], runAt: TOMORROW }); // the one erased goes again, and erasing it twice changes nothing
    events.record = record;
    expect(await apply([tickets], [ticketId(1)])).toEqual({ begun: [ticketId(2)], runAt: NOW });
    expect(events.events.map(({ payload }) => payload)).toEqual([{ kind: 'TICKETS', deleted: 1 }]);
  });

  it('deletes nothing while nobody saved the periods', async () => {
    store = new InMemoryDataRetentionStore();
    expect(await apply([step('TICKETS', () => Promise.resolve({ deleted: 3, more: true }))], [ticketId(1)])).toEqual({ begun: [ticketId(1)], runAt: TOMORROW });
    expect(asked).toEqual([]);
  });

  describe('the tickets', () => {
    let over: string[];
    let erased: string[];
    let calls: Array<{ context: ErasingContext; target: ErasureTarget }>;
    let left: Map<string, number>;
    let broken: Set<string>;
    let requests: InMemoryPersonalDataRequestStore;
    let onErase: () => Promise<void>;
    let frozen: string[];
    let walks: number;

    beforeEach(() => {
      onErase = () => Promise.resolve();
      frozen = [];
      walks = 0;
      over = [1, 2, 3, 4, 5].map(ticketId);
      erased = [];
      calls = [];
      left = new Map();
      broken = new Set();
      requests = new InMemoryPersonalDataRequestStore();
    });

    const run = (begun: readonly string[] = [], batch = 3) => {
      const holders = new PersonalDataHolders();
      for (const context of ERASING_CONTEXTS) {
        holders.register({
          context,
          erase: async (target) => {
            await onErase();
            const name = `${context}:${target.erased[0]}`;
            calls.push({ context, target });
            if (broken.has(name)) throw new TypeError('ana');
            if (context === 'ticketing' && !left.has(name)) erased.push(...target.erased);
          },
          remaining: ({ erased }) => Promise.resolve(left.get(`${context}:${erased[0]}`) ?? 0),
        });
      }
      const expired = {
        next: (_: TicketCuts, held: readonly string[], limit: number) => Promise.resolve(over.filter((id) => !held.includes(id) && !erased.includes(id)).slice(0, limit)),
        stillDue: (ids: readonly string[], _: TicketCuts, held: readonly string[]) => Promise.resolve(ids.filter((id) => over.includes(id) && !held.includes(id))),
      };
      const people = { byEmail: () => Promise.resolve([]), byIds: () => Promise.resolve([]), frozen: () => Promise.resolve(frozen.map((contactId) => ({ contactId, displayName: 'Ana', email: 'ana@example.test', companyName: null, frozenAt: NOW }))) };
      const personTickets = {
        openedBy: () => Promise.resolve([]),
        takenPartIn: ({ contactIds }: { readonly contactIds: readonly string[] }) => ((walks += 1), Promise.resolve(contactIds.includes(ANA) ? [{ id: ticketId(2), number: 'IBU-2' }] : [])),
      };
      return new EraseExpiredTickets({ expired, holders, requests, people, personTickets, logger, batch }).run({ cuts: cutsOf(TERMS, NOW), at: NOW, begun });
    };

    it('are chosen first and erased in the next run, so that one cut short knows what it had begun', async () => {
      expect(await run()).toEqual({ deleted: 0, more: true, begun: [1, 2, 3].map(ticketId) });
      expect(calls).toEqual([]);
    });

    it('lose the same as when somebody asks for it, in every context, and only while their period is over', async () => {
      expect(await run([ticketId(1)], 1)).toMatchObject({ deleted: 1 });
      const target = { contactIds: [], addresses: [], erased: [ticketId(1)], inCopy: [], texts: [], kept: [], at: NOW, over: cutsOf(TERMS, NOW).tickets };
      expect(calls).toEqual(ERASING_CONTEXTS.map((context) => ({ context, target })));
    });

    it('end the day when there are no more', async () => {
      over = [ticketId(1)];
      const first = await run();
      over = []; // it was solved again meanwhile: it is left alone
      expect(first).toEqual({ deleted: 0, more: true, begun: [ticketId(1)] });
      expect(await run(first.begun)).toEqual({ deleted: 0, more: false, begun: [] });
      expect(calls).toEqual([]);
    });

    it('wait for the next turn when something of them is left, and the others go on', async () => {
      left.set(`ticketing:${ticketId(1)}`, 1);
      broken.add(`escalations:${ticketId(2)}`);
      expect(await run([1, 2, 3].map(ticketId))).toEqual({ deleted: 1, more: true, begun: [1, 2, 4].map(ticketId) });
      expect(calls.filter(({ target }) => target.erased[0] === ticketId(1)).map(({ context }) => context)).toEqual(['ticketing']); // nothing else is touched while the ticket is not erased
      expect(logger.errors).toEqual([
        { event: 'retention_ticket_failed', fields: { ticketId: ticketId(1), reason: 'SOMETHING_LEFT' } },
        { event: 'retention_ticket_failed', fields: { ticketId: ticketId(2), reason: 'TypeError' } },
      ]);
    });

    it('wait for the next day when none of them could be erased', async () => {
      for (const n of [1, 2, 3]) broken.add(`ticketing:${ticketId(n)}`);
      expect(await run([1, 2, 3].map(ticketId))).toEqual({ deleted: 0, more: false, begun: [1, 2, 3].map(ticketId) });
    });

    it('never hide the ones behind them, however many days one of them fails', async () => {
      over = [ticketId(1)];
      broken.add(`ticketing:${ticketId(1)}`);
      expect(await run([ticketId(1)])).toEqual({ deleted: 0, more: false, begun: [ticketId(1)] });
      over = [1, 2, 3].map(ticketId); // the next day two more are over
      expect(await run([ticketId(1)])).toEqual({ deleted: 0, more: true, begun: [1, 2, 3].map(ticketId) });
      expect(await run([1, 2, 3].map(ticketId))).toEqual({ deleted: 2, more: false, begun: [ticketId(1)] });
    });

    it('are left alone when an officer kept them, also after they had been chosen', async () => {
      const request = PersonalDataRequest.open({ sequence: 1, kind: 'ERASURE', person: { name: null, email: 'ana@example.test' }, askedOn: '2027-03-08', identityCheck: null, ticket: null }, ctx()).unwrap();
      request.keep(ticketId(1), 'LEGAL_CLAIMS', ctx()).unwrap();
      (await requests.save(request)).unwrap();
      expect(await run([ticketId(1)], 2)).toEqual({ deleted: 0, more: true, begun: [2, 3].map(ticketId) });
      expect(calls).toEqual([]);
    });

    it('are left alone when an officer keeps them while the ones before are erased', async () => {
      const request = PersonalDataRequest.open({ sequence: 1, kind: 'ERASURE', person: { name: null, email: 'ana@example.test' }, askedOn: '2027-03-08', identityCheck: null, ticket: null }, ctx()).unwrap();
      onErase = async () => {
        onErase = () => Promise.resolve();
        request.keep(ticketId(2), 'LEGAL_CLAIMS', ctx()).unwrap();
        (await requests.save(request)).unwrap();
      };
      expect(await run([1, 2, 3].map(ticketId))).toMatchObject({ deleted: 2 });
      expect(erased).toEqual([1, 3].map(ticketId));
    });

    it('are left alone when the data of somebody who took part in them are frozen while the ones before are erased', async () => {
      onErase = () => ((frozen = [ANA]), Promise.resolve());
      expect(await run([1, 2, 3].map(ticketId))).toMatchObject({ deleted: 2 });
      expect(erased).toEqual([1, 3].map(ticketId));
      expect(walks).toBe(1); // it walks the messages of the organization: only when who is held back changed
    });
  });
});
