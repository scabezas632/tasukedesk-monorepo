import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryPersonalDataRequestStore } from '../../../../test/in-memory/in-memory-personal-data-request.store.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { cutsOf } from '../../domain/data-retention.js';
import { ERASING_CONTEXTS } from '../../domain/erasure-run.js';
import type { ErasingContext } from '../../domain/erasure-run.js';
import { PersonalDataRequest } from '../../domain/personal-data-request.js';
import { EraseIdleContacts } from '../idle-contacts-erasing.js';
import type { IdleContact } from '../ports/idle-contacts.js';
import { PersonalDataHolders } from '../ports/personal-data-holder.js';
import type { ErasureTarget } from '../ports/personal-data-holder.js';

const NOW = new Date('2029-03-10T15:00:00.000Z');
const CUTS = cutsOf({ ticketMonths: 12, auditMonths: 24, products: [] }, NOW);
const contact = (n: number): IdleContact => ({ contactId: `019a0000-0000-7000-8000-0000000002${String(n).padStart(2, '0')}`, address: `c${n}@example.test`, lastActivityAt: new Date(Date.UTC(2027, 0, n)) });
const idOf = (n: number): string => contact(n).contactId;
const ctx = () => new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator()).create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '019a0000-0000-7000-8000-0000000000f1', tenantAdmin: true, memberships: [], teamIds: [] } });

/** ADR-0191 §6: a contact without tickets, 24 months after their last activity, with everything of theirs. */
describe('the contacts that did nothing for longer than their period', () => {
  let idle: IdleContact[];
  let withTickets: string[];
  let broken: Set<string>;
  let calls: Array<{ context: ErasingContext; target: ErasureTarget }>;
  let counted: Date[];
  let logger: FakeAppLogger;
  let requests: InMemoryPersonalDataRequestStore;
  let leaves: Set<string>;
  /** Who comes back while the run looks for the tickets of the page. */
  let back: string[];

  beforeEach(() => {
    idle = [1, 2, 3, 4, 5].map(contact);
    withTickets = [];
    broken = new Set();
    calls = [];
    counted = [];
    logger = new FakeAppLogger();
    requests = new InMemoryPersonalDataRequestStore();
    leaves = new Set();
    back = [];
  });

  const run = (batch = 2) => {
    const holders = new PersonalDataHolders();
    for (const context of ERASING_CONTEXTS) {
      holders.register({
        context,
        erase: (target) => {
          calls.push({ context, target });
          if (target.contactIds.some((id) => broken.has(`${context}:${id}`))) return Promise.reject(new TypeError('ana'));
          if (context === 'contacts') idle = idle.filter(({ contactId }) => !target.contactIds.includes(contactId));
          return Promise.resolve();
        },
        remaining: (target) => Promise.resolve(target.contactIds.filter((id) => leaves.has(`${context}:${id}`)).length),
      });
    }
    return new EraseIdleContacts({
      idle: {
        startCounting: (at) => Promise.resolve(void counted.push(at)),
        stillIdle: (ids, before) => Promise.resolve(idle.filter((it) => ids.includes(it.contactId) && it.lastActivityAt < before).map(({ contactId }) => contactId)),
        next: (before, limit, after) => Promise.resolve(idle.filter((it) => it.lastActivityAt < before && (after === undefined || it.lastActivityAt > after.lastActivityAt)).slice(0, limit)),
      },
      holders,
      requests,
      people: { byEmail: (email) => Promise.resolve(idle.filter(({ address }) => address === email).map(({ contactId }) => ({ contactId, email, displayName: '', companyName: null }))), byIds: () => Promise.resolve([]), frozen: () => Promise.resolve([]) },
      personTickets: {
        openedBy: () => Promise.resolve([]), takenPartIn: () => Promise.resolve([]),
        whoHasTickets: (people) => {
          idle = idle.map((it) => (back.includes(it.contactId) ? { ...it, lastActivityAt: NOW } : it));
          return Promise.resolve(people.map(({ contactId }) => contactId).filter((id) => withTickets.includes(id)));
        },
      },
      logger,
      batch,
    }).run({ cuts: CUTS, at: NOW, begun: [] });
  };
  const left = (): string[] => idle.map(({ contactId }) => contactId);

  it('lose everything in every context, a batch in each run, the longest idle first', async () => {
    expect(await run()).toEqual({ deleted: 2, more: true });
    const target = { contactIds: [idOf(1), idOf(2)], addresses: ['c1@example.test', 'c2@example.test'], erased: [], inCopy: [], texts: [], kept: [], at: NOW, idleBefore: CUTS.contactsBefore };
    expect(calls).toEqual(ERASING_CONTEXTS.map((context) => ({ context, target })));
    expect(counted).toEqual([NOW]); // who has no date starts to count
    expect(await run()).toEqual({ deleted: 2, more: true });
    expect(await run()).toEqual({ deleted: 1, more: false });
    expect(await run()).toEqual({ deleted: 0, more: false });
  });

  it('stay while they have a ticket or a request open, and never hide the ones behind them', async () => {
    withTickets = [idOf(1), idOf(2)];
    (await requests.save(PersonalDataRequest.open({ sequence: 1, kind: 'ACCESS', person: { name: null, email: 'c3@example.test' }, askedOn: '2029-03-08', identityCheck: null, ticket: null }, ctx()).unwrap())).unwrap();
    expect(await run()).toEqual({ deleted: 2, more: true });
    expect(left()).toEqual([1, 2, 3].map(idOf));
    expect(await run()).toEqual({ deleted: 0, more: false });
  });

  it('go one by one when something fails in a batch, so that only that one waits', async () => {
    broken.add(`knowledge:${idOf(2)}`);
    expect(await run(3)).toEqual({ deleted: 4, more: true });
    expect(left()).toEqual([idOf(2)]);
    expect(logger.errors).toEqual([{ event: 'retention_contact_failed', fields: { contactId: idOf(2), reason: 'TypeError' } }]);
  });

  it('keep everything when they come back before their turn', async () => {
    back = [idOf(2)];
    expect(await run()).toEqual({ deleted: 3, more: true });
    expect(left()).toEqual([2, 5].map(idOf));
    expect(calls.flatMap(({ target }) => target.contactIds)).not.toContain(idOf(2));
  });

  it('are told when nothing failed and something of them is left', async () => {
    leaves.add(`knowledge:${idOf(1)}`);
    expect(await run(3)).toEqual({ deleted: 4, more: true });
    expect(left()).toEqual([idOf(1)]);
    expect(logger.errors).toEqual([{ event: 'retention_contact_failed', fields: { contactId: idOf(1), reason: 'SOMETHING_LEFT' } }]);
  });

  it('never hide the ones behind them when they fail, however many days', async () => {
    withTickets = [idOf(3)];
    for (const n of [1, 2]) broken.add(`ticketing:${idOf(n)}`);
    expect(await run(3)).toEqual({ deleted: 2, more: false });
    expect(left()).toEqual([1, 2, 3].map(idOf));
  });

  it('wait for the next day when as many as a batch could not be erased: something is wrong for all', async () => {
    for (const n of [1, 2, 3]) broken.add(`ticketing:${idOf(n)}`);
    expect(await run(3)).toEqual({ deleted: 0, more: false });
    expect(calls).toHaveLength(4);
    expect(left()).toHaveLength(5);
  });
});
