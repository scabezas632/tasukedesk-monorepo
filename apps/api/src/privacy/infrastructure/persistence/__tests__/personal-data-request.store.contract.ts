import { expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { PersonalDataRequestReader } from '../../../application/ports/personal-data-request.reader.js';
import { PersonalDataRequest } from '../../../domain/personal-data-request.js';
import type { NewPersonalDataRequest } from '../../../domain/personal-data-request.js';
import type { PersonalDataRequestRepository } from '../../../domain/personal-data-request.repository.js';

export interface PersonalDataRequestStoreHarness {
  readonly store: PersonalDataRequestRepository & PersonalDataRequestReader;
  reset(): Promise<void>;
  /** The types of the events written, in order. */
  events(): Promise<string[]>;
}

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const UNKNOWN = '019a0000-0000-7000-8000-0000000000e1';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, privacyOfficer: true, memberships: [], teamIds: [] };
const ids = new FakeIdGenerator();
const at = (when: string) => () => new DefaultDomainContextFactory(new FakeClock(new Date(when)), ids).create({ actor });
const ctx = at('2027-03-10T15:00:00.000Z');
const later = at('2027-03-11T15:00:00.000Z');
const aRequest = (over: Partial<NewPersonalDataRequest> = {}) =>
  PersonalDataRequest.open({ sequence: 1, kind: 'ACCESS', person: { name: 'Ana Rojas', email: 'ana@example.test' }, askedOn: '2027-03-08', identityCheck: null, ticket: null, ...over }, ctx()).unwrap();

