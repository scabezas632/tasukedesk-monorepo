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
import { Err, None, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { PersonalDataAddressTakenError, PersonalDataNotAllowedError, PersonalDataRequestNotCorrectionError } from '../../domain/privacy.errors.js';
import type { RequestKind } from '../../domain/personal-data-request.js';
import { CorrectPerson, PreviewCorrection } from '../correcting.js';
import type { CorrectingDeps } from '../correcting.js';
import { GetPersonalDataRequest } from '../personal-data-request-reading.js';
import { AnswerPersonalDataRequest, OpenPersonalDataRequest } from '../personal-data-request-writing.js';
import type { ContactCorrection, CorrectionRefusal, TicketsCorrection } from '../ports/correctors.js';
import type { KnownContact } from '../ports/person-directory.js';
import { PrivacyPolicy } from '../privacy.policy.js';

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const NOW = new Date('2027-03-10T15:00:00.000Z');
const officer: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [], privacyOfficer: true };
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: true, memberships: [], teamIds: [] };
const ANA: KnownContact = { contactId: '019a0000-0000-7000-8000-0000000000c1', displayName: 'Ana Roja', email: 'ana@exmaple.test', companyName: 'Acme' };
const EVA: KnownContact = { contactId: '019a0000-0000-7000-8000-0000000000c3', displayName: 'Eva Soto', email: 'eva@example.test', companyName: null };

