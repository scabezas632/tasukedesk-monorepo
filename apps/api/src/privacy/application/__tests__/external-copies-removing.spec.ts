import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryExternalRemovals } from '../../../../test/in-memory/in-memory-external-removals.js';
import { InMemoryPersonalDataRequestStore } from '../../../../test/in-memory/in-memory-personal-data-request.store.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { ERASING_CONTEXTS } from '../../domain/erasure-run.js';
import type { ExternalCopy } from '../../domain/external-erasure.js';
import type { ExternalRemoval, ExternalTrace } from '../../domain/external-removal.js';
import { PersonalDataRequest } from '../../domain/personal-data-request.js';
import { InvalidPersonalDataRequestError, PersonalDataExternalCopiesPendingError, PersonalDataNotAllowedError } from '../../domain/privacy.errors.js';
import { SettleExternalCopies } from '../erasure-running.js';
import { ListExpiredCopies, REMOVE_EXTERNAL_COPY_TASK, RemoveExternalCopy, RetryExpiredCopies, RetryExternalCopies, SettleExpiredCopies } from '../external-copies-removing.js';
import type { ExternalCopiesDeps } from '../external-copies-removing.js';
import { ExternalCopySources } from '../ports/external-copies.js';
import type { CopyRemoval } from '../ports/external-copies.js';
import { PrivacyPolicy } from '../privacy.policy.js';

const [ANA, ADA, FIRST, SECOND] = ['c1', 'f1', '01', '02'].map((n) => `019a0000-0000-7000-8000-0000000000${n}`) as [string, string, string, string];
const officer: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [], privacyOfficer: true };
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: true, memberships: [], teamIds: [] };
const NOW = new Date('2027-03-10T15:00:00.000Z');
const LATER = new Date('2027-03-10T15:01:00.000Z');

