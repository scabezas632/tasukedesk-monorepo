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
const officer: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, privacyOfficer: true, memberships: [], teamIds: [] };
const REACH = { contactIds: [ANA], addresses: ['ana@example.test'], erased: [TICKET], inCopy: [], texts: [] };
const copy = (place: string, ticketId = TICKET, ticketNumber = 'IBU-1'): ExternalCopy => ({ ticketId, ticketNumber, place, url: `https://example.test/${place}` });

/** ADR-0191 §7: what is copied outside Tasuke Desk is erased by hand, and the request does not close before. */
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
