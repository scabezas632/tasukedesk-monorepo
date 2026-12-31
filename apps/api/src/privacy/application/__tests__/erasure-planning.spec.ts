import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryPersonalDataRequestStore } from '../../../../test/in-memory/in-memory-personal-data-request.store.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None } from '../../../shared/kernel/result.js';
import {
  PersonalDataNotAllowedError,
  PersonalDataRequestClosedError,
  PersonalDataRequestNotErasureError,
  PersonalDataRequestNotFoundError,
} from '../../domain/privacy.errors.js';
import type { PersonMarks } from '../../domain/erasure-plan.js';
import type { RequestKind } from '../../domain/personal-data-request.js';
import { KeepTicket, MarkPerson, StopKeepingTicket } from '../erasure-planning.js';
import type { ErasurePlanningDeps } from '../erasure-planning.js';
import { PreviewErasure } from '../erasure-preview.js';
import { FindPerson } from '../person-search.js';
import type { PersonSearchDeps } from '../person-search.js';
import { ExternalCopySources } from '../ports/external-copies.js';
import type { ExternalCopy, ExternalCopySource } from '../ports/external-copies.js';
import type { KnownContact, PersonDirectory } from '../ports/person-directory.js';
import type { PersonTicket, PersonTickets } from '../ports/person-tickets.js';
import { OpenPersonalDataRequest, RejectPersonalDataRequest } from '../personal-data-request-writing.js';
import { PrivacyPolicy } from '../privacy.policy.js';

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const UNKNOWN = '019a0000-0000-7000-8000-0000000000e1';
const officer: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [], privacyOfficer: true };
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: true, memberships: [], teamIds: [] };

const ANA: KnownContact = { contactId: '019a0000-0000-7000-8000-0000000000c1', displayName: 'Ana Rojas', email: 'ana@example.test', companyName: 'Acme' };
const ANA_AT_HOME: KnownContact = { contactId: '019a0000-0000-7000-8000-0000000000c2', displayName: 'Ana María Rojas', email: 'anita@home.test', companyName: null };
const EVA: KnownContact = { contactId: '019a0000-0000-7000-8000-0000000000c3', displayName: 'Eva Soto', email: 'eva@example.test', companyName: 'Acme' };
const PEOPLE = [ANA, ANA_AT_HOME, EVA];

const ticket = (n: number, over: Partial<PersonTicket> = {}): PersonTicket => ({ id: `019a0000-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`, number: `IBU-${n}`, subject: `Subject ${n}`, openedAt: new Date(`2027-01-0${n}T10:00:00.000Z`), open: false, ...over });
const [SOLVED, STILL_OPEN, AT_HOME, OF_EVA] = [ticket(1), ticket(2, { open: true }), ticket(3), ticket(4)];

/** Ana opened two tickets and wrote in one of Eva's; her other contact opened one. */
class FakePersonTickets implements PersonTickets {
  private readonly opened = new Map([[ANA.contactId, [SOLVED, STILL_OPEN]], [ANA_AT_HOME.contactId, [AT_HOME]], [EVA.contactId, [OF_EVA]]]);
  readonly inCopy = new Map([['ana@example.test', [OF_EVA]], ['copy.only@example.test', [OF_EVA, AT_HOME]]]);

  countOf(contactIds: readonly string[]) {
    return Promise.resolve(new Map(contactIds.flatMap((id) => (this.opened.has(id) ? [[id, this.opened.get(id)!.length] as const] : []))));
  }
  openedBy(contactIds: readonly string[]) {
    return Promise.resolve(contactIds.flatMap((id) => this.opened.get(id) ?? []));
  }
  takenPartIn({ addresses }: PersonMarks, except: readonly string[]) {
    const others = new Map(addresses.flatMap((address) => this.inCopy.get(address) ?? []).map((t) => [t.id, { id: t.id, number: t.number }]));
    return Promise.resolve([...others.values()].filter((t) => !except.includes(t.id)));
  }
  contentOf(ticketIds: readonly string[]) {
    return Promise.resolve({ messages: ticketIds.length * 3, files: ticketIds.length });
  }
}
class FakeCopies implements ExternalCopySource {
  constructor(
    readonly destination: 'SLACK' | 'LINEAR',
    private readonly copies: readonly ExternalCopy[],
  ) {}
  copiesOf(ticketIds: readonly string[]) {
    return Promise.resolve(this.copies.filter(({ ticketId }) => ticketIds.includes(ticketId)));
  }
}
const people: PersonDirectory = {
  byEmail: (email) => Promise.resolve(PEOPLE.filter((p) => p.email === email)),
  byName: (name, limit) => Promise.resolve(PEOPLE.filter((p) => name.toLowerCase().split(' ').every((word) => p.displayName.toLowerCase().includes(word))).slice(0, limit)),
  byIds: (ids) => Promise.resolve(PEOPLE.filter((p) => ids.includes(p.contactId))),
};

