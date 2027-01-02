import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryExternalRemovals } from '../../../../test/in-memory/in-memory-external-removals.js';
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
import { EraseText, KeepTicket, LeaveText, MarkPerson, StopKeepingTicket } from '../erasure-planning.js';
import type { ErasurePlanningDeps } from '../erasure-planning.js';
import { PreviewErasure } from '../erasure-preview.js';
import { FindPerson } from '../person-search.js';
import type { PersonSearchDeps } from '../person-search.js';
import { ExternalCopySources } from '../ports/external-copies.js';
import type { ExternalCopySource, FoundCopy } from '../ports/external-copies.js';
import type { KnownContact, PersonDirectory } from '../ports/person-directory.js';
import type { PersonTicket, PersonTickets, TicketReference } from '../ports/person-tickets.js';
import { OpenPersonalDataRequest, RejectPersonalDataRequest } from '../personal-data-request-writing.js';
import { PrivacyPolicy } from '../privacy.policy.js';

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const UNKNOWN = '019a0000-0000-7000-8000-0000000000e1';
const NOTE = '019a0000-0000-7000-8000-0000000003b1';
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
  ownedBy(contactIds: readonly string[]) {
    return this.openedBy(contactIds);
  }
  wroteIn() {
    return Promise.resolve([]);
  }
  requestsFrom() {
    return Promise.resolve(new Map<string, string[]>());
  }
  takenPartIn({ addresses }: PersonMarks, except: readonly string[]) {
    const others = new Map(addresses.flatMap((address) => this.inCopy.get(address) ?? []).map((t) => [t.id, { id: t.id, number: t.number }]));
    return Promise.resolve([...others.values()].filter((t) => !except.includes(t.id)));
  }
  /** The ones that somebody else opened from a ticket of hers. */
  readonly continued = new Map<string, TicketReference[]>();
  continuedByOthers(ticketIds: readonly string[]) {
    return Promise.resolve(ticketIds.flatMap((id) => this.continued.get(id) ?? []));
  }
  /** What an agent and Eva wrote in Eva's ticket. */
  readonly texts = [
    { textId: '019a0000-0000-7000-8000-0000000003b1', text: 'Ana Rojas called', kind: 'NOTE' as const },
    { textId: '019a0000-0000-7000-8000-0000000003b2', text: 'Write to copy.only@example.test', kind: 'MESSAGE' as const },
    { textId: '019a0000-0000-7000-8000-0000000003b3', text: 'Nothing about them', kind: 'MESSAGE' as const },
  ];
  mentionsIn(ticketIds: readonly string[], _: readonly string[], find: (text: string) => string | undefined) {
    if (!ticketIds.includes(OF_EVA.id)) return Promise.resolve([]);
    const found = this.texts.flatMap(({ textId, text, kind }) => {
      const around = find(text);
      return around === undefined ? [] : [{ textId, ticketId: OF_EVA.id, ticketNumber: OF_EVA.number, writtenAt: new Date('2027-02-01T10:00:00.000Z'), kind, around }];
    });
    return Promise.resolve(found);
  }
  contentOf(ticketIds: readonly string[]) {
    return Promise.resolve({ messages: ticketIds.length * 3, files: ticketIds.length });
  }
  tracesOf = () => Promise.resolve({ imports: [], mails: [] });
  addressesIn = () => Promise.resolve([]);
  textsToErase = () => Promise.resolve(new Map());
}
const copyOf = (ticketId: string): FoundCopy => ({ ticketId, place: null, url: null, trace: null });

class FakeCopies implements ExternalCopySource {
  constructor(
    readonly destination: 'SLACK' | 'LINEAR',
    private readonly copies: readonly FoundCopy[],
  ) {}
  copiesOf(ticketIds: readonly string[]) {
    return Promise.resolve(this.copies.filter(({ ticketId }) => ticketIds.includes(ticketId)));
  }
  copiesOfTexts = () => Promise.resolve([]);
  remove = () => Promise.reject(new Error('Not here'));
}
const people: PersonDirectory = {
  byEmail: (email) => Promise.resolve(PEOPLE.filter((p) => p.email === email)),
  byName: (name, limit) => Promise.resolve(PEOPLE.filter((p) => name.toLowerCase().split(' ').every((word) => p.displayName.toLowerCase().includes(word))).slice(0, limit)),
  byIds: (ids) => Promise.resolve(PEOPLE.filter((p) => ids.includes(p.contactId))),
  frozen: () => Promise.resolve([]),
  frozenAmong: () => Promise.resolve([]),
};

