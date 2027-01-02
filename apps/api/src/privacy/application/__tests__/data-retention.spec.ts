import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryDataRetentionStore } from '../../../../test/in-memory/in-memory-data-retention.store.js';
import { InMemoryPersonalDataRequestStore } from '../../../../test/in-memory/in-memory-personal-data-request.store.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { TicketCuts } from '../../domain/data-retention.js';
import { PersonalDataRequest } from '../../domain/personal-data-request.js';
import type { RequestKind } from '../../domain/personal-data-request.js';
import { DataRetentionReachGrewError, InvalidDataRetentionError } from '../../domain/privacy.errors.js';
import { ConfigureDataRetention, GetDataRetention, PreviewDataRetention } from '../data-retention.js';
import type { DataRetentionDeps } from '../data-retention.js';
import { heldBack } from '../held-back.js';
import type { FrozenContact } from '../ports/person-directory.js';
import { PrivacyPolicy } from '../privacy.policy.js';

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const IBUILDER = '019a0000-0000-7000-8000-0000000000a1';
const ANA = '019a0000-0000-7000-8000-0000000000c1';
const LUIS = '019a0000-0000-7000-8000-0000000000c2';
const ticketId = (n: number): string => `019a0000-0000-7000-8000-00000000010${n}`;
const NOW = new Date('2027-03-10T15:00:00.000Z');
const agent = (over: Partial<Extract<ActorRef, { type: 'AGENT' }>> = {}): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [], ...over });
const admin = agent({ tenantAdmin: true });
const officer = agent({ privacyOfficer: true });
const productAdmin = agent({ memberships: [{ productId: IBUILDER, role: 'PRODUCT_ADMIN' }] });
const supervisor = agent({ memberships: [{ productId: IBUILDER, role: 'SUPERVISOR' }] });
const TERMS = { ticketMonths: 24, auditMonths: 24, products: [] };

