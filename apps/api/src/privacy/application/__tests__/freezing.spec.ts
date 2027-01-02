import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryExternalRemovals } from '../../../../test/in-memory/in-memory-external-removals.js';
import { InMemoryPersonalDataRequestStore } from '../../../../test/in-memory/in-memory-personal-data-request.store.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok } from '../../../shared/kernel/result.js';
import { FrozenContactNotFoundError, InvalidPersonalDataRequestError, PersonalDataNotAllowedError, PersonalDataRequestNotFreezeError } from '../../domain/privacy.errors.js';
import type { RequestKind } from '../../domain/personal-data-request.js';
import { AcceptTicket, FREEZE_MISSING_TICKETS_TASK, FreezeMissingTickets, FreezePerson, ListFrozenContacts, PreviewFreeze, StopAcceptingTicket, UnfreezeContact } from '../freezing.js';
import type { FreezingDeps } from '../freezing.js';
import { GetPersonalDataRequest } from '../personal-data-request-reading.js';
import { AnswerPersonalDataRequest, OpenPersonalDataRequest } from '../personal-data-request-writing.js';
import type { ContactFreezer, TicketFreezer } from '../ports/freezers.js';
import type { FrozenContact, KnownContact } from '../ports/person-directory.js';
import type { PersonTicket } from '../ports/person-tickets.js';
import { PrivacyPolicy } from '../privacy.policy.js';

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const NOW = new Date('2027-03-10T15:00:00.000Z');
const officer: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [], privacyOfficer: true };
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: true, memberships: [], teamIds: [] };
const ANA: KnownContact = { contactId: '019a0000-0000-7000-8000-0000000000c1', displayName: 'Ana Rojas', email: 'ana@example.test', companyName: 'Acme' };
const EVA: KnownContact = { contactId: '019a0000-0000-7000-8000-0000000000c3', displayName: 'Eva Soto', email: 'eva@example.test', companyName: null };
const ticket = (n: number, over: Partial<PersonTicket> = {}): PersonTicket => ({ id: `019a0000-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`, number: `IBU-${n}`, subject: `Subject ${n}`, openedAt: new Date(Date.UTC(2027, 0, n)), open: false, ...over });
const [SOLVED, OPEN, OTHER_OPEN, REQUEST, OF_EVA] = [ticket(1), ticket(2, { open: true }), ticket(3, { open: true }), ticket(4, { open: true, number: 'LEX-4' }), ticket(5, { open: true })];

/** What was asked of each ticket, in order, and the last thing said of each contact. */
class FakeFreezers implements TicketFreezer, ContactFreezer {
  readonly asked: Array<readonly [what: string, ticketIds: readonly string[], at?: Date]> = [];
  readonly frozen = new Map<string, Date>();
  conflict = false;
  freeze(ticketIds: readonly string[], at: Date) {
    this.asked.push(['freeze', ticketIds, at]);
    return Promise.resolve();
  }
  goOn(ticketIds: readonly string[], at: Date) {
    this.asked.push(['goOn', ticketIds, at]);
    return Promise.resolve();
  }
  freezeMissing(ticketIds: readonly string[], at: Date) {
    this.asked.push(['freezeMissing', ticketIds, at]);
    return Promise.resolve();
  }
  unfreeze(ticketIds: readonly string[]) {
    this.asked.push(['unfreeze', ticketIds]);
    return Promise.resolve();
  }
  freezeContacts(contactIds: readonly string[], ctx: { readonly now: Date }) {
    if (this.conflict) return Promise.resolve(Err(new ConcurrencyError('Contact', contactIds[0] ?? '')));
    for (const id of contactIds) this.frozen.set(id, ctx.now);
    return Promise.resolve(Ok(undefined));
  }
  unfreezeContact(contactId: string) {
    return Promise.resolve(Ok(this.frozen.delete(contactId)));
  }
}