describe('correcting the data of a person (ADR-0191 §5)', () => {
  let store: InMemoryPersonalDataRequestStore;
  let deps: CorrectingDeps;
  let asked: unknown[];
  let corrected: Result<ContactCorrection, CorrectionRefusal>;
  let tickets: TicketsCorrection;

  beforeEach(() => {
    store = new InMemoryPersonalDataRequestStore();
    asked = [];
    corrected = Ok({ changed: ['NAME', 'EMAIL'], displayName: 'Ana Rojas', email: 'ana@example.test', previousEmail: ANA.email });
    tickets = { tickets: 3, changed: ['NAME'] };
    deps = {
      requests: store,
      policy: new PrivacyPolicy(),
      tickets: { findByNumber: () => Promise.resolve(None) },
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator()),
      scheduler: new InMemoryScheduler(new FakeIdGenerator()),
      people: { byIds: (ids) => Promise.resolve([ANA, EVA].filter(({ contactId }) => ids.includes(contactId))) },
      personTickets: { countOf: () => Promise.resolve(new Map([[ANA.contactId, 3]])) },
      contactCorrector: {
        comeFrom: () => Promise.resolve(new Map([[ANA.contactId, ['IBIS', 'Lex']]])),
        correct: (contactId, details) => (asked.push(['contact', contactId, details]), Promise.resolve(corrected)),
      },
      ticketCorrector: { correct: (contactId, details) => (asked.push(['tickets', contactId, details]), Promise.resolve(tickets)) },
    };
  });

  const open = async (kind: RequestKind = 'RECTIFICATION', ...contactIds: readonly string[]) => {
    const { requestId } = (await new OpenPersonalDataRequest(deps).execute({ actor: officer, kind, askedOn: '2027-03-08', name: 'Ana Rojas', email: 'ana@example.test', identityCheck: 'OTHER' })).unwrap();
    if (contactIds.length === 0) return requestId;
    const request = (await store.findById(requestId)).unwrap();
    expectOk(request.mark({ contactIds, addresses: [] }, deps.contexts.create({ actor: officer })));
    expectOk(await store.save(request));
    return requestId;
  };
  const correct = (requestId: string, over: { contactId?: string; name?: string | undefined; email?: string | undefined; actor?: ActorRef } = {}) =>
    new CorrectPerson(deps).execute({ actor: officer, requestId, contactId: ANA.contactId, name: 'Ana Rojas', ...over });
  const done = async (requestId: string) => (await store.findById(requestId)).unwrap().toSnapshot().correction?.done;

  it('shows what we have of who was marked, in how many tickets, and in which products it has to be corrected too', async () => {
    const id = await open('RECTIFICATION', ANA.contactId, EVA.contactId);
    expect(expectOk(await new PreviewCorrection(deps).execute({ actor: officer, requestId: id }))).toEqual({ contacts: [{ ...ANA, tickets: 3, products: ['IBIS', 'Lex'] }, { ...EVA, tickets: 0, products: [] }] });
    const erasure = await open('ERASURE', ANA.contactId);
    expect((await new PreviewCorrection(deps).execute({ actor: officer, requestId: erasure })).unwrapErr()).toBeInstanceOf(PersonalDataRequestNotCorrectionError);
  });

  it('is only for the privacy officer, whoever administers the organization included', async () => {
    const id = await open('RECTIFICATION', ANA.contactId);
    for (const result of [await correct(id, { actor: admin }), await new PreviewCorrection(deps).execute({ actor: admin, requestId: id })]) expect(result.unwrapErr()).toBeInstanceOf(PersonalDataNotAllowedError);
    expect(asked).toEqual([]);
  });

  it('corrects the contact and the copy of each of their tickets, and writes down what, never the values', async () => {
    const id = await open('RECTIFICATION', ANA.contactId);
    expectOk(await correct(id, { contactId: ANA.contactId.toUpperCase(), email: ' Ana@Example.test ' }));
    expect(asked).toEqual([
      ['contact', ANA.contactId, { displayName: 'Ana Rojas', email: ' Ana@Example.test ' }],
      ['tickets', ANA.contactId, { displayName: 'Ana Rojas', email: { from: ANA.email, to: 'ana@example.test' } }],
    ]);
    expect(await done(id)).toEqual([{ at: NOW, by: ADA, fields: ['NAME', 'EMAIL'], tickets: 3 }]);
  });

  it('touches only what is sent, also when the contact was right already and only the tickets were not', async () => {
    const id = await open('RECTIFICATION', ANA.contactId);
    corrected = Ok({ changed: [], displayName: 'Ana Rojas', email: ANA.email, previousEmail: ANA.email });
    expectOk(await correct(id));
    expect(asked).toEqual([['contact', ANA.contactId, { displayName: 'Ana Rojas' }], ['tickets', ANA.contactId, { displayName: 'Ana Rojas' }]]);
    tickets = { tickets: 0, changed: [] }; // and now nothing is wrong any more
    expectOk(await correct(id));
    expect(await done(id)).toEqual([{ at: NOW, by: ADA, fields: ['NAME'], tickets: 3 }]);
  });

  it('writes down only what was wrong, in the contact or in a ticket, although more is sent', async () => {
    const id = await open('RECTIFICATION', ANA.contactId);
    const both = { name: 'Ana Rojas', email: 'ana@example.test' };
    corrected = Ok({ changed: [], displayName: 'Ana Rojas', email: 'ana@example.test', previousEmail: 'ana@example.test' });
    tickets = { tickets: 2, changed: ['EMAIL'] };
    expectOk(await correct(id, both));
    corrected = Ok({ changed: ['EMAIL'], displayName: 'Ana Rojas', email: 'ana@example.test', previousEmail: ANA.email });
    tickets = { tickets: 1, changed: ['NAME'] };
    expectOk(await correct(id, both));
    expect(await done(id)).toEqual([{ at: NOW, by: ADA, fields: ['EMAIL'], tickets: 2 }, { at: NOW, by: ADA, fields: ['NAME', 'EMAIL'], tickets: 1 }]);
  });

  it('refuses an address that somebody else has, and changes nothing', async () => {
    const id = await open('RECTIFICATION', ANA.contactId);
    corrected = Err(new PersonalDataAddressTakenError());
    expect((await correct(id, { email: EVA.email })).unwrapErr()).toMatchObject({ code: 'PERSONAL_DATA_ADDRESS_TAKEN' });
    expect([await done(id), asked.length]).toEqual([[], 1]);
  });

  it('corrects nobody who was not marked, nor without anything to correct', async () => {
    const id = await open('RECTIFICATION', ANA.contactId);
    expect((await correct(id, { contactId: EVA.contactId })).unwrapErr()).toMatchObject({ field: 'contactId' });
    expect((await correct(id, { name: undefined })).unwrapErr()).toMatchObject({ field: 'name' });
    expect(asked).toEqual([]);
  });

  it('says in the request what was corrected and by whom, also once it is closed', async () => {
    const id = await open('RECTIFICATION', ANA.contactId);
    const read = async () => expectOk(await new GetPersonalDataRequest({ reader: store, removals: new InMemoryExternalRemovals(), agents: { displayNamesOf: () => Promise.resolve(new Map([[ADA, 'Ada Lovelace']])) }, policy: deps.policy }).execute({ actor: officer, requestId: id }));
    expect((await read()).corrected).toEqual([]);
    corrected = Ok({ changed: ['NAME'], displayName: 'Ana Rojas', email: ANA.email, previousEmail: ANA.email });
    expectOk(await correct(id));
    expectOk(await new AnswerPersonalDataRequest(deps).execute({ actor: officer, requestId: id }));
    expect(await read()).toMatchObject({ person: null, corrected: [{ at: NOW, by: { agentId: ADA, displayName: 'Ada Lovelace' }, fields: ['NAME'], tickets: 3 }] });
  });
});