describe('who the person is and what an erasure would take (ADR-0191 §1, §4)', () => {
  let store: InMemoryPersonalDataRequestStore;
  let writing: ErasurePlanningDeps;
  let searching: PersonSearchDeps;
  let personTickets: FakePersonTickets;

  beforeEach(() => {
    store = new InMemoryPersonalDataRequestStore();
    const external = new ExternalCopySources();
    external.register(new FakeCopies('LINEAR', [copyOf(STILL_OPEN.id)]));
    external.register(new FakeCopies('SLACK', [SOLVED.id, OF_EVA.id, UNKNOWN].map(copyOf)));
    personTickets = new FakePersonTickets();
    searching = { requests: store, policy: new PrivacyPolicy(), people, personTickets };
    writing = {
      ...searching,
      requests: store,
      external,
      removals: new InMemoryExternalRemovals(),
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
  const eraseText = (requestId: string, textId: string, actor = officer) => new EraseText(writing).execute({ actor, requestId, textId });
  const leaveText = (requestId: string, textId: string, actor = officer) => new LeaveText(writing).execute({ actor, requestId, textId });
  const preview = (requestId: string, actor = officer) => new PreviewErasure(writing).execute({ actor, requestId });

  it('is closed to whoever is not the officer', async () => {
    const id = await open();
    const refused = [await find(id, undefined, admin), await mark(id, { contactIds: [ANA.contactId] }, admin), await keep(id, SOLVED.id, admin), await stopKeeping(id, SOLVED.id, admin), await preview(id, admin), await eraseText(id, NOTE, admin), await leaveText(id, NOTE, admin)];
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
      mentions: [
        { textId: NOTE, ticketId: OF_EVA.id, ticketNumber: 'IBU-4', writtenAt: new Date('2027-02-01T10:00:00.000Z'), kind: 'NOTE' as const, around: 'Ana Rojas called', erased: false },
        expect.objectContaining({ around: 'Write to copy.only@example.test', erased: false }),
      ],
      moreMentions: false,
    });
  });

  it('leaves to somebody else the ticket they opened from one of hers, and looks there for what names her', async () => {
    const id = await open();
    personTickets.continued.set(SOLVED.id, [{ id: OF_EVA.id, number: OF_EVA.number }]);
    personTickets.inCopy.clear();
    await mark(id, { contactIds: [ANA.contactId] });
    await keep(id, SOLVED.id); // kept or not: what Eva opened from it may name her
    const { tickets, inCopy, mentions } = (await preview(id)).unwrap();
    expect([tickets.map(({ number }) => number), inCopy]).toEqual([['IBU-2', 'IBU-1'], [{ id: OF_EVA.id, number: 'IBU-4' }]]);
    expect(mentions.map(({ around }) => around)).toEqual(['Ana Rojas called']);

    personTickets.inCopy.set('ana@example.test', [OF_EVA]); // found both ways, said once
    expect((await preview(id)).unwrap().inCopy).toEqual([{ id: OF_EVA.id, number: 'IBU-4' }]);
  });

  it('takes also the texts of others that the officer chose, and only one that names the person', async () => {
    const id = await open();
    await mark(id, { contactIds: [ANA.contactId] });
    expect((await eraseText(id, NOTE.toUpperCase())).isOk()).toBe(true);
    expect((await preview(id)).unwrap().mentions.map(({ textId, erased }) => [textId, erased])).toEqual([[NOTE, true]]);
    for (const textId of ['019a0000-0000-7000-8000-0000000003b3', UNKNOWN, 'not-an-id']) expect((await eraseText(id, textId)).unwrapErr()).toMatchObject({ code: 'INVALID_PERSONAL_DATA_REQUEST', field: 'textId' });
    await leaveText(id, NOTE);
    expect((await preview(id)).unwrap().mentions.map(({ erased }) => erased)).toEqual([false]);
  });

  it('shows the first mentions when there are too many, the chosen ones among them', async () => {
    const id = await open();
    await mark(id, { contactIds: [ANA.contactId] });
    const last = '019a0000-0000-7000-8000-000000004249';
    personTickets.texts.splice(0, 3, ...Array.from({ length: 250 }, (_, i) => ({ textId: `019a0000-0000-7000-8000-000000004${String(i).padStart(3, '0')}`, text: 'Ana Rojas', kind: 'MESSAGE' as const })));
    await eraseText(id, last);
    const { mentions, moreMentions } = (await preview(id)).unwrap();
    expect([mentions.length, moreMentions, mentions[0]?.textId]).toEqual([200, true, last]);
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
    expect((await preview(await open())).unwrap()).toEqual({ contacts: [], copyAddresses: [], tickets: [], inCopy: [], counts: { tickets: 0, messages: 0, files: 0 }, mentions: [], moreMentions: false, external: [{ destination: 'SLACK', copies: 0 }, { destination: 'LINEAR', copies: 0 }], blocked: false });
  });

  it('is only for an erasure that is open', async () => {
    const correction = await open('OBJECTION');
    for (const result of [await mark(correction, {}), await keep(correction, SOLVED.id), await stopKeeping(correction, SOLVED.id), await preview(correction)]) expect(result.unwrapErr()).toBeInstanceOf(PersonalDataRequestNotErasureError);
    const closed = await open();
    await new RejectPersonalDataRequest(writing).execute({ actor: officer, requestId: closed, reason: 'WITHDRAWN' });
    for (const result of [await find(closed), await mark(closed, {}), await keep(closed, SOLVED.id), await stopKeeping(closed, SOLVED.id), await preview(closed)]) expect(result.unwrapErr()).toBeInstanceOf(PersonalDataRequestClosedError);
    for (const result of [await find(UNKNOWN), await mark('not-an-id', {}), await preview(UNKNOWN)]) expect(result.unwrapErr()).toBeInstanceOf(PersonalDataRequestNotFoundError);
  });
});