describe('freezing and unfreezing (ADR-0191 §5)', () => {
  let store: InMemoryPersonalDataRequestStore;
  let freezers: FakeFreezers;
  let scheduler: InMemoryScheduler;
  let clock: FakeClock;
  let deps: FreezingDeps;
  const opened = new Map([[ANA.contactId, [OPEN, OTHER_OPEN, SOLVED]], [EVA.contactId, [OF_EVA]]]);

  beforeEach(() => {
    store = new InMemoryPersonalDataRequestStore();
    freezers = new FakeFreezers();
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    clock = new FakeClock(NOW);
    const people = [ANA, EVA];
    const owned = (contactIds: readonly string[]) => contactIds.flatMap((id) => opened.get(id) ?? []);
    deps = {
      requests: store,
      policy: new PrivacyPolicy(),
      tickets: { findByNumber: () => Promise.resolve(None) },
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()),
      scheduler,
      people: {
        byIds: (ids) => Promise.resolve(people.filter(({ contactId }) => ids.includes(contactId))),
        frozenAmong: (ids) => Promise.resolve(ids.filter((id) => freezers.frozen.has(id))),
        frozen: ({ limit, after }) => {
          const rows: FrozenContact[] = people.flatMap((one) => (freezers.frozen.has(one.contactId) ? [{ ...one, frozenAt: freezers.frozen.get(one.contactId)! }] : []));
          return Promise.resolve(rows.slice(after === undefined ? 0 : rows.findIndex(({ contactId }) => contactId === after.contactId) + 1).slice(0, limit));
        },
      },
      personTickets: {
        ownedBy: (contactIds) => Promise.resolve(owned(contactIds)),
        openedBy: (contactIds) => Promise.resolve([...owned(contactIds), ...(contactIds.includes(ANA.contactId) ? [REQUEST] : [])]), // an internal request born from IBU-2
        requestsFrom: (ticketIds) => Promise.resolve(new Map(ticketIds.includes(OPEN.id) ? [[OPEN.id, [REQUEST.id]]] : [])),
      },
      openRequests: store,
      contactFreezer: freezers,
      ticketFreezer: freezers,
    };
  });

  const open = async (kind: RequestKind = 'RESTRICTION', ...contactIds: readonly string[]) => {
    const { requestId } = (await new OpenPersonalDataRequest(deps).execute({ actor: officer, kind, askedOn: '2027-03-08', name: 'Ana Rojas', email: 'ana@example.test', identityCheck: 'OTHER' })).unwrap();
    if (contactIds.length === 0) return requestId;
    const request = (await store.findById(requestId)).unwrap();
    expectOk(request.mark({ contactIds, addresses: [] }, deps.contexts.create({ actor: officer })));
    expectOk(await store.save(request));
    return requestId;
  };
  const freezeOf = async (requestId: string) => (await store.findById(requestId)).unwrap().toSnapshot().freeze;
  const preview = (requestId: string, actor = officer) => new PreviewFreeze(deps).execute({ actor, requestId });
  const accept = (requestId: string, ticketId: string, actor = officer) => new AcceptTicket(deps).execute({ actor, requestId, ticketId });
  const stop = (requestId: string, ticketId: string, actor = officer) => new StopAcceptingTicket(deps).execute({ actor, requestId, ticketId });
  const freeze = (requestId: string, actor = officer) => new FreezePerson(deps).execute({ actor, requestId });
  const unfreeze = (contactId: string, personTold = true, actor = officer) => new UnfreezeContact(deps).execute({ actor, contactId, personTold });
  const list = (actor = officer, page = {}) => new ListFrozenContacts(deps).execute({ actor, ...page });

  it('is closed to whoever is not the officer', async () => {
    const id = await open('RESTRICTION', ANA.contactId);
    for (const result of [await preview(id, admin), await accept(id, OPEN.id, admin), await stop(id, OPEN.id, admin), await freeze(id, admin), await unfreeze(ANA.contactId, true, admin), await list(admin)]) {
      expect(result.unwrapErr()).toBeInstanceOf(PersonalDataNotAllowedError);
    }
    expect(freezers.asked).toEqual([]);
  });

  it('says what it would freeze, and asks only for the open tickets the person knows of', async () => {
    const id = await open('RESTRICTION', ANA.contactId);
    expectOk(await accept(id, OPEN.id.toUpperCase()));
    expect((await preview(id)).unwrap()).toEqual({
      contacts: [ANA],
      open: [
        { id: OPEN.id, number: 'IBU-2', subject: 'Subject 2', openedAt: OPEN.openedAt, accepted: true },
        { id: OTHER_OPEN.id, number: 'IBU-3', subject: 'Subject 3', openedAt: OTHER_OPEN.openedAt, accepted: false },
      ],
      counts: { tickets: 2, goingOn: 2 }, // IBU-2 goes on with the internal request that was born from it
    });
    expect((await preview(await open('ERASURE'))).unwrapErr()).toBeInstanceOf(PersonalDataRequestNotFreezeError);
  });

  it('accepts only an open ticket of the person', async () => {
    const id = await open('RESTRICTION', ANA.contactId);
    for (const ticketId of [SOLVED.id, OF_EVA.id, REQUEST.id, 'not-an-id']) {
      const refused = (await accept(id, ticketId)).unwrapErr();
      expect(refused).toBeInstanceOf(InvalidPersonalDataRequestError);
      expect(refused).toMatchObject({ field: 'ticketId' });
    }
  });

  it('freezes the contact and its tickets, and lets go on the ones that were accepted, with the requests born from them', async () => {
    const id = await open('RESTRICTION', ANA.contactId);
    expectOk(await accept(id, OPEN.id));
    expect(freezers.asked).toEqual([]); // nothing until it is frozen
    expectOk(await freeze(id));
    expect([...freezers.frozen]).toEqual([[ANA.contactId, NOW]]);
    expect(freezers.asked).toEqual([['freeze', [OTHER_OPEN.id, SOLVED.id], NOW], ['goOn', [OPEN.id, REQUEST.id], NOW]]);
    expect((await freezeOf(id))?.done).toEqual({ at: NOW, by: ADA, tickets: 2, goingOn: 2 });
    const later = () => scheduler.pending().filter(({ type }) => type === FREEZE_MISSING_TICKETS_TASK);
    expect(later()).toMatchObject([{ payload: {}, runAt: new Date('2027-03-10T15:10:00.000Z') }]);
    expectOk(await freeze(id)); // again: nothing
    expect([freezers.asked.length, later().length]).toEqual([2, 1]);
  });

  it('freezes nothing when somebody changed the contact at the same time', async () => {
    const id = await open('RESTRICTION', ANA.contactId);
    freezers.conflict = true;
    expect((await freeze(id)).unwrapErr()).toBeInstanceOf(ConcurrencyError);
    expect([freezers.asked, (await freezeOf(id))?.done]).toEqual([[], null]);
  });

  it('lets a frozen ticket go on when the person accepts it later, and freezes it again when they take it back', async () => {
    const id = await open('RESTRICTION', ANA.contactId);
    expectOk(await freeze(id));
    freezers.asked.length = 0;
    expectOk(await accept(id, OPEN.id));
    expectOk(await accept(id, OPEN.id)); // again: nothing
    expectOk(await stop(id, OPEN.id));
    expect(freezers.asked).toEqual([['goOn', [OPEN.id, REQUEST.id], NOW], ['freeze', [OPEN.id, REQUEST.id], NOW]]);
  });

  it('lists who is frozen, and unfreezes one only after the person was told', async () => {
    for (const { contactId } of [ANA, EVA]) expectOk(await freeze(await open('RESTRICTION', contactId)));
    freezers.asked.length = 0;
    expect((await list()).unwrap()).toEqual({ items: [{ ...ANA, frozenAt: NOW }, { ...EVA, frozenAt: NOW }], nextCursor: null });

    const untold = (await unfreeze(ANA.contactId, false)).unwrapErr();
    expect(untold).toBeInstanceOf(InvalidPersonalDataRequestError);
    expect(untold).toMatchObject({ field: 'personTold' });
    expect(freezers.asked).toEqual([]);

    expectOk(await unfreeze(ANA.contactId.toUpperCase()));
    expect(freezers.asked).toEqual([['unfreeze', [OPEN.id, OTHER_OPEN.id, SOLVED.id, REQUEST.id]]]);
    expect((await list()).unwrap().items.map(({ contactId }) => contactId)).toEqual([EVA.contactId]);
    for (const contactId of [ANA.contactId, 'not-an-id']) expect((await unfreeze(contactId)).unwrapErr()).toBeInstanceOf(FrozenContactNotFoundError);
  });

  it('freezes again, from the same request, who was unfrozen while it was open', async () => {
    const id = await open('RESTRICTION', ANA.contactId);
    const other = await open('RESTRICTION', EVA.contactId);
    for (const requestId of [id, other]) expectOk(await freeze(requestId));
    expectOk(await unfreeze(ANA.contactId));
    expect([(await freezeOf(id))?.done, (await freezeOf(other))?.done]).toEqual([null, expect.objectContaining({ at: NOW })]);
    freezers.asked.length = 0;
    for (const change of [accept, stop]) expectOk(await change(id, OPEN.id)); // written down only: nothing of theirs is frozen now
    expect(freezers.asked).toEqual([]);
    expectOk(await freeze(id));
    expect(freezers.frozen.has(ANA.contactId)).toBe(true);
    expect(freezers.asked[0]).toEqual(['freeze', [OPEN.id, OTHER_OPEN.id, SOLVED.id, REQUEST.id], NOW]);
  });

  it('looks again for the tickets that were being opened after each freeze, also of the same request', async () => {
    const id = await open('RESTRICTION', ANA.contactId);
    expectOk(await freeze(id));
    expectOk(await unfreeze(ANA.contactId));
    clock.advance({ minutes: 1 });
    expectOk(await freeze(id));
    expect(scheduler.pending().filter(({ type }) => type === FREEZE_MISSING_TICKETS_TASK).map(({ runAt }) => runAt)).toEqual([new Date('2027-03-10T15:10:00.000Z'), new Date('2027-03-10T15:11:00.000Z')]);
  });

  it('lets go on or stops the ticket of whoever is frozen now, whatever became of the others of the request', async () => {
    const id = await open('RESTRICTION', ANA.contactId, EVA.contactId);
    expectOk(await freeze(id));
    expectOk(await unfreeze(EVA.contactId));
    freezers.asked.length = 0;
    for (const change of [accept, stop]) expectOk(await change(id, OPEN.id)); // of Ana, who is still frozen
    for (const change of [accept, stop]) expectOk(await change(id, OF_EVA.id)); // written down only
    expect(freezers.asked).toEqual([['goOn', [OPEN.id, REQUEST.id], NOW], ['freeze', [OPEN.id, REQUEST.id], NOW]]);
  });

  it('changes no ticket of whoever is frozen from a request where nobody checked that it is them', async () => {
    expectOk(await freeze(await open('RESTRICTION', ANA.contactId)));
    const { requestId } = (await new OpenPersonalDataRequest(deps).execute({ actor: officer, kind: 'RESTRICTION', askedOn: '2027-03-08', name: 'Ana Rojas', email: 'ana@example.test' })).unwrap();
    const request = (await store.findById(requestId)).unwrap();
    expectOk(request.mark({ contactIds: [ANA.contactId], addresses: [] }, deps.contexts.create({ actor: officer })));
    expectOk(await store.save(request));
    freezers.asked.length = 0;
    for (const change of [accept, stop]) expectOk(await change(requestId, OPEN.id));
    expect(freezers.asked).toEqual([]);
  });

  it('leaves without a mark the tickets of who was unfrozen while it looked for them', async () => {
    for (const { contactId } of [ANA, EVA]) expectOk(await freeze(await open('RESTRICTION', contactId)));
    freezers.asked.length = 0;
    const freezeMissing = freezers.freezeMissing.bind(freezers);
    freezers.freezeMissing = async (ticketIds, at) => {
      await freezeMissing(ticketIds, at);
      freezers.frozen.delete(EVA.contactId); // somebody unfreezes them right then
    };
    await new FreezeMissingTickets(deps).execute(NOW);
    expect(freezers.asked.slice(1)).toEqual([['unfreeze', [OF_EVA.id]]]);
  });

  it('gives the list a page at a time', async () => {
    for (const { contactId } of [ANA, EVA]) expectOk(await freeze(await open('RESTRICTION', contactId)));
    const first = (await list(officer, { limit: 1 })).unwrap();
    expect(first.items.map(({ contactId }) => contactId)).toEqual([ANA.contactId]);
    const second = (await list(officer, { limit: 1, cursor: first.nextCursor ?? undefined })).unwrap();
    expect([second.items.map(({ contactId }) => contactId), second.nextCursor]).toEqual([[EVA.contactId], null]);
    for (const page of [{ limit: 0 }, { cursor: 'nothing' }]) expect((await list(officer, page)).unwrapErr()).toMatchObject({ code: 'INVALID_LIST_QUERY' });
  });

  it('says in the request when it was done and by whom, also once it is closed', async () => {
    const id = await open('RESTRICTION', ANA.contactId);
    const read = async () => expectOk(await new GetPersonalDataRequest({ reader: store, removals: new InMemoryExternalRemovals(), agents: { displayNamesOf: () => Promise.resolve(new Map([[ADA, 'Ada Lovelace']])) }, policy: deps.policy }).execute({ actor: officer, requestId: id }));
    expect((await read()).frozen).toBeNull();
    expectOk(await freeze(id));
    expectOk(await new AnswerPersonalDataRequest(deps).execute({ actor: officer, requestId: id }));
    expect(await read()).toMatchObject({ person: null, frozen: { at: NOW, by: { agentId: ADA, displayName: 'Ada Lovelace' }, tickets: 4, goingOn: 0 } });
  });

  it('gives its mark to the tickets of who is frozen that have none: one that was being opened while they were frozen', async () => {
    for (const { contactId } of [ANA, EVA]) expectOk(await freeze(await open('RESTRICTION', contactId)));
    freezers.asked.length = 0;
    await new FreezeMissingTickets(deps).execute(NOW);
    expect(freezers.asked).toEqual([['freezeMissing', expect.any(Array), NOW]]);
    expect([...(freezers.asked[0]?.[1] as string[])].sort()).toEqual([OPEN.id, OTHER_OPEN.id, SOLVED.id, REQUEST.id, OF_EVA.id].sort());
  });
});