/** ADR-0191 §7: what Tasuke Desk copied outside is removed by itself, one copy at a time. */
describe('removing the copies outside', () => {
  let clock: FakeClock;
  let ids: FakeIdGenerator;
  let requests: InMemoryPersonalDataRequestStore;
  let removals: InMemoryExternalRemovals;
  let scheduler: InMemoryScheduler;
  let events: InMemoryEventRecorder;
  let logger: FakeAppLogger;
  let deps: ExternalCopiesDeps;
  let requestId: string;
  let asked: Array<{ readonly trace: unknown; readonly deleteIssue: boolean; readonly position?: unknown }>;
  let answer: () => Promise<CopyRemoval>;

  const system = () => deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'personal-data-erasure' } });
  const removal = (n: string, over: Partial<ExternalRemoval> = {}): ExternalRemoval => ({
    id: `019a0000-0000-7000-8000-00000000030${n}`,
    requestId,
    destination: 'SLACK',
    ticketId: FIRST,
    ticketNumber: 'IBU-1',
    place: '#support',
    url: null,
    trace: { ts: n },
    deleteIssue: false,
    state: 'PENDING',
    reason: null,
    round: 1,
    createdAt: NOW,
    ...over,
  });
  const copyOf = ({ id, ticketId, ticketNumber, place, url }: ExternalRemoval): ExternalCopy => ({ id, ticketId, ticketNumber, place, url, byHand: null });
  const [A, B] = ['a', 'b'] as const;

  beforeEach(async () => {
    clock = new FakeClock(new Date(NOW.getTime() - 24 * 3_600_000));
    ids = new FakeIdGenerator();
    requests = new InMemoryPersonalDataRequestStore();
    removals = new InMemoryExternalRemovals();
    scheduler = new InMemoryScheduler(ids);
    events = new InMemoryEventRecorder();
    logger = new FakeAppLogger();
    asked = [];
    answer = () => Promise.resolve({ kind: 'REMOVED', peopleWrote: false });
    const external = new ExternalCopySources();
    external.register({ destination: 'SLACK', copiesOf: () => Promise.resolve([]), copiesOfTexts: () => Promise.resolve([]), remove: (trace, how) => (asked.push({ trace, ...how }), answer()) });
    deps = { requests, removals, external, scheduler, events, logger, policy: new PrivacyPolicy(), unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(clock, ids) };
    const byOfficer = deps.contexts.create({ actor: officer });
    const request = PersonalDataRequest.open({ sequence: 1, kind: 'ERASURE', person: { name: null, email: 'ana@example.test' }, askedOn: '2027-03-08', identityCheck: 'OTHER', ticket: null }, byOfficer).unwrap();
    requestId = request.id;
    request.mark({ contactIds: [ANA], addresses: [] }, byOfficer).unwrap();
    request.confirmErasure('PRI-1', byOfficer).unwrap();
    clock.advance({ minutes: 24 * 60 });
    const both = [removal(A), removal(B, { ticketId: SECOND, ticketNumber: 'IBU-2' })];
    request.startErasure({ contactIds: [ANA], addresses: [], erased: [FIRST, SECOND], inCopy: [], texts: [] }, [{ destination: 'SLACK', copies: both.map(copyOf) }], system());
    for (const context of ERASING_CONTEXTS) request.completeStep(context, system());
    request.finishErasure(system());
    (await requests.save(request)).unwrap();
    await removals.add(both);
    requests.outbox.length = 0;
  });

  const run = (n: string, over: { round?: number; lastAttempt?: boolean; waitingSince?: Date; position?: ExternalTrace } = {}) =>
    new RemoveExternalCopy(deps).execute({ tenantId: TEST_TENANT_ID, removalId: removal(n).id, round: 1, lastAttempt: false, ...over });
  const outside = async () => (await requests.findById(requestId)).unwrap().toSnapshot().run!.external;
  const states = () => removals.all().map(({ state, reason, round }) => [state, reason, round]);

  it('is asked with what was written down of the copy, and settles the destination with the last one', async () => {
    expect(await run(A)).toBeUndefined();
    expect(asked).toEqual([{ trace: { ts: 'a' }, deleteIssue: false, position: undefined }]);
    expect(await outside()).toMatchObject([{ doneAt: null }]);
    expect(states()).toEqual([['REMOVED', null, 1], ['PENDING', null, 1]]);
    await run(B);
    expect(await outside()).toMatchObject([{ doneAt: NOW, doneBy: null }]);
    expect(removals.all()).toEqual([]); // nothing says any more where it was
    expect(requests.outbox.map(({ type }) => type)).toEqual(['privacy.request-external-copies-erased']);
  });

  it('waits when it is told to, without a limit of its own but a day', async () => {
    answer = () => Promise.resolve({ kind: 'LATER', at: LATER });
    expect(await run(A)).toEqual({ at: LATER, since: NOW, position: undefined });
    answer = () => Promise.resolve({ kind: 'LATER', at: LATER, position: { page: '2' } });
    const yesterday = new Date(NOW.getTime() - 23 * 3_600_000);
    expect(await run(A, { waitingSince: yesterday, position: { page: '1' } })).toEqual({ at: LATER, since: yesterday, position: { page: '2' } });
    expect(asked).toMatchObject([{ position: undefined }, { position: { page: '1' } }]);
    expect(states()).toEqual([['PENDING', null, 1], ['PENDING', null, 1]]);
    expect(await run(A, { waitingSince: new Date(NOW.getTime() - 24 * 3_600_000) })).toBeUndefined();
    expect(states()[0]).toEqual(['STOPPED', 'FAILED', 1]);
  });

  it('is tried again when it fails, and is for a person after the last time', async () => {
    answer = () => Promise.reject(new TypeError('ana@example.test'));
    const failure: unknown = await run(A).catch((error: unknown) => error);
    expect(String(failure)).not.toContain('ana');
    expect(states()[0]).toEqual(['PENDING', null, 1]);
    expect(await run(A, { lastAttempt: true })).toBeUndefined();
    expect(states()[0]).toEqual(['STOPPED', 'FAILED', 1]);
    expect(logger.errors).toEqual(Array.from({ length: 2 }, () => ({ event: 'external_copy_not_removed', fields: { destination: 'SLACK', removalId: removal(A).id, reason: 'TypeError' } })));
  });

  it('is for a person when the service does not let it, or when people wrote there', async () => {
    answer = () => Promise.resolve({ kind: 'STOPPED', reason: 'DISCONNECTED' });
    await run(A);
    answer = () => Promise.resolve({ kind: 'REMOVED', peopleWrote: true });
    await run(B);
    expect(states()).toEqual([['STOPPED', 'DISCONNECTED', 1], ['STOPPED', 'PEOPLE_WROTE', 1]]);
    expect(await outside()).toMatchObject([{ doneAt: null }]);
  });

  it('does nothing when it was settled by hand or asked for again', async () => {
    await run(A, { round: 2 });
    await removals.forget([removal(A).id]);
    await run(A);
    expect(asked).toEqual([]);
  });

  it('is never given up because somebody erased the others by hand: that is said once nothing of it is on its way', async () => {
    const settle = () => new SettleExternalCopies(deps).execute({ actor: officer, requestId, destination: 'SLACK', erased: true });
    answer = () => Promise.resolve({ kind: 'STOPPED', reason: 'DISCONNECTED' });
    await run(A);
    expect((await settle()).unwrapErr()).toBeInstanceOf(PersonalDataExternalCopiesPendingError);
    expect(states()).toEqual([['STOPPED', 'DISCONNECTED', 1], ['PENDING', null, 1]]);
    answer = () => Promise.resolve({ kind: 'REMOVED', peopleWrote: false });
    await run(B);
    expect(await outside()).toMatchObject([{ doneAt: null }]);
    (await settle()).unwrap();
    expect(await outside()).toMatchObject([{ doneAt: NOW, doneBy: ADA }]);
    expect(removals.all()).toEqual([]);
  });

  it('settles nothing while nobody says of another copy that it is gone', async () => {
    await removals.forget([removal(A).id]); // the officer said that they erased it, and then that it is still there
    await run(B);
    expect(await outside()).toMatchObject([{ doneAt: null }]);
  });

  it('tells the request again when that is what failed', async () => {
    await run(A);
    const save = requests.save.bind(requests);
    requests.save = () => Promise.resolve(Err(new ConcurrencyError('PersonalDataRequest', requestId)));
    await expect(run(B)).rejects.toBeInstanceOf(ConcurrencyError);
    requests.save = save;
    await run(B);
    expect(asked).toHaveLength(2); // it was not removed twice
    expect(await outside()).toMatchObject([{ doneAt: NOW }]);
  });

  it('leaves alone a request that somebody closed meanwhile', async () => {
    await run(A);
    const request = (await requests.findById(requestId)).unwrap();
    request.externalErased('SLACK', deps.contexts.create({ actor: officer })).unwrap();
    request.answer(deps.contexts.create({ actor: officer })).unwrap();
    (await requests.save(request)).unwrap();
    await run(B);
    expect(removals.all()).toEqual([]);
  });

  describe('trying again', () => {
    const retry = (actor = officer, destination: 'SLACK' | 'GMAIL' = 'SLACK') => new RetryExternalCopies(deps).execute({ actor, requestId, destination });

    it('is of the officer, and starts a new round of the ones that stopped', async () => {
      answer = () => Promise.resolve({ kind: 'STOPPED', reason: 'NOT_ALLOWED' });
      await run(A);
      expect((await retry(admin)).unwrapErr()).toBeInstanceOf(PersonalDataNotAllowedError);
      expect((await retry(officer, 'GMAIL')).unwrapErr()).toBeInstanceOf(InvalidPersonalDataRequestError);
      (await retry()).unwrap();
      expect(states()).toEqual([['PENDING', null, 2], ['PENDING', null, 1]]);
      expect(scheduler.pending().map(({ type, payload }) => ({ type, payload }))).toEqual([{ type: REMOVE_EXTERNAL_COPY_TASK, payload: { removalId: removal(A).id, round: 2 } }]);
    });

    it('starts all of them, however many there are', async () => {
      await removals.add(Array.from({ length: 450 }, (_, n) => ({ ...removal(A), id: `019a0000-0000-7000-8000-00000001${String(n).padStart(4, '0')}`, state: 'STOPPED' as const, reason: 'DISCONNECTED' as const })));
      (await retry()).unwrap();
      expect(removals.all().filter(({ state }) => state === 'STOPPED')).toEqual([]);
      expect(scheduler.pending()).toHaveLength(450);
    });
  });

  describe('of the tickets whose period is over', () => {
    const expired = (n: string, over: Partial<ExternalRemoval> = {}) => removal(n, { requestId: null, ...over });

    beforeEach(async () => {
      await removals.forget(removals.all().map(({ id }) => id));
    });

    it('leaves nothing once it is removed, whoever else wrote there', async () => {
      await removals.add([expired(A), expired(B)]);
      await run(A);
      answer = () => Promise.resolve({ kind: 'REMOVED', peopleWrote: true });
      await run(B);
      expect(removals.all()).toEqual([]);
    });

    it('shows the officer what could not be, by destination and reason, to try again or to say that it is done', async () => {
      const disconnected = { state: 'STOPPED', reason: 'DISCONNECTED' } as const;
      await removals.add([expired(A, disconnected), expired(B, disconnected), expired('c', { state: 'STOPPED', reason: 'NOT_KNOWN', destination: 'LINEAR' }), expired('d')]);
      const list = async () => (await new ListExpiredCopies(deps).execute({ actor: officer })).unwrap();
      expect((await new ListExpiredCopies(deps).execute({ actor: admin })).unwrapErr()).toBeInstanceOf(PersonalDataNotAllowedError);
      expect(await list()).toMatchObject([
        { destination: 'SLACK', reason: 'DISCONNECTED', count: 2, copies: [{ ticketNumber: 'IBU-1', place: '#support' }, {}] },
        { destination: 'LINEAR', reason: 'NOT_KNOWN', count: 1 },
      ]);
      const which = { destination: 'SLACK', reason: 'DISCONNECTED' } as const;
      for (const refused of [await new RetryExpiredCopies(deps).execute({ actor: admin, ...which }), await new SettleExpiredCopies(deps).execute({ actor: admin, ...which, ids: [removal(A).id] })])
        expect(refused.unwrapErr()).toBeInstanceOf(PersonalDataNotAllowedError);
      (await new RetryExpiredCopies(deps).execute({ actor: officer, ...which })).unwrap();
      expect(scheduler.pending().map(({ payload }) => payload)).toEqual([A, B].map((n) => ({ removalId: removal(n).id, round: 2 })));
      expect(await list()).toMatchObject([{ destination: 'LINEAR' }]);
      (await new SettleExpiredCopies(deps).execute({ actor: officer, destination: 'LINEAR', reason: 'NOT_KNOWN', ids: [removal('c').id] })).unwrap();
      expect(await list()).toEqual([]);
      expect(events.events.map(({ type, payload }) => [type, payload])).toEqual([
        ['privacy.expired-copies-retried', { destination: 'SLACK', reason: 'DISCONNECTED', copies: 2 }],
        ['privacy.expired-copies-erased', { destination: 'LINEAR', reason: 'NOT_KNOWN', copies: 1 }],
      ]);
    });

    it('is done only for the ones that the officer saw: the others stay', async () => {
      const disconnected = { state: 'STOPPED', reason: 'DISCONNECTED' } as const;
      await removals.add([expired(A, disconnected), expired(B, disconnected), expired('c', { ...disconnected, destination: 'LINEAR' }), expired('d')]);
      const ids = [A, 'c', 'd'].map((n) => removal(n).id);
      (await new SettleExpiredCopies(deps).execute({ actor: officer, destination: 'SLACK', reason: 'DISCONNECTED', ids })).unwrap();
      expect(removals.all().map(({ id }) => id)).toEqual([B, 'c', 'd'].map((n) => removal(n).id));
      expect(events.events.map(({ payload }) => payload)).toEqual([{ destination: 'SLACK', reason: 'DISCONNECTED', copies: 1 }]);
    });
  });
});
