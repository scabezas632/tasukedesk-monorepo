import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { MAX_EXTRACT, MAX_FILE_ATTEMPTS, storedFileOf } from '../data-file.js';
import { PersonalDataRequest } from '../personal-data-request.js';
import type { NewPersonalDataRequest } from '../personal-data-request.js';
import {
  InvalidPersonalDataRequestError,
  PersonalDataFileNotReadyError,
  PersonalDataIdentityNotCheckedError,
  PersonalDataPersonNotMarkedError,
  PersonalDataRequestClosedError,
  PersonalDataRequestNotDisclosureError,
  PersonalDataRequestNotErasureError,
} from '../privacy.errors.js';

const OFFICER = '019a0000-0000-7000-8000-0000000000f1';
const ANA = '019a0000-0000-7000-8000-0000000000c1';
const EVA = '019a0000-0000-7000-8000-0000000000c2';
const officer: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: OFFICER, tenantAdmin: false, privacyOfficer: true, memberships: [], teamIds: [] };
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'personal-data-file' };
const COUNTS = { tickets: 2, messages: 7, files: 1, withheld: 3 };

describe('the file with the data of a person (ADR-0191 §3)', () => {
  let clock: FakeClock;
  let contexts: DefaultDomainContextFactory;
  const ctx = (actor: ActorRef = officer) => contexts.create({ actor });
  const input: NewPersonalDataRequest = { sequence: 12, kind: 'ACCESS', person: { name: 'Ana Rojas', email: 'ana@example.test' }, askedOn: '2027-03-08', identityCheck: 'REGISTERED_EMAIL', ticket: null };
  /** As the store would give it back: without the events of what came before. */
  const again = (request: PersonalDataRequest) => PersonalDataRequest.fromSnapshot(request.toSnapshot());
  const opened = (over: Partial<NewPersonalDataRequest> = {}) => again(PersonalDataRequest.open({ ...input, ...over }, ctx()).unwrap());
  const marked = (over: Partial<NewPersonalDataRequest> = {}) => {
    const request = opened(over);
    request.mark({ contactIds: [ANA], addresses: ['ana.rojas@example.test'] }, ctx()).unwrap();
    return again(request);
  };
  const asked = () => {
    const request = marked();
    request.askFile('es', ctx()).unwrap();
    return again(request);
  };
  const ready = () => {
    const request = asked();
    request.fileReady(fileOf(request)!.id, { attempt: 1, size: 2048, counts: COUNTS }, ctx(system));
    return again(request);
  };
  const fileOf = (request: PersonalDataRequest) => request.toSnapshot().disclosure?.file ?? null;
  const facts = (request: PersonalDataRequest) => request.peekEvents().map(({ type, payload }) => [type.replace('privacy.request-', ''), payload]);

  beforeEach(() => {
    clock = new FakeClock(new Date('2027-03-10T15:00:00.000Z'));
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  });

  it.each(['ACCESS', 'PORTABILITY'] as const)('a request of kind %s says who the person is, as an erasure does', (kind) => {
    expect(opened({ kind }).toSnapshot()).toMatchObject({ erasure: null, disclosure: { contactIds: [], addresses: [], extract: '', file: null } });
    const request = marked({ kind });
    expect(request.toSnapshot().disclosure).toMatchObject({ contactIds: [ANA], addresses: ['ana.rojas@example.test'] });
  });

  it('marks nobody twice, and tells how many, never who', () => {
    const request = opened();
    request.mark({ contactIds: [ANA], addresses: [] }, ctx()).unwrap();
    request.mark({ contactIds: [ANA], addresses: [] }, ctx()).unwrap();
    expect(facts(request)).toEqual([['person-marked', { requestId: request.id, contacts: 1, addresses: 0 }]]);
    expect(JSON.stringify(facts(request))).not.toContain(ANA);
  });

  it.each(['RECTIFICATION', 'OBJECTION'] as const)('a request of kind %s has nobody marked', (kind) => {
    expect(opened({ kind }).mark({ contactIds: [ANA], addresses: [] }, ctx()).unwrapErr()).toBeInstanceOf(PersonalDataRequestNotErasureError);
  });

  it.each(['RECTIFICATION', 'RESTRICTION', 'OBJECTION'] as const)('a request of kind %s has no file', (kind) => {
    const request = opened({ kind });
    expect(request.toSnapshot().disclosure).toBeNull();
    expect(request.writeExtract('x', ctx()).unwrapErr()).toBeInstanceOf(PersonalDataRequestNotDisclosureError);
    expect(request.askFile('es', ctx()).unwrapErr()).toBeInstanceOf(PersonalDataRequestNotDisclosureError);
  });

  it('an erasure has no file either', () => {
    const request = opened({ kind: 'ERASURE' });
    expect(request.toSnapshot().disclosure).toBeNull();
    expect(request.askFile('es', ctx()).unwrapErr()).toBeInstanceOf(PersonalDataRequestNotDisclosureError);
  });

  it('is prepared only for somebody whose identity was checked and who is marked', () => {
    expect(marked({ identityCheck: null }).askFile('es', ctx()).unwrapErr()).toBeInstanceOf(PersonalDataIdentityNotCheckedError);
    expect(opened().askFile('es', ctx()).unwrapErr()).toBeInstanceOf(PersonalDataPersonNotMarkedError);
  });

  it('is being prepared once it is asked for, and asking again meanwhile changes nothing', () => {
    const request = marked();
    request.askFile('en', ctx()).unwrap();
    const file = fileOf(request);
    expect(file).toEqual({ id: expect.any(String) as string, language: 'en', state: 'PREPARING', askedAt: clock.now(), askedBy: OFFICER, endedAt: null, expiresAt: null, size: null, counts: null, downloads: 0, attempts: 0, attempt: null });
    request.askFile('es', ctx()).unwrap();
    expect(fileOf(request)).toEqual(file);
    expect(facts(request)).toEqual([['file-asked', { requestId: request.id, language: 'en' }]]);
  });

  it('once ready it may be downloaded for seven days, and each download is a fact', () => {
    const request = asked();
    expect(request.fileToDownload(ctx()).unwrapErr()).toBeInstanceOf(PersonalDataFileNotReadyError);
    request.fileReady(fileOf(request)!.id, { attempt: 1, size: 2048, counts: COUNTS }, ctx(system));
    expect(fileOf(request)).toMatchObject({ state: 'READY', size: 2048, counts: COUNTS, endedAt: clock.now(), expiresAt: new Date('2027-03-17T15:00:00.000Z') });
    expect(request.fileToDownload(ctx()).unwrap()).toMatchObject({ id: fileOf(request)!.id });
    request.fileToDownload(ctx()).unwrap();
    expect(fileOf(request)?.downloads).toBe(2);
    expect(facts(request)).toEqual([
      ['file-ready', { requestId: request.id, ...COUNTS }],
      ['file-downloaded', { requestId: request.id }],
      ['file-downloaded', { requestId: request.id }],
    ]);
  });

  it('is not given once its seven days are over, even if nobody deleted it yet', () => {
    const request = ready();
    clock.advance({ minutes: 7 * 24 * 60 });
    expect(request.fileToDownload(ctx()).unwrapErr()).toBeInstanceOf(PersonalDataFileNotReadyError);
  });

  it('says that it could not be prepared, and may be asked for again with another id', () => {
    const request = asked();
    const first = fileOf(request)!.id;
    request.fileFailed(first, ctx(system));
    expect(fileOf(request)).toMatchObject({ state: 'FAILED', endedAt: clock.now() });
    request.askFile('es', ctx()).unwrap();
    expect(fileOf(request)).toMatchObject({ state: 'PREPARING' });
    expect(fileOf(request)!.id).not.toBe(first);
    expect(facts(request).map(([what]) => what)).toEqual(['file-failed', 'file-asked']);
  });

  it('takes no result of a file that is not the one being prepared', () => {
    const request = asked();
    request.fileReady('019a0000-0000-7000-8000-00000000dead', { attempt: 1, size: 1, counts: COUNTS }, ctx(system));
    request.fileFailed('019a0000-0000-7000-8000-00000000dead', ctx(system));
    request.fileDeleted('019a0000-0000-7000-8000-00000000dead', ctx(system));
    expect(fileOf(request)?.state).toBe('PREPARING');
    expect(request.hasChanges).toBe(false);
  });

  it('counts who begins to write it, never the same number twice, and only while it is being prepared', () => {
    const request = asked();
    const { id } = fileOf(request)!;
    expect([request.fileAttempted(id), request.fileAttempted(id), request.fileAttempted('019a0000-0000-7000-8000-00000000dead')]).toEqual([1, 2, undefined]);
    expect(fileOf(request)?.attempts).toBe(2);
    for (let time = 3; time <= MAX_FILE_ATTEMPTS; time += 1) expect(request.fileAttempted(id)).toBe(time);
    expect(request.fileAttempted(id)).toBeUndefined();
    request.fileFailed(id, ctx(system));
    expect(request.fileAttempted(id)).toBeUndefined();
  });

  it('is the one of the try that ended first: no other changes it, nor fails it', () => {
    const request = ready();
    const first = fileOf(request)!;
    expect(first.attempt).toBe(1);
    request.fileReady(first.id, { attempt: 2, size: 4096, counts: { ...COUNTS, messages: 9 } }, ctx(system));
    request.fileFailed(first.id, ctx(system));
    expect(fileOf(request)).toEqual(first);
    expect(request.hasChanges).toBe(false);
  });

  it('keeps that it existed once it is deleted, not what it was', () => {
    const request = ready();
    request.fileDeleted(fileOf(request)!.id, ctx(system));
    expect(fileOf(request)).toMatchObject({ state: 'DELETED', counts: COUNTS, downloads: 0 });
    expect(storedFileOf(request.toSnapshot().disclosure)).toBeNull();
    expect(facts(request)).toEqual([['file-deleted', { requestId: request.id }]]);
  });

  describe('the extract of what is internal', () => {
    it('is what the officer wrote, without blanks around, and no fact carries it', () => {
      const request = opened();
      request.writeExtract('  We noted that you prefer to be called in the morning.\r\n', ctx()).unwrap();
      request.writeExtract('We noted that you prefer to be called in the morning.', ctx()).unwrap();
      expect(request.toSnapshot().disclosure?.extract).toBe('We noted that you prefer to be called in the morning.');
      expect(facts(request)).toEqual([['extract-written', { requestId: request.id }]]);
    });

    it('has a limit, and the refusal names the field only', () => {
      const error = opened().writeExtract('a'.repeat(MAX_EXTRACT + 1), ctx()).unwrapErr();
      expect(error).toBeInstanceOf(InvalidPersonalDataRequestError);
      expect((error as InvalidPersonalDataRequestError).field).toBe('extract');
    });
  });

  it('forgets what was told of the internal texts when somebody is not the person any more, which may be about them, and keeps it when somebody is added', () => {
    const request = opened();
    request.mark({ contactIds: [ANA], addresses: ['ana@home.test'] }, ctx()).unwrap();
    request.writeExtract('She called twice', ctx()).unwrap();
    request.mark({ contactIds: [ANA, EVA], addresses: ['ana@home.test'] }, ctx()).unwrap();
    expect(request.toSnapshot().disclosure?.extract).toBe('She called twice');
    request.mark({ contactIds: [ANA], addresses: ['ana@home.test'] }, ctx()).unwrap();
    expect(request.toSnapshot().disclosure?.extract).toBe('');
    request.writeExtract('She called twice', ctx()).unwrap();
    request.mark({ contactIds: [ANA], addresses: [] }, ctx()).unwrap();
    expect(request.toSnapshot().disclosure?.extract).toBe('');
  });

  it.each([
    ['who the person is', (request: PersonalDataRequest) => request.mark({ contactIds: [], addresses: ['ana@example.test'] }, ctx())],
    ['the extract', (request: PersonalDataRequest) => request.writeExtract('Something else', ctx())],
  ])('a file that says something else than %s is not the file any more', (_what, change) => {
    const request = ready();
    change(request).unwrap();
    expect(fileOf(request)).toBeNull();
    expect(facts(request).map(([what]) => what)).toContain('file-deleted');
  });

  it('forgets the person, the extract and the file when it closes, and keeps the proof', () => {
    const request = ready();
    request.writeExtract('Something', ctx()).unwrap();
    request.askFile('es', ctx()).unwrap();
    request.fileReady(fileOf(request)!.id, { attempt: 1, size: 10, counts: COUNTS }, ctx(system));
    request.fileToDownload(ctx()).unwrap();
    request.answer(ctx()).unwrap();
    expect(request.toSnapshot()).toMatchObject({ person: null, disclosure: { contactIds: [], addresses: [], extract: '', file: { state: 'DELETED', counts: COUNTS, downloads: 1 } } });
    expect(request.writeExtract('x', ctx()).unwrapErr()).toBeInstanceOf(PersonalDataRequestClosedError);
    expect(request.askFile('es', ctx()).unwrapErr()).toBeInstanceOf(PersonalDataRequestClosedError);
    expect(request.fileToDownload(ctx()).unwrapErr()).toBeInstanceOf(PersonalDataRequestClosedError);
  });

  it('may be answered without a file, as when there is nothing of the person', () => {
    const request = opened();
    request.answer(ctx()).unwrap();
    expect(request.toSnapshot()).toMatchObject({ outcome: { result: 'ANSWERED' }, disclosure: { file: null } });
  });
});
