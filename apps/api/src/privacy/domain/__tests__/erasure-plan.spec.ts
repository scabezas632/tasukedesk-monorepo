import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { MAX_MARKS } from '../erasure-plan.js';
import { PersonalDataRequest } from '../personal-data-request.js';
import type { RequestKind } from '../personal-data-request.js';
import { InvalidPersonalDataRequestError, PersonalDataRequestClosedError, PersonalDataRequestNotErasureError } from '../privacy.errors.js';

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const [ANA, ANA_AT_HOME] = ['019a0000-0000-7000-8000-0000000000c1', '019a0000-0000-7000-8000-0000000000c2'];
const [TICKET, OTHER_TICKET] = ['019a0000-0000-7000-8000-0000000000a1', '019a0000-0000-7000-8000-0000000000a2'];
const TEXT = '019a0000-0000-7000-8000-0000000000d1';
const NOW = new Date('2027-03-10T15:00:00.000Z');
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [], privacyOfficer: true };
const ctx = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator()).create({ actor });

const open = (kind: RequestKind = 'ERASURE'): PersonalDataRequest => {
  const request = PersonalDataRequest.open({ sequence: 12, kind, person: { name: 'Ana Rojas', email: 'ana@example.test' }, askedOn: '2027-03-08', identityCheck: 'OTHER', ticket: null }, ctx).unwrap();
  request.pullEvents();
  return request;
};
const facts = (request: PersonalDataRequest) => request.pullEvents().map(({ type, payload }) => ({ type, payload }));

