import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ERASING_CONTEXTS } from '../erasure-run.js';
import type { ErasureReach } from '../erasure-run.js';
import { PersonalDataRequest } from '../personal-data-request.js';
import type { IdentityCheck, RequestKind } from '../personal-data-request.js';
import {
  InvalidPersonalDataRequestError,
  PersonalDataErasureConfirmedError,
  PersonalDataErasureNotDoneError,
  PersonalDataErasureNotStoppedError,
  PersonalDataErasureStartedError,
  PersonalDataIdentityNotCheckedError,
  PersonalDataPersonNotMarkedError,
  PersonalDataRequestNotErasureError,
} from '../privacy.errors.js';

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const ANA = '019a0000-0000-7000-8000-0000000000c1';
const [TICKET, COPY, NEW_TICKET, KEPT] = ['a1', 'a2', 'a3', 'a4'].map((n) => `019a0000-0000-7000-8000-0000000000${n}`) as [string, string, string, string];
const TEXT = '019a0000-0000-7000-8000-0000000000d1';
const officer: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [], privacyOfficer: true };
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'personal-data-erasure' };
const REACH: ErasureReach = { contactIds: [ANA], addresses: ['ana@example.test'], erased: [TICKET], inCopy: [COPY], texts: [TEXT] };

/** ADR-0191 §4: an erasure is confirmed by typing its number, starts a day later, goes context by context, and ends once nothing of the person is found. */
describe('the erasure of a request', () => {
  let clock: FakeClock;
  let request: PersonalDataRequest;
  const ctx = (actor: ActorRef = officer) => new DefaultDomainContextFactory(clock, new FakeIdGenerator()).create({ actor });
  const facts = () => request.pullEvents().map(({ type, payload }) => [type.replace('privacy.request-', ''), { ...payload, requestId: undefined }]);
  const open = (kind: RequestKind = 'ERASURE', identityCheck: IdentityCheck | null = 'OTHER') => {
    const opened = PersonalDataRequest.open({ sequence: 12, kind, person: { name: 'Ana Rojas', email: 'ana@example.test' }, askedOn: '2027-03-08', identityCheck, ticket: null }, ctx()).unwrap();
    opened.pullEvents();
    return opened;
  };
  const run = () => request.toSnapshot().run;
  const done = (...contexts: readonly (typeof ERASING_CONTEXTS)[number][]) => contexts.forEach((context) => request.completeStep(context, ctx(system)));

  beforeEach(() => {
    clock = new FakeClock(new Date('2027-03-10T15:00:00.000Z'));
    request = open();
    request.mark({ contactIds: [ANA], addresses: [] }, ctx()).unwrap();
    request.keep(KEPT, 'LEGAL_CLAIMS', ctx()).unwrap();
    request.pullEvents();
  });

  describe('confirming it', () => {
    it('takes the number of the request, typed, and starts 24 hours later', () => {
      request.confirmErasure(' pri-12 ', ctx()).unwrap();
      expect(run()).toEqual({
        issues: 'EMPTY', confirmedAt: clock.now(), confirmedBy: ADA, startsAt: new Date('2027-03-11T15:00:00.000Z'), startedAt: null, finishedAt: null, reach: null, counts: null,
        steps: ERASING_CONTEXTS.map((context) => ({ context, state: 'PENDING', at: null, remaining: null })),
        external: [],
      });
      expect(facts()).toEqual([['erasure-confirmed', { startsAt: '2027-03-11T15:00:00.000Z' }]]);
    });

    it.each(['', 'PRI-1', 'PRI-120', '12', 'yes'])('refuses %j in place of the number', (typed) => {
      const refused = request.confirmErasure(typed, ctx()).unwrapErr();
      expect(refused).toBeInstanceOf(InvalidPersonalDataRequestError);
      expect(refused).toMatchObject({ field: 'number' });
      expect(run()).toBeNull();
    });

    it('needs an erasure, somebody marked, and an identity that was checked', () => {
      expect(open('ACCESS').confirmErasure('PRI-12', ctx()).unwrapErr()).toBeInstanceOf(PersonalDataRequestNotErasureError);
      expect(open().confirmErasure('PRI-12', ctx()).unwrapErr()).toBeInstanceOf(PersonalDataPersonNotMarkedError);
      const unknown = open('ERASURE', null);
      unknown.mark({ contactIds: [ANA], addresses: [] }, ctx()).unwrap();
      expect(unknown.confirmErasure('PRI-12', ctx()).unwrapErr()).toBeInstanceOf(PersonalDataIdentityNotCheckedError);
    });

    it('leaves the plan as it was confirmed: nothing of it changes, it is not confirmed twice, and the request is not rejected', () => {
      request.confirmErasure('PRI-12', ctx()).unwrap();
      const refused = [
        request.mark({ contactIds: [], addresses: ['a@b.test'] }, ctx()), request.keep(TICKET, 'LEGAL_DUTY', ctx()), request.stopKeeping(KEPT, ctx()), request.eraseText(TEXT, ctx()), request.leaveText(TEXT, ctx()),
        request.confirmErasure('PRI-12', ctx()), request.reject('WITHDRAWN', ctx()),
      ];
      for (const result of refused) expect(result.unwrapErr()).toBeInstanceOf(PersonalDataErasureConfirmedError);
      expect(request.extend('COMPLEX', ctx()).isOk()).toBe(true); // its deadline is another matter
    });
  });

  describe('until it starts', () => {
    beforeEach(() => {
      request.confirmErasure('PRI-12', ctx()).unwrap();
      request.pullEvents();
    });

    it('may be cancelled, and the plan changes again', () => {
      request.cancelErasure(ctx()).unwrap();
      expect(run()).toBeNull();
      expect(facts()).toEqual([['erasure-cancelled', {}]]);
      request.cancelErasure(ctx()).unwrap(); // the same again
      expect(facts()).toEqual([]);
      expect(request.stopKeeping(KEPT, ctx()).isOk()).toBe(true);
    });

    it('is put aside when a ticket was opened again', () => {
      request.blockErasure(ctx(system));
      expect(run()).toBeNull();
      expect(facts()).toEqual([['erasure-blocked', {}]]);
    });

    it('is not carried out before its time, nor retried', () => {
      expect(() => request.startErasure(REACH, [], ctx(system))).toThrow();
      expect(request.retryErasure(ctx()).unwrapErr()).toBeInstanceOf(PersonalDataErasureNotStoppedError);
      expect(request.answer(ctx()).unwrapErr()).toBeInstanceOf(PersonalDataErasureNotDoneError);
    });
  });

  describe('once it starts', () => {
    beforeEach(() => {
      request.confirmErasure('PRI-12', ctx()).unwrap();
      clock.advance({ minutes: 24 * 60 });
      request.pullEvents();
      request.startErasure(REACH, [], ctx(system));
    });

    it('keeps what it reaches, says how much, and there is no way back', () => {
      expect(run()).toMatchObject({ startedAt: clock.now(), reach: REACH, counts: { tickets: 1, inCopy: 1, texts: 1 } });
      expect(facts()).toEqual([['erasure-started', { tickets: 1, inCopy: 1, texts: 1 }]]);
      for (const result of [request.cancelErasure(ctx()), request.reject('WITHDRAWN', ctx())]) expect(result.unwrapErr()).toBeInstanceOf(PersonalDataErasureStartedError);
      expect(request.mark({ contactIds: [], addresses: ['a@b.test'] }, ctx()).unwrapErr()).toBeInstanceOf(PersonalDataErasureConfirmedError);
    });

    it('goes context by context, in order, and keeps what each one answered', () => {
      facts();
      expect(request.contextsToErase()).toEqual([...ERASING_CONTEXTS]);
      done('ticketing');
      request.failStep('escalations', 3, ctx(system));
      expect(run()?.steps.slice(0, 3)).toEqual([
        { context: 'ticketing', state: 'DONE', at: clock.now(), remaining: 0 },
        { context: 'escalations', state: 'FAILED', at: clock.now(), remaining: 3 },
        { context: 'satisfaction', state: 'PENDING', at: null, remaining: null },
      ]);
      expect(facts()).toEqual([['erasure-step-done', { context: 'ticketing' }], ['erasure-step-failed', { context: 'escalations', remaining: 3 }]]);
      done('ticketing'); // said again by a second run of the same task
      expect(facts()).toEqual([]);
      expect(request.contextsToErase()[0]).toBe('escalations');
      request.failStep('escalations', null, ctx(system));
      expect(facts()).toEqual([['erasure-step-failed', { context: 'escalations', remaining: null }]]);
    });

    it('goes over every context again when it finds more of the person', () => {
      done('ticketing', 'escalations');
      facts();
      request.widenErasure(REACH, [], ctx(system)); // the same
      expect(facts()).toEqual([]);
      request.widenErasure({ ...REACH, addresses: [], erased: [NEW_TICKET], inCopy: [], texts: [] }, [], ctx(system)); // what was erased is not found any more, and stays
      expect(run()).toMatchObject({ reach: { ...REACH, erased: [TICKET, NEW_TICKET] }, counts: { tickets: 2, inCopy: 1, texts: 1 } });
      expect(request.contextsToErase()).toEqual([...ERASING_CONTEXTS]);
      expect(facts()).toEqual([['erasure-widened', { tickets: 2, inCopy: 1, texts: 1 }]]);
    });

    it('is retried by the officer while it is not finished', () => {
      request.failStep('ticketing', 1, ctx(system));
      facts();
      request.retryErasure(ctx()).unwrap();
      expect(facts()).toEqual([['erasure-retried', {}]]);
    });

    it('finishes once every context is done, and only then the request may be answered; the person is known until it is', () => {
      done(...ERASING_CONTEXTS.slice(1));
      expect(() => request.finishErasure(ctx(system))).toThrow();
      expect(request.answer(ctx()).unwrapErr()).toBeInstanceOf(PersonalDataErasureNotDoneError);
      done('ticketing');
      facts();
      request.finishErasure(ctx(system));
      expect(run()?.finishedAt).toEqual(clock.now());
      expect(facts()).toEqual([['erasure-finished', {}]]);
      request.finishErasure(ctx(system));
      expect(facts()).toEqual([]);
      expect(request.toSnapshot().person?.email).toBe('ana@example.test'); // the officer still has to tell them
      expect(request.retryErasure(ctx()).unwrapErr()).toBeInstanceOf(PersonalDataErasureNotStoppedError);
      expect(request.reject('WITHDRAWN', ctx()).unwrapErr()).toBeInstanceOf(PersonalDataErasureStartedError);

      request.answer(ctx()).unwrap();
      const closed = request.toSnapshot();
      expect(closed).toMatchObject({ person: null, outcome: { result: 'ANSWERED', by: ADA }, erasure: { contactIds: [], addresses: [], texts: [], kept: [{ ticketId: KEPT }] } });
      expect(closed.run).toMatchObject({ confirmedBy: ADA, finishedAt: clock.now(), reach: null, counts: { tickets: 1, inCopy: 1, texts: 1 } }); // the proof, without which tickets were theirs
      expect(closed.run?.steps.every(({ state }) => state === 'DONE')).toBe(true);
      expect(JSON.stringify(closed)).not.toMatch(new RegExp(`ana|${ANA}|${TICKET}|${COPY}`, 'i'));
    });
  });
});