export function personalDataRequestStoreContract(make: () => Promise<PersonalDataRequestStoreHarness>): void {
  const fresh = async () => {
    const h = await make();
    await h.reset();
    return h;
  };
  const saved = async ({ store }: PersonalDataRequestStoreHarness, request: PersonalDataRequest) => {
    expect((await store.save(request)).isOk()).toBe(true);
    return (await store.findById(request.id)).unwrap();
  };

  it('keeps a request whole, with its events, from the day it opens to the day it closes', async () => {
    const h = await fresh();
    const request = aRequest({ identityCheck: 'OTHER', ticket: { id: UNKNOWN, number: 'IBU-7' } });
    const read = await saved(h, request);
    expect(read.toSnapshot()).toEqual({ ...request.toSnapshot(), version: 1 });
    read.extend('MANY_REQUESTS', ctx()).unwrap();
    const extended = await saved(h, read);
    expect(extended.toSnapshot()).toEqual({ ...read.toSnapshot(), version: 2 });
    extended.reject('LEGAL_DUTY', ctx()).unwrap();
    expect((await saved(h, extended)).toSnapshot()).toEqual({ ...extended.toSnapshot(), version: 3 });
    expect(await h.events()).toEqual(['privacy.request-opened', 'privacy.request-extended', 'privacy.request-rejected']);
    expect((await h.store.findById(UNKNOWN)).isNone()).toBe(true);
  });

  it('says every ticket that was kept for a legal reason, once, also of a request that closed', async () => {
    const h = await fresh();
    const erasure = (sequence: number, ...kept: string[]) => {
      const request = aRequest({ sequence, kind: 'ERASURE' });
      for (const ticketId of kept) request.keep(ticketId, 'LEGAL_CLAIMS', ctx()).unwrap();
      return request;
    };
    const closed = erasure(1, ADA);
    closed.reject('LEGAL_CLAIMS', ctx()).unwrap();
    await saved(h, closed);
    await saved(h, erasure(2, ADA, UNKNOWN));
    await saved(h, aRequest({ sequence: 3 }));
    expect([...(await h.store.keptTickets())].sort()).toEqual([UNKNOWN, ADA]);
    expect(await inTenant(OTHER_TENANT_ID, () => h.store.keptTickets())).toEqual([]);
  });

  it('keeps who an erasure says the person is and what it leaves out, and forgets who when it closes', async () => {
    const h = await fresh();
    const request = aRequest({ kind: 'ERASURE' });
    request.mark({ contactIds: [ADA, UNKNOWN], addresses: ['ana.rojas@example.test'] }, ctx()).unwrap();
    request.keep(UNKNOWN, 'LEGAL_CLAIMS', ctx()).unwrap();
    request.eraseText(ADA, ctx()).unwrap();
    const read = await saved(h, request);
    expect(read.toSnapshot()).toEqual({ ...request.toSnapshot(), version: 1 });
    read.reject('WITHDRAWN', ctx()).unwrap();
    const closed = await saved(h, read);
    expect(closed.toSnapshot().erasure).toEqual({ contactIds: [], addresses: [], texts: [], kept: request.toSnapshot().erasure?.kept });
  });

  it('keeps a freeze at each moment of it, and forgets who it was of and which tickets when it closes (ADR-0191 §5)', async () => {
    const h = await fresh();
    const request = aRequest({ kind: 'RESTRICTION', identityCheck: 'OTHER' });
    request.mark({ contactIds: [ADA, UNKNOWN], addresses: [] }, ctx()).unwrap();
    request.acceptTicket(UNKNOWN, ctx()).unwrap();
    const read = await saved(h, request);
    expect(read.toSnapshot()).toEqual({ ...request.toSnapshot(), version: 1 });
    read.freeze({ tickets: 4, goingOn: 1 }, ctx()).unwrap();
    const frozen = await saved(h, read);
    expect(frozen.toSnapshot()).toEqual({ ...read.toSnapshot(), version: 2 });
    frozen.answer(ctx()).unwrap();
    expect((await saved(h, frozen)).toSnapshot()).toEqual({ ...frozen.toSnapshot(), version: 3 });
  });

  it('keeps a correction, and forgets who it was of when it closes (ADR-0191 §5)', async () => {
    const h = await fresh();
    const request = aRequest({ kind: 'RECTIFICATION', identityCheck: 'OTHER' });
    request.mark({ contactIds: [ADA], addresses: [] }, ctx()).unwrap();
    request.noteCorrection({ fields: ['NAME', 'EMAIL'], tickets: 2 }, ctx());
    const read = await saved(h, request);
    expect(read.toSnapshot()).toEqual({ ...request.toSnapshot(), version: 1 });
    read.answer(ctx()).unwrap();
    expect((await saved(h, read)).toSnapshot()).toEqual({ ...read.toSnapshot(), version: 2 });
  });

  it('keeps an erasure at each moment of it, and what it reached only until the request closes', async () => {
    const h = await fresh();
    let request = aRequest({ kind: 'ERASURE', identityCheck: 'OTHER' });
    let version = 0;
    const kept = async () => {
      const read = await saved(h, request);
      version += 1;
      expect(read.toSnapshot()).toEqual({ ...request.toSnapshot(), version });
      request = read;
    };
    request.mark({ contactIds: [ADA], addresses: ['ana.rojas@example.test'] }, ctx()).unwrap();
    request.confirmErasure('PRI-1', ctx(), 'DELETE').unwrap();
    await kept();
    request.startErasure({ contactIds: [ADA], addresses: ['ana@example.test', 'ana.rojas@example.test'], erased: [UNKNOWN], inCopy: [ADA], texts: [UNKNOWN] }, [{ destination: 'LINEAR', copies: [{ id: ADA, ticketId: UNKNOWN, ticketNumber: 'IBU-7', place: 'TEC-1', url: 'https://linear.example.test/TEC-1', byHand: null }, { id: UNKNOWN, ticketId: ADA, ticketNumber: 'IBU-8', place: null, url: null, byHand: 'SOMEBODY_ELSES' }] }], later());
    request.completeStep('ticketing', later());
    request.failStep('escalations', 2, later());
    request.failStep('satisfaction', null, later());
    await kept();
    for (const context of request.contextsToErase()) request.completeStep(context, later());
    request.finishErasure(later());
    request.externalErased('LINEAR', later()).unwrap();
    await kept();
    request.answer(later()).unwrap();
    await kept();
    expect(request.toSnapshot()).toMatchObject({ person: null, run: { reach: null, counts: { tickets: 1, inCopy: 1, texts: 1 } } });
  });

  it('keeps the file of who asks for their data at each moment of it, and forgets who they are and the extract when it closes', async () => {
    const h = await fresh();
    const request = aRequest({ identityCheck: 'OTHER' });
    request.mark({ contactIds: [ADA], addresses: ['ana.rojas@example.test'] }, ctx()).unwrap();
    request.writeExtract('We noted that you prefer to be called in the morning.', ctx()).unwrap();
    request.askFile('en', ctx()).unwrap();
    const preparing = await saved(h, request);
    expect(preparing.toSnapshot()).toEqual({ ...request.toSnapshot(), version: 1 });

    expect(preparing.fileAttempted(preparing.toSnapshot().disclosure!.file!.id)).toBe(1);
    const begun = await saved(h, preparing); // without an event: how it ends is what is told
    expect(begun.toSnapshot()).toEqual({ ...preparing.toSnapshot(), version: 2 });

    begun.fileReady(begun.toSnapshot().disclosure!.file!.id, { attempt: 2, size: 2048, counts: { tickets: 2, messages: 7, files: 1, withheld: 3 } }, ctx());
    begun.fileToDownload(ctx()).unwrap();
    const ready = await saved(h, begun);
    expect(ready.toSnapshot()).toEqual({ ...begun.toSnapshot(), version: 3 });

    ready.answer(ctx()).unwrap();
    const closed = await saved(h, ready);
    expect(closed.toSnapshot()).toEqual({ ...ready.toSnapshot(), version: 4 });
    expect(closed.toSnapshot()).toMatchObject({ person: null, disclosure: { contactIds: [], addresses: [], extract: '', file: { state: 'DELETED', downloads: 1 } } });
    expect(await h.events()).toEqual(['opened', 'person-marked', 'extract-written', 'file-asked', 'file-ready', 'file-downloaded', 'answered'].map((what) => `privacy.request-${what}`));
  });

  it('counts them one by one in each organization', async () => {
    const h = await fresh();
    expect(await h.store.nextSequence()).toBe(1);
    await saved(h, aRequest({ sequence: 1 }));
    await saved(h, aRequest({ sequence: 2 }));
    expect(await h.store.nextSequence()).toBe(3);
    expect(await inTenant(OTHER_TENANT_ID, () => h.store.nextSequence())).toBe(1);
  });

  it('refuses a number that is taken, and a change over an older version', async () => {
    const h = await fresh();
    const first = aRequest();
    await saved(h, first);
    expect((await h.store.save(aRequest())).unwrapErr()).toBeInstanceOf(ConcurrencyError);
    const [one, other] = [(await h.store.findById(first.id)).unwrap(), (await h.store.findById(first.id)).unwrap()];
    one.checkIdentity('OTHER', ctx()).unwrap();
    other.reject('WITHDRAWN', ctx()).unwrap();
    expect((await h.store.save(one)).isOk()).toBe(true);
    expect((await h.store.save(other)).unwrapErr()).toBeInstanceOf(ConcurrencyError);
  });

  it('lists the open ones by their deadline and the closed ones from the last, each from where the page before ended', async () => {
    const h = await fresh();
    const requests = [aRequest({ sequence: 1 }), aRequest({ sequence: 2, askedOn: '2027-03-01' }), aRequest({ sequence: 3, askedOn: '2027-03-01' }), aRequest({ sequence: 4, askedOn: '2027-02-20' })];
    for (const request of requests) await saved(h, request);
    const numbers = (rows: readonly { readonly sequence: number }[]) => rows.map((row) => row.sequence);
    expect(numbers(await h.store.open({ limit: 10 }))).toEqual([4, 2, 3, 1]);
    expect(numbers(await h.store.open({ limit: 1, after: requests[1]!.id }))).toEqual([3]);
    expect(await h.store.open({ limit: 10, after: UNKNOWN })).toEqual([]);

    for (const request of requests.slice(0, 3)) {
      const read = (await h.store.findById(request.id)).unwrap();
      read.reject('WITHDRAWN', ctx()).unwrap();
      await saved(h, read);
    }
    expect(numbers(await h.store.open({ limit: 10 }))).toEqual([4]);
    expect(numbers(await h.store.closed({ limit: 10 }))).toEqual([3, 2, 1]);
    expect(numbers(await h.store.closed({ limit: 10, after: requests[1]!.id }))).toEqual([1]);
    expect(await inTenant(OTHER_TENANT_ID, () => Promise.all([h.store.open({ limit: 10 }), h.store.closed({ limit: 10 })]))).toEqual([[], []]);
  });
}
