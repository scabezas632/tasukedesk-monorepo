import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryExternalRemovals } from '../../../../test/in-memory/in-memory-external-removals.js';
import { InMemoryPersonalDataRequestStore } from '../../../../test/in-memory/in-memory-personal-data-request.store.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError, InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import {
  InvalidPersonalDataRequestError,
  PersonalDataNotAllowedError,
  PersonalDataRequestClosedError,
  PersonalDataRequestNotFoundError,
} from '../../domain/privacy.errors.js';
import { AnswerPersonalDataRequest, CheckRequesterIdentity, ExtendPersonalDataRequest, OpenPersonalDataRequest, RejectPersonalDataRequest } from '../personal-data-request-writing.js';
import type { OpenPersonalDataRequestCommand, PersonalDataRequestWritingDeps } from '../personal-data-request-writing.js';
import { GetPersonalDataRequest, ListPersonalDataRequests } from '../personal-data-request-reading.js';
import { PrivacyPolicy } from '../privacy.policy.js';

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const UNKNOWN = '019a0000-0000-7000-8000-0000000000e1';
const TICKET = { id: '019a0000-0000-7000-8000-0000000000a1', number: 'IBU-7' };
const agent = (over: Partial<Extract<ActorRef, { type: 'AGENT' }>> = {}): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [], ...over });
const officer = agent({ privacyOfficer: true });
const others: ReadonlyArray<readonly [string, ActorRef]> = [
  ['the administrator of the organization', agent({ tenantAdmin: true })],
  ['a product administrator', agent({ memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] })],
  ['who publishes bulletins', agent({ bulletinPublisher: true })],
  ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: PRODUCT, productId: PRODUCT, companyScope: false }],
  ['an API key', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: PRODUCT, scopes: ['tickets:read'] }],
];