describe('how long the data is kept', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator());
  let store: InMemoryDataRetentionStore;
  let requests: InMemoryPersonalDataRequestStore;
  let asked: Array<{ cuts: TicketCuts; held: readonly string[] }>;
  let over: { tickets: number; discarded: number };
  let scheduler: InMemoryScheduler;
  let deps: DataRetentionDeps;
  let frozen: FrozenContact[];

  beforeEach(() => {
    store = new InMemoryDataRetentionStore();
    requests = new InMemoryPersonalDataRequestStore();
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    asked = [];
    frozen = [];
    over = { tickets: 7, discarded: 2 };
    deps = {
      retention: store,
      requests,
      policy: new PrivacyPolicy(),
      people: {
        frozen: ({ limit, after }) => {
          const from = after === undefined ? 0 : frozen.findIndex((it) => it === after) + 1;
          return Promise.resolve(frozen.slice(from, from + limit));
        },
        byEmail: (email) => Promise.resolve(email === 'luis@example.test' ? [{ contactId: LUIS, displayName: 'Luis', email, companyName: null }] : []),
        byIds: (contactIds) => Promise.resolve(contactIds.map((contactId) => ({ contactId, displayName: 'Ana', email: contactId === ANA ? 'ana@example.test' : 'luis@example.test', companyName: null }))),
      },
      personTickets: {
        openedBy: (contactIds) => Promise.resolve([...contactIds].sort().map((contactId) => ({ id: contactId === ANA ? ticketId(1) : ticketId(2), number: 'IBU-1', subject: null, openedAt: NOW, open: false }))),
        takenPartIn: ({ contactIds, addresses }) => Promise.resolve([...(contactIds.includes(ANA) ? [ticketId(3)] : []), ...(addresses.includes('ana@example.test') ? [ticketId(4)] : []), ...(addresses.includes('luis@example.test') ? [ticketId(5)] : [])].map((id) => ({ id, number: 'IBU-3' }))),
      },
      expired: {
        count: (cuts, held) => {
          asked.push({ cuts, held });
          return Promise.resolve(over);
        },
      },
      products: { exists: (productId) => Promise.resolve(productId === IBUILDER) },
      scheduler,
      unitOfWork: new InMemoryUnitOfWork(),
      contexts,
      clock: new FakeClock(NOW),
    };
  });

  const save = (command: Partial<Parameters<ConfigureDataRetention['execute']>[0]> = {}) =>
    new ConfigureDataRetention(deps).execute({ actor: admin, ...TERMS, expectedVersion: 0, confirmedTickets: 7, ...command });

  it('is read by who administers the organization or a product, and by the privacy officer', async () => {
    for (const actor of [admin, officer, productAdmin]) {
      expect((await new GetDataRetention(deps).execute({ actor })).unwrap()).toEqual({ ...TERMS, version: 0, configuredAt: null });
      expect((await new PreviewDataRetention(deps).execute({ actor, ...TERMS })).unwrap()).toEqual({ tickets: 7, discarded: 2 });
    }
    expect((await new GetDataRetention(deps).execute({ actor: supervisor })).unwrapErr()).toBeInstanceOf(InsufficientRoleError);
    expect((await new PreviewDataRetention(deps).execute({ actor: supervisor, ...TERMS })).unwrapErr()).toBeInstanceOf(InsufficientRoleError);
  });

  it('is saved only by who administers the organization', async () => {
    for (const actor of [officer, productAdmin, supervisor]) expect((await save({ actor })).unwrapErr()).toBeInstanceOf(InsufficientRoleError);
    expect((await save()).unwrap()).toEqual({ ...TERMS, version: 1, configuredAt: NOW });
    expect((await new GetDataRetention(deps).execute({ actor: admin })).unwrap()).toEqual({ ...TERMS, version: 1, configuredAt: NOW });
    expect(store.outbox.map(({ type }) => type)).toEqual(['privacy.retention-configured']);
  });

  it('starts deleting once it is saved, and not before', async () => {
    await new PreviewDataRetention(deps).execute({ actor: admin, ...TERMS });
    expect((await save({ confirmedTickets: 6 })).isErr()).toBe(true);
    expect(scheduler.tasks).toEqual([]);
    expect((await save()).isOk()).toBe(true);
    expect((await save({ expectedVersion: 1, ticketMonths: 12 })).isOk()).toBe(true);
    expect(scheduler.tasks).toMatchObject([{ type: 'privacy.apply-retention', payload: {}, runAt: NOW, dedupeKey: 'privacy.apply-retention' }]);
    expect((await save({ expectedVersion: 2, ticketMonths: 12 })).isOk()).toBe(true); // the same again
    expect(scheduler.tasks).toHaveLength(1);
  });

  it('counts with the periods asked, those of each product included', async () => {
    await new PreviewDataRetention(deps).execute({ actor: admin, ticketMonths: 12, auditMonths: 12, products: [{ productId: IBUILDER, ticketMonths: 6 }] });
    expect(asked).toEqual([
      { cuts: { solvedBefore: new Date('2026-03-10T15:00:00.000Z'), discardedBefore: new Date('2026-12-10T15:00:00.000Z'), products: [{ productId: IBUILDER, solvedBefore: new Date('2026-09-10T15:00:00.000Z') }] }, held: [] },
    ]);
  });

  it('refuses a period that cannot be, and a product that does not exist, before it counts', async () => {
    const unknown = [{ productId: ANA, ticketMonths: 6 }];
    for (const result of [await save({ auditMonths: 12 }), await new PreviewDataRetention(deps).execute({ actor: admin, ...TERMS, auditMonths: 12 })]) {
      expect(result.unwrapErr()).toMatchObject({ field: 'auditMonths' });
    }
    for (const result of [await save({ products: unknown }), await new PreviewDataRetention(deps).execute({ actor: admin, ...TERMS, products: unknown })]) {
      expect(result.unwrapErr()).toBeInstanceOf(InvalidDataRetentionError);
      expect(result.unwrapErr()).toMatchObject({ field: 'products' });
    }
    expect(asked).toEqual([]);
  });

  it('is not saved when more tickets are over than the ones confirmed', async () => {
    expect((await save({ confirmedTickets: 6 })).unwrapErr()).toBeInstanceOf(DataRetentionReachGrewError);
    expect((await new GetDataRetention(deps).execute({ actor: admin })).unwrap().configuredAt).toBeNull();
    expect((await save({ confirmedTickets: 8 })).isOk()).toBe(true); // some were opened again meanwhile
    expect(store.outbox[0]?.payload).toMatchObject({ tickets: 7 }); // what it reaches, not what was read on the screen
  });

  it('is not saved over what somebody else saved meanwhile', async () => {
    expect((await save({ auditMonths: 60, products: [{ productId: IBUILDER, ticketMonths: 60 }] })).isOk()).toBe(true);
    expect((await save()).unwrapErr()).toBeInstanceOf(ConcurrencyError);
    expect((await new GetDataRetention(deps).execute({ actor: admin })).unwrap().products).toHaveLength(1);
  });

  it('writes nothing when it was already like that', async () => {
    await save();
    expect((await save({ expectedVersion: 1 })).unwrap()).toEqual({ ...TERMS, version: 1, configuredAt: NOW });
    expect(store.outbox).toHaveLength(1);
  });

  describe('what no period reaches', () => {
    const open = async (kind: RequestKind, email: string, change: (request: PersonalDataRequest) => void = () => undefined) => {
      const ctx = contexts.create({ actor: officer });
      const request = PersonalDataRequest.open({ sequence: await requests.nextSequence(), kind, person: { name: null, email }, askedOn: '2027-03-08', identityCheck: 'OTHER', ticket: null }, ctx).unwrap();
      change(request);
      expect((await requests.save(request)).isOk()).toBe(true);
    };
    const ctx = () => contexts.create({ actor: officer });

    it('is what an officer kept, also once the request is closed', async () => {
      await open('ERASURE', 'nobody@example.test', (request) => {
        request.keep(ticketId(9), 'LEGAL_CLAIMS', ctx()).unwrap();
        request.reject('LEGAL_CLAIMS', ctx()).unwrap();
      });
      expect(await heldBack(deps)).toEqual({ tickets: [ticketId(9)], contacts: [] });
      await new PreviewDataRetention(deps).execute({ actor: admin, ...TERMS });
      expect(asked[0]?.held).toEqual([ticketId(9)]);
    });

    it.each(['ACCESS', 'ERASURE', 'RESTRICTION', 'RECTIFICATION'] as const)('is what belongs to somebody with an open request (%s), and the tickets they took part in', async (kind) => {
      await open(kind, 'nobody@example.test', (request) => void request.mark({ contactIds: [ANA], addresses: [] }, ctx()).unwrap());
      await open('OBJECTION', 'luis@example.test'); // nobody is marked in this kind: the address says who it is
      const held = await heldBack(deps);
      expect([...held.tickets].sort()).toEqual([ticketId(1), ticketId(2), ticketId(3), ticketId(4), ticketId(5)]);
      expect([...held.contacts].sort()).toEqual([ANA, LUIS]);
    });

    it('is what belongs to somebody whose data are frozen, without any request, and the tickets they took part in (ADR-0191 §5)', async () => {
      frozen = Array.from({ length: 101 }, (_, n) => ({ contactId: n === 100 ? ANA : LUIS, displayName: '', email: n === 100 ? 'ana@example.test' : 'luis@example.test', companyName: null, frozenAt: NOW }));
      const held = await heldBack(deps); // who is in the second page too
      expect([...held.tickets].sort()).toEqual([ticketId(1), ticketId(2), ticketId(3), ticketId(4), ticketId(5)]);
      expect([...held.contacts].sort()).toEqual([ANA, LUIS]);
    });

    it('is nothing of theirs once it is closed', async () => {
      await open('ACCESS', 'luis@example.test', (request) => {
        request.mark({ contactIds: [ANA], addresses: [] }, ctx()).unwrap();
        request.reject('WITHDRAWN', ctx()).unwrap();
      });
      expect(await heldBack(deps)).toEqual({ tickets: [], contacts: [] });
    });
  });
});