describe('who the person is and what an erasure would take (ADR-0191 §1, §4)', () => {
  let store: InMemoryPersonalDataRequestStore;
  let writing: ErasurePlanningDeps;
  let searching: PersonSearchDeps;

  beforeEach(() => {
    store = new InMemoryPersonalDataRequestStore();
    const external = new ExternalCopySources();
    external.register(new FakeCopies('LINEAR', [{ ticketId: STILL_OPEN.id }]));
    external.register(new FakeCopies('SLACK', [SOLVED.id, OF_EVA.id, UNKNOWN].map((ticketId) => ({ ticketId }))));
    const personTickets = new FakePersonTickets();
    searching = { requests: store, policy: new PrivacyPolicy(), people, personTickets };
    writing = {
      ...searching,
      requests: store,
      external,
      tickets: { findByNumber: () => Promise.resolve(None) },
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(new FakeClock(new Date('2027-03-10T15:00:00.000Z')), new FakeIdGenerator()),
      scheduler: new InMemoryScheduler(new FakeIdGenerator()),
    };
  });

  const open = async (kind: RequestKind = 'ERASURE', person: { readonly name?: string; readonly email: string } = { name: 'Ana Rojas', email: 'ana@example.test' }) =>
    (await new OpenPersonalDataRequest(writing).execute({ actor: officer, kind, askedOn: '2027-03-08', ...person })).unwrap().requestId;
  const find = (requestId: string, text?: string, actor = officer) => new FindPerson(searching).execute({ actor, requestId, text });
  const mark = (requestId: string, marks: { readonly contactIds?: readonly string[]; readonly copyAddresses?: readonly string[] }, actor = officer) =>
    new MarkPerson(writing).execute({ actor, requestId, contactIds: [], copyAddresses: [], ...marks });
  const keep = (requestId: string, ticketId: string, actor = officer) => new KeepTicket(writing).execute({ actor, requestId, ticketId, reason: 'LEGAL_DUTY' });
  const stopKeeping = (requestId: string, ticketId: string, actor = officer) => new StopKeepingTicket(writing).execute({ actor, requestId, ticketId });
  const preview = (requestId: string, actor = officer) => new PreviewErasure(writing).execute({ actor, requestId });

  it('is closed to whoever is not the officer', async () => {
    const id = await open();
    const refused = [await find(id, undefined, admin), await mark(id, { contactIds: [ANA.contactId] }, admin), await keep(id, SOLVED.id, admin), await stopKeeping(id, SOLVED.id, admin), await preview(id, admin)];
    for (const result of refused) expect(result.unwrapErr()).toBeInstanceOf(PersonalDataNotAllowedError);
    expect(store.outbox).toHaveLength(1);
  });

  it('finds them by the address and the name they gave, with how many tickets each contact opened, the exact address first', async () => {
    const found = (await find(await open())).unwrap();
    expect(found).toEqual({ contacts: [{ ...ANA, tickets: 2 }, { ...ANA_AT_HOME, tickets: 1 }], more: false, copy: { address: 'ana@example.test', tickets: 1 } });
  });

  it('finds them by another name or another address too, one that is only in copy included', async () => {
    const id = await open('ACCESS'); // whatever they ask, they have to be found
    expect((await find(id, ' Soto ')).unwrap()).toEqual({ contacts: [{ ...EVA, tickets: 1 }], more: false, copy: null });
    expect((await find(id, ' Copy.Only@example.test ')).unwrap()).toEqual({ contacts: [], more: false, copy: { address: 'copy.only@example.test', tickets: 2 } });
    expect((await find(id, 'nobody@example.test')).unwrap()).toEqual({ contacts: [], more: false, copy: null });
  });

  it('says that there are more when a name finds too many', async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ ...EVA, contactId: `019a0000-0000-7000-8000-000000002${String(i).padStart(3, '0')}` }));
    searching = { ...searching, people: { ...people, byName: (_, limit) => Promise.resolve(many.slice(0, limit)) } };
    const found = (await find(await open(), 'Eva')).unwrap();
    expect([found.contacts.length, found.more]).toEqual([50, true]);
  });

  it('marks the contacts that exist, and refuses one that does not', async () => {
    const id = await open();
    expect((await mark(id, { contactIds: [ANA.contactId.toUpperCase(), ANA_AT_HOME.contactId], copyAddresses: ['copy.only@example.test'] })).isOk()).toBe(true);
    expect((await store.findById(id)).unwrap().toSnapshot().erasure).toMatchObject({ contactIds: [ANA.contactId, ANA_AT_HOME.contactId], addresses: ['copy.only@example.test'] });
    for (const contactId of [UNKNOWN, 'not-an-id']) expect((await mark(id, { contactIds: [contactId] })).unwrapErr()).toMatchObject({ code: 'INVALID_PERSONAL_DATA_REQUEST', field: 'contactIds' });
  });

  it('says what would be erased: the tickets, what they hold, the copies outside, and what blocks it', async () => {
    const id = await open();
    await mark(id, { contactIds: [ANA.contactId, ANA_AT_HOME.contactId], copyAddresses: ['copy.only@example.test'] });
    expect((await preview(id)).unwrap()).toEqual({
      contacts: [ANA, ANA_AT_HOME],
      copyAddresses: ['copy.only@example.test'],
      tickets: [
        { ...AT_HOME, kept: null },
        { ...STILL_OPEN, kept: null },
        { ...SOLVED, kept: null },
      ],
      inCopy: [{ id: OF_EVA.id, number: 'IBU-4' }],
      counts: { tickets: 3, messages: 9, files: 3 },
      external: [{ destination: 'SLACK', copies: 2 }, { destination: 'LINEAR', copies: 1 }],
      blocked: true, // IBU-2 is still open
    });
  });

  it('leaves out of the counts what is kept, but an open ticket blocks it all the same', async () => {
    const id = await open();
    await mark(id, { contactIds: [ANA.contactId] });
    expect((await keep(id, SOLVED.id)).isOk()).toBe(true);
    const left = (await preview(id)).unwrap();
    expect(left.tickets.map(({ number, kept }) => [number, kept])).toEqual([['IBU-2', null], ['IBU-1', 'LEGAL_DUTY']]);
    expect(left).toMatchObject({ counts: { tickets: 1, messages: 3, files: 1 }, external: [{ destination: 'SLACK', copies: 1 }, { destination: 'LINEAR', copies: 1 }], blocked: true });
    await keep(id, STILL_OPEN.id);
    expect((await preview(id)).unwrap()).toMatchObject({ counts: { tickets: 0 }, blocked: true });
    await stopKeeping(id, SOLVED.id.toUpperCase());
    expect((await preview(id)).unwrap().counts.tickets).toBe(1);
  });

  it('keeps only a ticket the erasure would take', async () => {
    const id = await open();
    await mark(id, { contactIds: [ANA.contactId] });
    for (const ticketId of [OF_EVA.id, UNKNOWN, 'not-an-id']) expect((await keep(id, ticketId)).unwrapErr()).toMatchObject({ code: 'INVALID_PERSONAL_DATA_REQUEST', field: 'ticketId' });
  });

  it('takes nothing while nobody is marked', async () => {
    expect((await preview(await open())).unwrap()).toEqual({ contacts: [], copyAddresses: [], tickets: [], inCopy: [], counts: { tickets: 0, messages: 0, files: 0 }, external: [{ destination: 'SLACK', copies: 0 }, { destination: 'LINEAR', copies: 0 }], blocked: false });
  });

  it('is only for an erasure that is open', async () => {
    const access = await open('ACCESS');
    for (const result of [await mark(access, {}), await keep(access, SOLVED.id), await stopKeeping(access, SOLVED.id), await preview(access)]) expect(result.unwrapErr()).toBeInstanceOf(PersonalDataRequestNotErasureError);
    const closed = await open();
    await new RejectPersonalDataRequest(writing).execute({ actor: officer, requestId: closed, reason: 'WITHDRAWN' });
    for (const result of [await find(closed), await mark(closed, {}), await keep(closed, SOLVED.id), await stopKeeping(closed, SOLVED.id), await preview(closed)]) expect(result.unwrapErr()).toBeInstanceOf(PersonalDataRequestClosedError);
    for (const result of [await find(UNKNOWN), await mark('not-an-id', {}), await preview(UNKNOWN)]) expect(result.unwrapErr()).toBeInstanceOf(PersonalDataRequestNotFoundError);
  });
});
