import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { PersonalDataRequest } from '../personal-data-request.js';
import type { RequestKind } from '../personal-data-request.js';
import { InvalidPersonalDataRequestError, PersonalDataIdentityNotCheckedError, PersonalDataRequestClosedError, PersonalDataRequestNotCorrectionError } from '../privacy.errors.js';

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const [ANA, ANA_AT_HOME] = ['019a0000-0000-7000-8000-0000000000c1', '019a0000-0000-7000-8000-0000000000c2'];
const officer: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [], privacyOfficer: true };
const NOW = new Date('2027-03-10T15:00:00.000Z');

/** ADR-0191 §5: a request to correct the name or the address of a person. */
describe('a request to correct the data of a person', () => {
  let contexts: DefaultDomainContextFactory;
  const ctx = (): DomainContext => contexts.create({ actor: officer });
  const opened = (over: { kind?: RequestKind; identityCheck?: 'OTHER' | null } = {}) =>
    PersonalDataRequest.open({ kind: 'RECTIFICATION', sequence: 1, askedOn: '2027-03-08', person: { name: null, email: 'ana@example.test' }, ticket: null, identityCheck: 'OTHER', ...over }, ctx()).unwrap();
  const facts = (request: PersonalDataRequest) => request.pullEvents().map(({ type, payload }) => [type.replace('privacy.request-', ''), payload]);

  beforeEach(() => {
    contexts = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator());
  });

  it('says who the person is, without addresses in copy: there is nothing to correct in those', () => {
    const request = opened();
    request.pullEvents();
    expect(request.toSnapshot()).toMatchObject({ erasure: null, disclosure: null, freeze: null, correction: { contactIds: [], done: [] } });
    request.mark({ contactIds: [ANA], addresses: [] }, ctx()).unwrap();
    expect(facts(request)).toEqual([['person-marked', { requestId: request.id, contacts: 1, addresses: 0 }]]);
    const refused = request.mark({ contactIds: [ANA], addresses: ['ana@copy.test'] }, ctx()).unwrapErr();
    expect([refused, (refused as InvalidPersonalDataRequestError).field]).toEqual([expect.any(InvalidPersonalDataRequestError), 'copyAddresses']);
  });

  it('corrects only who was marked, once they proved who they are', () => {
    const request = opened({ identityCheck: null });
    request.mark({ contactIds: [ANA], addresses: [] }, ctx()).unwrap();
    expect(request.contactToCorrect(ANA).unwrapErr()).toBeInstanceOf(PersonalDataIdentityNotCheckedError);
    request.checkIdentity('REGISTERED_EMAIL', ctx()).unwrap();
    request.contactToCorrect(ANA).unwrap();
    expect(request.contactToCorrect(ANA_AT_HOME).unwrapErr()).toMatchObject({ code: 'INVALID_PERSONAL_DATA_REQUEST', field: 'contactId' });
    for (const kind of ['ERASURE', 'RESTRICTION', 'OBJECTION'] as const) expect(opened({ kind }).contactToCorrect(ANA).unwrapErr()).toBeInstanceOf(PersonalDataRequestNotCorrectionError);
  });

  it('writes down each correction: what was corrected and in how many tickets, never the values nor who it was', () => {
    const request = opened();
    request.mark({ contactIds: [ANA, ANA_AT_HOME], addresses: [] }, ctx()).unwrap();
    request.pullEvents();
    request.noteCorrection({ fields: ['NAME'], tickets: 2 }, ctx());
    request.noteCorrection({ fields: ['NAME', 'EMAIL'], tickets: 0 }, ctx());
    expect(request.toSnapshot().correction?.done).toEqual([{ at: NOW, by: ADA, fields: ['NAME'], tickets: 2 }, { at: NOW, by: ADA, fields: ['NAME', 'EMAIL'], tickets: 0 }]);
    expect(facts(request)).toEqual([
      ['corrected', { requestId: request.id, fields: ['NAME'], tickets: 2 }],
      ['corrected', { requestId: request.id, fields: ['NAME', 'EMAIL'], tickets: 0 }],
    ]);
  });

  it('keeps the proof and forgets who it was once it closes; one that was attended by hand is answered without any', () => {
    const request = opened();
    request.mark({ contactIds: [ANA], addresses: [] }, ctx()).unwrap();
    request.noteCorrection({ fields: ['EMAIL'], tickets: 3 }, ctx());
    request.answer(ctx()).unwrap();
    expect(request.toSnapshot()).toMatchObject({ person: null, correction: { contactIds: [], done: [{ at: NOW, by: ADA, fields: ['EMAIL'], tickets: 3 }] } });
    expect(request.contactToCorrect(ANA).unwrapErr()).toBeInstanceOf(PersonalDataRequestClosedError);
    expect(request.correctionToRead().unwrapErr()).toBeInstanceOf(PersonalDataRequestClosedError);
    opened().answer(ctx()).unwrap();
  });
});
