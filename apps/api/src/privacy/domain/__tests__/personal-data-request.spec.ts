import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { PersonalDataRequest } from '../personal-data-request.js';
import type { NewPersonalDataRequest } from '../personal-data-request.js';
import {
  InvalidPersonalDataRequestError,
  PersonalDataErasureNotDoneError,
  PersonalDataIdentityNotCheckedError,
  PersonalDataRequestClosedError,
  PersonalDataRequestNotExtendableError,
} from '../privacy.errors.js';

const OFFICER = '019a0000-0000-7000-8000-0000000000f1';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: OFFICER, tenantAdmin: false, privacyOfficer: true, memberships: [], teamIds: [] };
const clock = new FakeClock(new Date('2027-03-10T15:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = () => contexts.create({ actor });
const input: NewPersonalDataRequest = { sequence: 12, kind: 'ACCESS', person: { name: 'Ana Rojas', email: 'ana@example.test' }, askedOn: '2027-03-08', identityCheck: 'REGISTERED_EMAIL', ticket: null };
const opened = (over: Partial<NewPersonalDataRequest> = {}) => PersonalDataRequest.open({ ...input, ...over }, ctx()).unwrap();
const typesOf = (request: PersonalDataRequest) => request.peekEvents().map((event) => event.type);

describe('PersonalDataRequest (ADR-0191 §1)', () => {
  it('opens with its number and the deadline that runs from the day the person asked', () => {
    const request = opened();
    expect(request.number).toBe('PRI-12');
    expect(request.toSnapshot()).toMatchObject({ sequence: 12, askedOn: '2027-03-08', dueOn: '2027-04-07', extension: null, outcome: null, openedBy: OFFICER, openedAt: clock.now() });
  });

  it('keeps the name and the address in one form', () => {
    expect(opened({ person: { name: '  Ana  ', email: ' Ana@Example.TEST ' } }).toSnapshot().person).toEqual({ name: 'Ana', email: 'ana@example.test' });
    expect(opened({ person: { name: '   ', email: 'ana@example.test' } }).toSnapshot().person).toEqual({ name: null, email: 'ana@example.test' });
  });

  it.each([
    ['email', { person: { name: null, email: 'ana' } }],
    ['email', { person: { name: null, email: 'ana@example.test, eva@example.test' } }],
    ['name', { person: { name: 'a'.repeat(201), email: 'ana@example.test' } }],
    ['askedOn', { askedOn: '2027-03-20' }],
  ] as const)('refuses a wrong %s, naming the field and never the value', (field, over) => {
    const error = PersonalDataRequest.open({ ...input, ...over }, ctx()).unwrapErr();
    expect(error).toBeInstanceOf(InvalidPersonalDataRequestError);
    expect(error.field).toBe(field);
    expect(error.message).not.toMatch(/ana|2027/);
  });

  it('tells what happened with ids and closed facts, never who the person is', () => {
    const [event] = opened({ ticket: { id: '019a0000-0000-7000-8000-0000000000a1', number: 'IBU-7' } }).peekEvents();
    expect(event).toMatchObject({ type: 'privacy.request-opened', payload: { kind: 'ACCESS', number: 'PRI-12', ticketId: '019a0000-0000-7000-8000-0000000000a1' } });
    expect(JSON.stringify(event)).not.toMatch(/ana|Rojas/i);
  });

  it('writes down later how the identity was checked, and only when it changes', () => {
    const request = opened({ identityCheck: null });
    request.checkIdentity('PRODUCT_SIGN_IN', ctx()).unwrap();
    request.checkIdentity('PRODUCT_SIGN_IN', ctx()).unwrap();
    expect(request.toSnapshot().identityCheck).toBe('PRODUCT_SIGN_IN');
    expect(typesOf(request)).toEqual(['privacy.request-opened', 'privacy.request-identity-checked']);
  });

  it('extends once, with a reason, from the first deadline', () => {
    const request = opened();
    request.extend('COMPLEX', ctx()).unwrap();
    expect(request.toSnapshot()).toMatchObject({ dueOn: '2027-05-07', extension: { reason: 'COMPLEX', at: clock.now(), by: OFFICER } });
    const again = request.extend('MANY_REQUESTS', ctx()).unwrapErr();
    expect(again).toBeInstanceOf(PersonalDataRequestNotExtendableError);
    expect(again).toMatchObject({ reason: 'ALREADY_EXTENDED' });
    expect(typesOf(request)).toEqual(['privacy.request-opened', 'privacy.request-extended']);
  });

  it('does not extend a freeze, nor what already expired', () => {
    expect(opened({ kind: 'RESTRICTION' }).extend('COMPLEX', ctx()).unwrapErr()).toMatchObject({ reason: 'FREEZE' });
    expect(opened({ askedOn: '2027-02-08' }).extend('COMPLEX', ctx()).unwrapErr()).toMatchObject({ reason: 'EXPIRED' }); // it was due on 2027-03-08
    expect(opened({ askedOn: '2027-02-10' }).extend('COMPLEX', ctx()).isOk()).toBe(true); // due today
  });

  it('closes when it is answered, and forgets who asked', () => {
    const request = opened();
    request.answer(ctx()).unwrap();
    expect(request.isClosed).toBe(true);
    expect(request.toSnapshot()).toMatchObject({ person: null, outcome: { result: 'ANSWERED', reason: null, at: clock.now(), by: OFFICER } });
    expect(typesOf(request)).toEqual(['privacy.request-opened', 'privacy.request-answered']);
  });

  it('is not answered before the identity is checked', () => {
    expect(opened({ identityCheck: null }).answer(ctx()).unwrapErr()).toBeInstanceOf(PersonalDataIdentityNotCheckedError);
  });

  it('does not take an erasure as done because somebody says so', () => {
    expect(opened({ kind: 'ERASURE' }).answer(ctx()).unwrapErr()).toBeInstanceOf(PersonalDataErasureNotDoneError);
  });

  it('closes when it is rejected, with or without the identity checked, and forgets who asked', () => {
    const request = opened({ kind: 'ERASURE', identityCheck: null });
    request.reject('IDENTITY_NOT_PROVEN', ctx()).unwrap();
    expect(request.toSnapshot()).toMatchObject({ person: null, outcome: { result: 'REJECTED', reason: 'IDENTITY_NOT_PROVEN', by: OFFICER } });
    expect(request.peekEvents().at(-1)).toMatchObject({ type: 'privacy.request-rejected', payload: { reason: 'IDENTITY_NOT_PROVEN' } });
  });

  it('changes nothing once closed', () => {
    const request = opened();
    request.answer(ctx()).unwrap();
    for (const refused of [request.answer(ctx()), request.reject('WITHDRAWN', ctx()), request.extend('COMPLEX', ctx()), request.checkIdentity('OTHER', ctx())]) {
      expect(refused.unwrapErr()).toBeInstanceOf(PersonalDataRequestClosedError);
    }
  });
});