describe('the requests about personal data (ADR-0191 §1, §2)', () => {
  let clock: FakeClock;
  let store: InMemoryPersonalDataRequestStore;
  let deps: PersonalDataRequestWritingDeps;

  beforeEach(() => {
    clock = new FakeClock(new Date('2027-03-10T15:00:00.000Z'));
    store = new InMemoryPersonalDataRequestStore();
    const tickets = { findByNumber: (number: string) => Promise.resolve(number === TICKET.number ? Some(TICKET) : None) };
    deps = { requests: store, tickets, policy: new PrivacyPolicy(), unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(clock, new FakeIdGenerator()), scheduler: new InMemoryScheduler(new FakeIdGenerator()) };
  });

  const open = (over: Partial<OpenPersonalDataRequestCommand> = {}) =>
    new OpenPersonalDataRequest(deps).execute({ actor: officer, kind: 'ACCESS', name: 'Ana Rojas', email: 'ana@example.test', askedOn: '2027-03-08', identityCheck: 'REGISTERED_EMAIL', ...over });
  const reading = () => ({ reader: store, removals: new InMemoryExternalRemovals(), policy: new PrivacyPolicy(), agents: { displayNamesOf: () => Promise.resolve(new Map([[ADA, 'Ada Lovelace']])) } });
  const read = (requestId: string, actor: ActorRef = officer) => new GetPersonalDataRequest(reading()).execute({ actor, requestId });
  const list = (over: Partial<Parameters<ListPersonalDataRequests['execute']>[0]> = {}) => new ListPersonalDataRequests(reading()).execute({ actor: officer, state: 'OPEN', ...over });

  it.each(others)('is closed to %s, who learns nothing of what exists', async (_, actor) => {
    const { requestId } = (await open()).unwrap();
    const refused = [
      await open({ actor }),
      await read(requestId, actor),
      await read(UNKNOWN, actor),
      await list({ actor }),
      await new CheckRequesterIdentity(deps).execute({ actor, requestId, identityCheck: 'OTHER' }),
      await new ExtendPersonalDataRequest(deps).execute({ actor, requestId, reason: 'COMPLEX' }),
      await new AnswerPersonalDataRequest(deps).execute({ actor, requestId }),
      await new RejectPersonalDataRequest(deps).execute({ actor, requestId, reason: 'WITHDRAWN' }),
    ];
    for (const result of refused) expect(result.unwrapErr()).toBeInstanceOf(PersonalDataNotAllowedError);
    expect(store.outbox.map((event) => event.type)).toEqual(['privacy.request-opened']);
  });

  it('opens one, numbered in the order they came, and shows it with who attended it', async () => {
    const first = (await open()).unwrap();
    const second = (await open({ kind: 'ERASURE', name: undefined, identityCheck: undefined, ticketNumber: ' ibu-7 ' })).unwrap();
    expect([first.number, second.number]).toEqual(['PRI-1', 'PRI-2']);
    expect((await read(second.requestId)).unwrap()).toEqual({
      id: second.requestId,
      number: 'PRI-2',
      kind: 'ERASURE',
      person: { name: null, email: 'ana@example.test' },
      askedOn: '2027-03-08',
      dueOn: '2027-04-07',
      identityCheck: null,
      ticket: TICKET,
      extension: null,
      run: null,
      file: null,
      frozen: null,
      corrected: [],
      outcome: null,
      openedBy: { agentId: ADA, displayName: 'Ada Lovelace' },
      openedAt: clock.now(),
    });
  });

  it('refuses a ticket that does not exist', async () => {
    const error = (await open({ ticketNumber: 'IBU-999' })).unwrapErr();
    expect(error).toBeInstanceOf(InvalidPersonalDataRequestError);
    expect(error).toMatchObject({ field: 'ticketNumber' });
  });

  it('takes the next number when somebody else opened one at the same time', async () => {
    await open();
    let raced = false;
    const nextSequence = async () => {
      const next = await store.nextSequence();
      if (!raced) {
        raced = true;
        await open({ actor: officer });
      }
      return next;
    };
    deps = { ...deps, requests: Object.assign(Object.create(store) as InMemoryPersonalDataRequestStore, { nextSequence }) };
    expect((await open()).unwrap().number).toBe('PRI-3');
  });

  it('gives up after a few tries, without a request', async () => {
    deps = { ...deps, requests: Object.assign(Object.create(store) as InMemoryPersonalDataRequestStore, { save: () => Promise.resolve(Err(new ConcurrencyError('PersonalDataRequest', UNKNOWN))) }) };
    expect((await open()).unwrapErr()).toBeInstanceOf(ConcurrencyError);
  });

  it('checks the identity, extends the deadline and answers', async () => {
    const { requestId } = (await open({ identityCheck: undefined })).unwrap();
    (await new CheckRequesterIdentity(deps).execute({ actor: officer, requestId, identityCheck: 'PRODUCT_SIGN_IN' })).unwrap();
    (await new ExtendPersonalDataRequest(deps).execute({ actor: officer, requestId: requestId.toUpperCase(), reason: 'COMPLEX' })).unwrap();
    expect((await read(requestId)).unwrap()).toMatchObject({ identityCheck: 'PRODUCT_SIGN_IN', dueOn: '2027-05-07', extension: { reason: 'COMPLEX', by: { agentId: ADA, displayName: 'Ada Lovelace' } } });
    (await new AnswerPersonalDataRequest(deps).execute({ actor: officer, requestId })).unwrap();
    expect((await read(requestId)).unwrap()).toMatchObject({ person: null, outcome: { result: 'ANSWERED', reason: null, by: { agentId: ADA, displayName: 'Ada Lovelace' } } });
    expect((await new RejectPersonalDataRequest(deps).execute({ actor: officer, requestId, reason: 'WITHDRAWN' })).unwrapErr()).toBeInstanceOf(PersonalDataRequestClosedError);
  });

  it('does not find one that is not there, one of another organization, nor what is not an id', async () => {
    const { requestId } = (await open()).unwrap();
    for (const id of [UNKNOWN, 'PRI-1']) expect((await read(id)).unwrapErr()).toBeInstanceOf(PersonalDataRequestNotFoundError);
    const elsewhere = await inTenant(OTHER_TENANT_ID, () => new RejectPersonalDataRequest(deps).execute({ actor: { ...officer, tenantId: OTHER_TENANT_ID }, requestId, reason: 'WITHDRAWN' }));
    expect(elsewhere.unwrapErr()).toBeInstanceOf(PersonalDataRequestNotFoundError);
  });

  it('lists the open ones by their deadline, a page at a time, and the closed ones by the last', async () => {
    for (const askedOn of ['2027-03-08', '2027-03-01', '2027-03-05']) await open({ askedOn });
    const page = (await list({ limit: 2 })).unwrap();
    expect(page.items.map((item) => item.number)).toEqual(['PRI-2', 'PRI-3']);
    const rest = (await list({ limit: 2, cursor: page.nextCursor ?? undefined })).unwrap();
    expect([rest.items.map((item) => item.number), rest.nextCursor]).toEqual([['PRI-1'], null]);

    for (const { id } of [...page.items, ...rest.items]) await new RejectPersonalDataRequest(deps).execute({ actor: officer, requestId: id, reason: 'WITHDRAWN' });
    expect((await list()).unwrap().items).toEqual([]);
    expect((await list({ state: 'CLOSED' })).unwrap().items.map((item) => item.number)).toEqual(['PRI-3', 'PRI-2', 'PRI-1']);
  });

  it.each([{ limit: 0 }, { limit: 101 }, { cursor: 'nonsense' }])('refuses the page %o', async (query) => {
    expect((await list(query)).unwrapErr()).toBeInstanceOf(InvalidListQueryError);
  });
});
