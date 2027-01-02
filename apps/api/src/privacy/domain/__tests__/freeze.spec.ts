import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { PersonalDataRequest } from '../personal-data-request.js';
import type { RequestKind } from '../personal-data-request.js';
import {
  InvalidPersonalDataRequestError,
  PersonalDataFreezeNotDoneError,
  PersonalDataFrozenError,
  PersonalDataIdentityNotCheckedError,
  PersonalDataPersonNotMarkedError,
  PersonalDataRequestClosedError,
  PersonalDataRequestNotFreezeError,
} from '../privacy.errors.js';

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const [ANA, ANA_AT_HOME] = ['019a0000-0000-7000-8000-0000000000c1', '019a0000-0000-7000-8000-0000000000c2'];
const [TICKET, OTHER_TICKET] = ['019a0000-0000-7000-8000-0000000000a1', '019a0000-0000-7000-8000-0000000000a2'];
const NOW = new Date('2027-03-10T15:00:00.000Z');
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [], privacyOfficer: true };
const ctx = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator()).create({ actor });

const open = (kind: RequestKind = 'RESTRICTION', identityCheck: 'OTHER' | null = 'OTHER'): PersonalDataRequest => {
  const request = PersonalDataRequest.open({ sequence: 12, kind, person: { name: 'Ana Rojas', email: 'ana@example.test' }, askedOn: '2027-03-08', identityCheck, ticket: null }, ctx).unwrap();
  request.pullEvents();
  return request;
};
const marked = (...contactIds: string[]): PersonalDataRequest => {
  const request = open();
  expectOk(request.mark({ contactIds, addresses: [] }, ctx));
  request.pullEvents();
  return request;
};
const facts = (request: PersonalDataRequest) => request.pullEvents().map(({ type, payload }) => ({ type, payload }));

