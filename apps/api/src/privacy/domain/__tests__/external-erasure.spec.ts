import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ERASING_CONTEXTS } from '../erasure-run.js';
import type { ExternalCopy } from '../external-erasure.js';
import { PersonalDataRequest } from '../personal-data-request.js';
import { InvalidPersonalDataRequestError, PersonalDataExternalCopiesPendingError, PersonalDataRequestClosedError, PersonalDataRequestNotErasureError } from '../privacy.errors.js';

const [ANA, ADA, TICKET, LATE] = [1, 2, 3, 4].map((n) => `019a0000-0000-7000-8000-0000000000a${n}`) as [string, string, string, string];
const scheduler: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'personal-data-erasure' };
const officer: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, privacyOfficer: true, memberships: [], teamIds: [] };
const REACH = { contactIds: [ANA], addresses: ['ana@example.test'], erased: [TICKET], inCopy: [], texts: [] };
const copy = (place: string, ticketId = TICKET, ticketNumber = 'IBU-1', byHand: ExternalCopy['byHand'] = null): ExternalCopy => ({
  id: `copy-${ticketNumber}-${place}`,
  ticketId,
  ticketNumber,
  place,
  url: `https://example.test/${place}`,
  byHand,
});

/** ADR-0191 §7: Tasuke Desk removes what it copied outside, a person what it cannot, and the request does not close before. */
describe('the copies outside Tasuke Desk', () => {
  const clock = new FakeClock(new Date('2027-03-10T15:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () => contexts.create({ actor: officer });
  let request: PersonalDataRequest;
  const external = () => request.toSnapshot().run?.external;
  const facts = () => request.pullEvents().map(({ type, payload }) => [type.replace('privacy.request-', ''), (payload as { destination?: string }).destination]);
  const open = (kind: 'ERASURE' | 'ACCESS' = 'ERASURE') =>
    PersonalDataRequest.open({ sequence: 12, kind, person: { name: null, email: 'ana@example.test' }, askedOn: '2027-03-08', identityCheck: 'OTHER', ticket: null }, ctx()).unwrap();
  const finish = () => {
    for (const context of ERASING_CONTEXTS) request.completeStep(context, ctx());
    request.finishErasure(ctx());
  };

  beforeEach(() => {
    request = open();
    request.mark({ contactIds: [ANA], addresses: [] }, ctx()).unwrap();
    request.confirmErasure('PRI-12', ctx()).unwrap();
    clock.advance({ minutes: 24 * 60 });
    request.startErasure(REACH, [{ destination: 'SLACK', copies: [copy('C1'), copy('C2')] }, { destination: 'LINEAR', copies: [] }], ctx());
    request.pullEvents();
  });

  it('are kept when it starts, only where there is one: afterwards nobody could find them', () => {
    expect(external()).toEqual([{ destination: 'SLACK', count: 2, copies: [copy('C1'), copy('C2')], doneAt: null, doneBy: null }]);
  });

  it('do not let the request be answered until somebody says that they erased them, and then only how many is kept', () => {
    finish();
    expect(request.answer(ctx()).unwrapErr()).toBeInstanceOf(PersonalDataExternalCopiesPendingError);
    facts();
    request.externalErased('SLACK', ctx()).unwrap();
    request.externalErased('SLACK', ctx()).unwrap(); // the same again
    expect(external()).toMatchObject([{ doneAt: clock.now(), doneBy: ADA }]);
    expect(facts()).toEqual([['external-copies-erased', 'SLACK']]);
    request.answer(ctx()).unwrap();
    expect(external()).toEqual([{ destination: 'SLACK', count: 2, copies: [], doneAt: clock.now(), doneBy: ADA }]);
    expect(request.externalErased('SLACK', ctx()).unwrapErr()).toBeInstanceOf(PersonalDataRequestClosedError);
  });

  it('may be marked while it still erases, and unmarked when it was a mistake', () => {
    request.externalErased('SLACK', ctx()).unwrap();
    facts();
    request.externalPending('SLACK', ctx()).unwrap();
    request.externalPending('SLACK', ctx()).unwrap();
    expect(external()).toMatchObject([{ doneAt: null, doneBy: null }]);
    expect(facts()).toEqual([['external-copies-pending', 'SLACK']]);
  });

  it('are settled by Tasuke Desk, in the name of nobody, when it removed them all', () => {
    finish();
    facts();
    const bySystem = contexts.create({ actor: scheduler });
    const both = new Set([copy('C1').id, copy('C2').id]);
    request.externalRemoved('SLACK', new Set([copy('C1').id]), bySystem);
    expect(external()).toMatchObject([{ doneAt: null }]); // nobody says of the other that it is gone
    request.externalRemoved('SLACK', both, bySystem);
    request.externalRemoved('SLACK', both, bySystem); // the last one again
    request.externalRemoved('GMAIL', both, bySystem); // there is none there
    expect(external()).toMatchObject([{ doneAt: clock.now(), doneBy: null }]);
    expect(facts()).toEqual([['external-copies-erased', 'SLACK']]);
    request.answer(ctx()).unwrap();
    request.externalRemoved('SLACK', both, bySystem);
    expect(facts()).toEqual([['answered', undefined]]);
  });

  it('wait for a person while one of them is for a person', () => {
    request.widenErasure({ ...REACH, inCopy: [LATE] }, [{ destination: 'SLACK', copies: [copy('C1', LATE, 'IBU-4', 'SOMEBODY_ELSES')] }], ctx());
    finish();
    facts();
    request.externalRemoved('SLACK', new Set([copy('C1').id, copy('C2').id]), contexts.create({ actor: scheduler }));
    expect(external()).toMatchObject([{ count: 3, doneAt: null }]);
    expect(facts()).toEqual([]);
  });

  it('are each one of its own, also in the same place: what is removed and what is for a person never stand for each other', () => {
    const mail = (id: string, byHand: ExternalCopy['byHand']): ExternalCopy => ({ id, ticketId: LATE, ticketNumber: 'IBU-4', place: 'desk@example.test', url: null, byHand });
    const copies = [mail('one', null), mail('two', null), mail('three', 'NOT_KNOWN')];
    request.widenErasure({ ...REACH, erased: [LATE] }, [{ destination: 'GMAIL', copies: [...copies, mail('four', 'NOT_KNOWN')] }], ctx());
    expect(external()?.find(({ destination }) => destination === 'GMAIL')).toMatchObject({ count: 3, copies: [copies[0], copies[1], { place: 'desk@example.test', byHand: 'NOT_KNOWN' }] });
  });

  it('may be tried again by the officer while they are pending', () => {
    request.retryExternal('SLACK', ctx()).unwrap();
    expect(facts()).toEqual([['external-copies-retried', 'SLACK']]);
    request.externalErased('SLACK', ctx()).unwrap();
    facts();
    request.retryExternal('SLACK', ctx()).unwrap(); // somebody erased them already
    expect(facts()).toEqual([]);
    expect(request.retryExternal('GMAIL', ctx()).unwrapErr()).toBeInstanceOf(InvalidPersonalDataRequestError);
  });

  it('say what the officer chose for the issues of Linear when they confirmed', () => {
    expect(request.toSnapshot().run?.issues).toBe('EMPTY');
    const other = open();
    other.mark({ contactIds: [ANA], addresses: [] }, ctx()).unwrap();
    other.confirmErasure('PRI-12', ctx(), 'DELETE').unwrap();
    expect(other.toSnapshot().run?.issues).toBe('DELETE');
  });

  it('are only those there are: neither where there is none, nor before it starts, nor of a request that is not an erasure', () => {
    const refused = request.externalErased('GMAIL', ctx()).unwrapErr();
    expect(refused).toBeInstanceOf(InvalidPersonalDataRequestError);
    expect(refused).toMatchObject({ field: 'destination' });
    expect(open().externalErased('SLACK', ctx()).unwrapErr()).toBeInstanceOf(InvalidPersonalDataRequestError);
    expect(open('ACCESS').externalPending('SLACK', ctx()).unwrapErr()).toBeInstanceOf(PersonalDataRequestNotErasureError);
  });

  it('grow with what it finds later, and a place with one more is pending again', () => {
    request.externalErased('SLACK', ctx()).unwrap();
    const found = { ...REACH, erased: [LATE] };
    request.widenErasure(found, [{ destination: 'SLACK', copies: [copy('C1', LATE, 'IBU-4')] }, { destination: 'GMAIL', copies: [copy('desk@example.test', LATE, 'IBU-4')] }], ctx());
    expect(external()).toMatchObject([
      { destination: 'SLACK', count: 3, doneAt: null, doneBy: null },
      { destination: 'GMAIL', count: 1, doneAt: null },
    ]);
    request.externalErased('SLACK', ctx()).unwrap();
    request.widenErasure({ ...REACH, inCopy: [ADA] }, [{ destination: 'SLACK', copies: [] }], ctx());
    expect(external()).toMatchObject([{ destination: 'SLACK', doneBy: ADA }, { destination: 'GMAIL' }]);
  });
});