describe('what an erasure takes (ADR-0191 §1, §4)', () => {
  it('starts with nobody marked, and only an erasure has a plan', () => {
    expect(open().toSnapshot().erasure).toEqual({ contactIds: [], addresses: [], kept: [], texts: [] });
    expect(open('ACCESS').toSnapshot().erasure).toBeNull();
  });

  it('keeps which contacts and which addresses are theirs, each once, and says only how many in its event', () => {
    const request = open();
    request.mark({ contactIds: [ANA_AT_HOME, ANA, ANA], addresses: [' Ana.Rojas@Example.test ', 'ana.rojas@example.test'] }, ctx).unwrap();
    expect(request.toSnapshot().erasure).toEqual({ contactIds: [ANA, ANA_AT_HOME], addresses: ['ana.rojas@example.test'], kept: [], texts: [] });
    expect(facts(request)).toEqual([{ type: 'privacy.request-person-marked', payload: { requestId: request.id, contacts: 2, addresses: 1 } }]);
    request.mark({ contactIds: [ANA, ANA_AT_HOME], addresses: ['ana.rojas@example.test'] }, ctx).unwrap(); // the same again
    expect(request.hasChanges).toBe(false);
    request.mark({ contactIds: [], addresses: [] }, ctx).unwrap(); // it was not them
    expect(request.toSnapshot().erasure).toMatchObject({ contactIds: [], addresses: [] });
  });

  it.each([
    ['what is not an address', { contactIds: [], addresses: ['ana'] }, 'copyAddresses'],
    ['more contacts than one person has', { contactIds: Array.from({ length: MAX_MARKS + 1 }, (_, i) => `019a0000-0000-7000-8000-${String(i).padStart(12, '0')}`), addresses: [] }, 'contactIds'],
    ['more addresses than one person has', { contactIds: [], addresses: Array.from({ length: MAX_MARKS + 1 }, (_, i) => `a${i}@example.test`) }, 'copyAddresses'],
  ])('refuses %s', (_, marks, field) => {
    const request = open();
    const refused = request.mark(marks, ctx).unwrapErr();
    expect(refused).toBeInstanceOf(InvalidPersonalDataRequestError);
    expect(refused).toMatchObject({ field });
    expect(request.hasChanges).toBe(false);
  });

  it('leaves a ticket out with its reason, one by one, and takes it back', () => {
    const request = open();
    request.keep(TICKET, 'LEGAL_CLAIMS', ctx).unwrap();
    request.keep(OTHER_TICKET, 'LEGAL_DUTY', ctx).unwrap();
    request.keep(TICKET, 'LEGAL_CLAIMS', ctx).unwrap(); // the same again
    expect(request.toSnapshot().erasure?.kept).toEqual([
      { ticketId: TICKET, reason: 'LEGAL_CLAIMS', at: NOW, by: ADA },
      { ticketId: OTHER_TICKET, reason: 'LEGAL_DUTY', at: NOW, by: ADA },
    ]);
    request.keep(TICKET, 'LEGAL_DUTY', ctx).unwrap(); // for another reason
    request.stopKeeping(OTHER_TICKET, ctx).unwrap();
    request.stopKeeping(OTHER_TICKET, ctx).unwrap();
    expect(request.toSnapshot().erasure?.kept).toEqual([{ ticketId: TICKET, reason: 'LEGAL_DUTY', at: NOW, by: ADA }]);
    expect(facts(request)).toEqual([
      { type: 'privacy.request-ticket-kept', payload: { requestId: request.id, ticketId: TICKET, reason: 'LEGAL_CLAIMS' } },
      { type: 'privacy.request-ticket-kept', payload: { requestId: request.id, ticketId: OTHER_TICKET, reason: 'LEGAL_DUTY' } },
      { type: 'privacy.request-ticket-kept', payload: { requestId: request.id, ticketId: TICKET, reason: 'LEGAL_DUTY' } },
      { type: 'privacy.request-ticket-not-kept', payload: { requestId: request.id, ticketId: OTHER_TICKET } },
    ]);
  });

  it('takes a text of somebody else that names them, one by one, and leaves it again', () => {
    const request = open();
    request.eraseText(TEXT, ctx).unwrap();
    request.eraseText(TEXT, ctx).unwrap(); // the same again
    expect(request.toSnapshot().erasure?.texts).toEqual([TEXT]);
    request.leaveText(TEXT, ctx).unwrap();
    request.leaveText(TEXT, ctx).unwrap();
    expect(request.toSnapshot().erasure?.texts).toEqual([]);
    expect(facts(request)).toEqual([
      { type: 'privacy.request-text-chosen', payload: { requestId: request.id, textId: TEXT } },
      { type: 'privacy.request-text-not-chosen', payload: { requestId: request.id, textId: TEXT } },
    ]);
    const access = open('ACCESS');
    for (const refused of [access.eraseText(TEXT, ctx), access.leaveText(TEXT, ctx)]) expect(refused.unwrapErr()).toBeInstanceOf(PersonalDataRequestNotErasureError);
  });

  it('is only for an erasure that is open', () => {
    const marks = { contactIds: [ANA], addresses: [] };
    const correction = open('RECTIFICATION');
    for (const refused of [correction.mark(marks, ctx), correction.keep(TICKET, 'LEGAL_DUTY', ctx), correction.stopKeeping(TICKET, ctx)]) expect(refused.unwrapErr()).toBeInstanceOf(PersonalDataRequestNotErasureError);
    const closed = open();
    closed.reject('WITHDRAWN', ctx).unwrap();
    for (const refused of [closed.mark(marks, ctx), closed.keep(TICKET, 'LEGAL_DUTY', ctx), closed.stopKeeping(TICKET, ctx)]) expect(refused.unwrapErr()).toBeInstanceOf(PersonalDataRequestClosedError);
  });

  it('forgets who they are when it closes, and keeps what was left out and why', () => {
    const request = open();
    request.mark({ contactIds: [ANA], addresses: ['ana.rojas@example.test'] }, ctx).unwrap();
    request.keep(TICKET, 'LEGAL_DUTY', ctx).unwrap();
    request.eraseText(TEXT, ctx).unwrap();
    request.reject('WITHDRAWN', ctx).unwrap();
    expect(request.toSnapshot()).toMatchObject({ person: null, erasure: { contactIds: [], addresses: [], texts: [], kept: [{ ticketId: TICKET, reason: 'LEGAL_DUTY' }] } });
  });
});