describe('freezing the data of a person (ADR-0191 §5)', () => {
  it('starts with nobody marked and nothing frozen, and only who asks for it has a freeze', () => {
    expect(open().toSnapshot().freeze).toEqual({ contactIds: [], addresses: [], accepted: [], done: null });
    for (const kind of ['ACCESS', 'PORTABILITY', 'RECTIFICATION', 'ERASURE', 'OBJECTION'] as const) expect(open(kind).toSnapshot().freeze).toBeNull();
  });

  it('keeps which contacts are theirs, and refuses an address that is only in copy: it belongs to the ticket of somebody else', () => {
    const request = open();
    expectOk(request.mark({ contactIds: [ANA_AT_HOME, ANA], addresses: [] }, ctx));
    expect(request.toSnapshot().freeze).toMatchObject({ contactIds: [ANA, ANA_AT_HOME] });
    expect(facts(request)).toEqual([{ type: 'privacy.request-person-marked', payload: { requestId: request.id, contacts: 2, addresses: 0 } }]);
    const refused = request.mark({ contactIds: [ANA], addresses: ['ana@home.test'] }, ctx).unwrapErr();
    expect(refused).toBeInstanceOf(InvalidPersonalDataRequestError);
    expect(refused).toMatchObject({ field: 'copyAddresses' });
  });

  it('writes down which open tickets the person accepts to go on with, one by one, and takes it back', () => {
    const request = marked(ANA);
    for (const ticketId of [TICKET, OTHER_TICKET, TICKET]) expectOk(request.acceptTicket(ticketId, ctx)); // the last one, again
    expect(request.toSnapshot().freeze?.accepted).toEqual([{ ticketId: TICKET, at: NOW, by: ADA }, { ticketId: OTHER_TICKET, at: NOW, by: ADA }]);
    for (const ticketId of [OTHER_TICKET, OTHER_TICKET]) expectOk(request.stopAccepting(ticketId, ctx));
    expect(request.toSnapshot().freeze?.accepted).toEqual([{ ticketId: TICKET, at: NOW, by: ADA }]);
    expect(facts(request)).toEqual([
      { type: 'privacy.request-ticket-accepted', payload: { requestId: request.id, ticketId: TICKET } },
      { type: 'privacy.request-ticket-accepted', payload: { requestId: request.id, ticketId: OTHER_TICKET } },
      { type: 'privacy.request-ticket-not-accepted', payload: { requestId: request.id, ticketId: OTHER_TICKET } },
    ]);
  });

  it('forgets what was accepted when who the person is changes: it may be of somebody else', () => {
    const request = marked(ANA, ANA_AT_HOME);
    expectOk(request.acceptTicket(TICKET, ctx));
    expectOk(request.mark({ contactIds: [ANA], addresses: [] }, ctx));
    expect(request.toSnapshot().freeze?.accepted).toEqual([]);
  });

  it('is done once, by whoever did it, and says only how many', () => {
    const request = marked(ANA);
    expectOk(request.freeze({ tickets: 4, goingOn: 1 }, ctx));
    expectOk(request.freeze({ tickets: 9, goingOn: 9 }, ctx)); // again: nothing changes
    expect(request.toSnapshot().freeze?.done).toEqual({ at: NOW, by: ADA, tickets: 4, goingOn: 1 });
    expect(facts(request)).toEqual([{ type: 'privacy.request-frozen', payload: { requestId: request.id, contacts: 1, tickets: 4, goingOn: 1 } }]);
  });

  it('is refused while nobody knows that it is them, or who they are', () => {
    const unchecked = open('RESTRICTION', null);
    expectOk(unchecked.mark({ contactIds: [ANA], addresses: [] }, ctx));
    expect(unchecked.freeze({ tickets: 0, goingOn: 0 }, ctx).unwrapErr()).toBeInstanceOf(PersonalDataIdentityNotCheckedError);
    expect(open().freeze({ tickets: 0, goingOn: 0 }, ctx).unwrapErr()).toBeInstanceOf(PersonalDataPersonNotMarkedError);
  });

  it('once done, does not change who it is of nor is rejected, and a ticket may still be accepted', () => {
    const request = marked(ANA);
    expectOk(request.freeze({ tickets: 2, goingOn: 0 }, ctx));
    expect(request.mark({ contactIds: [ANA_AT_HOME], addresses: [] }, ctx).unwrapErr()).toBeInstanceOf(PersonalDataFrozenError);
    expect(request.reject('WITHDRAWN', ctx).unwrapErr()).toBeInstanceOf(PersonalDataFrozenError);
    expectOk(request.acceptTicket(TICKET, ctx));
  });

  it('is not done any more when one of them is unfrozen while it is open: it may be done again, or be about somebody else', () => {
    const request = marked(ANA, ANA_AT_HOME);
    request.unfrozen(ANA, ctx); // nothing was done yet
    expectOk(request.freeze({ tickets: 3, goingOn: 1 }, ctx));
    request.pullEvents();
    request.unfrozen(TICKET, ctx); // not one of them
    expect(facts(request)).toEqual([]);
    request.unfrozen(ANA, ctx);
    expect(request.toSnapshot().freeze).toMatchObject({ contactIds: [ANA, ANA_AT_HOME], done: null });
    expect(facts(request)).toEqual([{ type: 'privacy.request-unfrozen', payload: { requestId: request.id } }]);
    expect(request.answer(ctx).unwrapErr()).toBeInstanceOf(PersonalDataFreezeNotDoneError);
    expectOk(request.mark({ contactIds: [ANA_AT_HOME], addresses: [] }, ctx));
    expectOk(request.freeze({ tickets: 2, goingOn: 0 }, ctx));
    expectOk(request.answer(ctx));
    request.pullEvents();
    request.unfrozen(ANA_AT_HOME, ctx); // closed: it is the proof of what was done
    expect([request.toSnapshot().freeze?.done, facts(request)]).toEqual([{ at: NOW, by: ADA, tickets: 2, goingOn: 0 }, []]);
  });

  it('is answered only once it is done, and then forgets who they were and which tickets', () => {
    const request = marked(ANA);
    expect(request.answer(ctx).unwrapErr()).toBeInstanceOf(PersonalDataFreezeNotDoneError);
    expectOk(request.acceptTicket(TICKET, ctx));
    expectOk(request.freeze({ tickets: 2, goingOn: 1 }, ctx));
    expectOk(request.answer(ctx));
    expect(request.toSnapshot()).toMatchObject({ person: null, freeze: { contactIds: [], addresses: [], accepted: [], done: { at: NOW, by: ADA, tickets: 2, goingOn: 1 } } });
  });

  it('is rejected while it is not done', () => {
    const request = marked(ANA);
    expectOk(request.reject('NOT_OURS', ctx));
    expect(request.toSnapshot().freeze).toEqual({ contactIds: [], addresses: [], accepted: [], done: null });
  });

  it('is refused to another kind of request, and to one that is closed', () => {
    const closed = marked(ANA);
    expectOk(closed.reject('NOT_OURS', ctx));
    for (const [request, error] of [[open('ERASURE'), PersonalDataRequestNotFreezeError], [closed, PersonalDataRequestClosedError]] as const) {
      const refused = [request.freezeToRead(), request.acceptTicket(TICKET, ctx), request.stopAccepting(TICKET, ctx), request.freeze({ tickets: 0, goingOn: 0 }, ctx)];
      for (const result of refused) expect(result.unwrapErr()).toBeInstanceOf(error);
    }
    expect(closed.mark({ contactIds: [ANA], addresses: [] }, ctx).unwrapErr()).toBeInstanceOf(PersonalDataRequestClosedError);
  });
});
