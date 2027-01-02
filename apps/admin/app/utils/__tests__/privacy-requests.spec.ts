import { beforeEach, describe, expect, it } from 'vitest';
import { i18n } from '../../test-support/setup';
import { correction, dataFile, disclosure, freeze, FROZEN, NOW, officer, outside, preview, request, run, steps } from '../../components/privacy/__tests__/privacy-fixtures';
import { setDisplayTimeZone } from '../format';
import { daysLeft, dueWords, mayExtend, missingForFile, missingForPerson, missingOf, privacyRequestOf, progressOf } from '../privacy-requests';

const t = i18n.global.t;
beforeEach(() => setDisplayTimeZone('UTC'));

describe('what a personal data request waits for', () => {
  it.each([
    ['its identity is not checked', request({ identityCheck: null }), 'CHECK_IDENTITY'],
    ['nobody confirmed it', request(), 'CONFIRM'],
    ['another kind, to be answered by hand', request({ kind: 'OBJECTION' }), 'ANSWER'],
    ['it is to freeze the data, and nobody did', request({ kind: 'RESTRICTION' }), 'FREEZE'],
    ['the data are frozen', request({ kind: 'RESTRICTION', frozen: FROZEN }), 'ANSWER'],
    ['it is to correct the data, and nobody did', request({ kind: 'RECTIFICATION' }), 'CORRECT'],
    ['something was corrected', request({ kind: 'RECTIFICATION', corrected: [{ at: FROZEN.at, by: officer, fields: ['NAME'], tickets: 2 }] }), 'ANSWER'],
    ['it is to see the data, and nobody asked for the file', request({ kind: 'ACCESS' }), 'FILE'],
    ['it is to take the data away, and nobody asked for the file', request({ kind: 'PORTABILITY' }), 'FILE'],
    ['the file is being written', request({ kind: 'ACCESS', file: dataFile({ state: 'PREPARING', endedAt: null, expiresAt: null, size: null, counts: null }) }), 'PREPARING'],
    ['the file failed', request({ kind: 'ACCESS', file: dataFile({ state: 'FAILED', expiresAt: null, size: null, counts: null }) }), 'FILE_FAILED'],
    ['the file is ready', request({ kind: 'ACCESS', file: dataFile() }), 'ANSWER'],
    ['the file was deleted and nobody took it', request({ kind: 'ACCESS', file: dataFile({ state: 'DELETED' }) }), 'FILE'],
    ['the file was deleted once somebody took it', request({ kind: 'ACCESS', file: dataFile({ state: 'DELETED', downloads: 1 }) }), 'ANSWER'],
    ['it was confirmed and waits for its hour', request({ run: run() }), 'WAITING'],
    ['its hour came a moment ago', request({ run: run({ startsAt: '2027-01-20T14:55:00.000Z' }) }), 'WAITING'],
    ['its hour passed and nothing began', request({ run: run({ startsAt: '2027-01-20T14:00:00.000Z' }) }), 'STOPPED'],
    ['it goes', request({ run: run({ startedAt: '2027-01-20T14:00:00.000Z' }) }), 'ERASING'],
    ['one part failed', request({ run: run({ startedAt: '2027-01-20T14:00:00.000Z', steps: [{ context: 'ticketing', state: 'FAILED', at: '2027-01-20T14:01:00.000Z', remaining: 3 }] }) }), 'STOPPED'],
    [
      'a copy outside is left',
      request({ run: run({ startedAt: '2027-01-19T14:00:00.000Z', finishedAt: '2027-01-19T14:05:00.000Z', steps: steps('DONE'), external: [{ destination: 'SLACK', count: 1, copies: [outside()], doneAt: null, doneBy: null }] }) }),
      'COPIES',
    ],
    [
      'the copies outside are being removed',
      request({ run: run({ startedAt: '2027-01-19T14:00:00.000Z', finishedAt: '2027-01-19T14:05:00.000Z', steps: steps('DONE'), external: [{ destination: 'SLACK', count: 2, copies: [outside({ state: 'PENDING', reason: null }), outside({ state: 'REMOVED', reason: null })], doneAt: null, doneBy: null }] }) }),
      'REMOVING',
    ],
    ['only the answer is left', request({ run: run({ startedAt: '2027-01-19T14:00:00.000Z', finishedAt: '2027-01-19T14:05:00.000Z', steps: steps('DONE') }) }), 'ANSWER'],
    ['it was answered', request({ outcome: { result: 'ANSWERED', reason: null, at: '2027-01-20T14:00:00.000Z', by: { agentId: 'a1', displayName: 'Grace' } } }), 'ANSWERED'],
    ['it was rejected', request({ outcome: { result: 'REJECTED', reason: 'NOT_OURS', at: '2027-01-20T14:00:00.000Z', by: { agentId: 'a1', displayName: 'Grace' } } }), 'REJECTED'],
  ])('%s', (_label, asked, progress) => {
    expect(progressOf(asked, NOW)).toBe(progress);
  });

  it.each([
    ['2027-02-03', 14, 'Vence en 14 días'],
    ['2027-01-21', 1, 'Vence mañana'],
    ['2027-01-20', 0, 'Vence hoy'],
    ['2027-01-19', -1, 'Venció ayer'],
    ['2027-01-10', -10, 'Venció hace 10 días'],
  ])('says how far %s is', (day, left, words) => {
    expect(daysLeft(day, NOW)).toBe(left);
    expect(dueWords(day, NOW, t)).toBe(words);
  });

  it('counts the days in the zone of whoever reads', () => {
    setDisplayTimeZone('America/Santiago');
    expect(daysLeft('2027-01-20', Date.parse('2027-01-21T01:00:00.000Z'))).toBe(0);
  });

  it('extends a deadline only once, before it comes, and never the one to freeze', () => {
    expect(mayExtend(request(), NOW)).toBe(true);
    expect(mayExtend(request({ dueOn: '2027-01-20' }), NOW)).toBe(true);
    expect(mayExtend(request({ dueOn: '2027-01-19' }), NOW)).toBe(false);
    expect(mayExtend(request({ kind: 'RESTRICTION' }), NOW)).toBe(false);
    expect(mayExtend(request({ extension: { reason: 'COMPLEX', at: '2027-01-10T12:00:00.000Z', by: { agentId: 'a1', displayName: 'Grace' } } }), NOW)).toBe(false);
  });

  it('says what is missing to confirm an erasure, or to close a request', () => {
    const [closed, open] = preview().tickets;
    expect(missingOf(request(), preview())).toEqual([]);
    expect(missingOf(request({ identityCheck: null }), preview({ contacts: [], blocked: true, tickets: [closed!, { ...open!, open: true }] }))).toEqual([{ what: 'identity' }, { what: 'person' }, { what: 'tickets', count: 1 }]);
    expect(missingOf(request(), preview({ contacts: [], copyAddresses: ['ana@otro.test'] }))).toEqual([]);
    expect(missingOf(request({ kind: 'ACCESS', identityCheck: null }), null)).toEqual([{ what: 'identity' }]);
    const left = { destination: 'SLACK' as const, count: 1, copies: [], doneAt: null, doneBy: null };
    expect(missingOf(request({ run: run({ startedAt: '2027-01-19T14:00:00.000Z', finishedAt: '2027-01-19T14:05:00.000Z', external: [left] }) }), null)).toEqual([{ what: 'copies' }]);
  });
});

describe('what is missing for the file', () => {
  it('is the identity of who asks and who they are among the contacts', () => {
    expect(missingForFile(request({ kind: 'ACCESS' }), disclosure())).toEqual([]);
    expect(missingForFile(request({ kind: 'ACCESS', identityCheck: null }), disclosure({ contacts: [] }))).toEqual([{ what: 'identity' }, { what: 'person' }]);
    expect(missingForFile(request({ kind: 'ACCESS' }), disclosure({ contacts: [], copyAddresses: ['ana@otro.test'] }))).toEqual([]);
  });
});

describe('what is missing to freeze or to correct', () => {
  it('is the identity of who asks and who they are among the contacts', () => {
    expect(missingForPerson(request({ kind: 'RESTRICTION' }), freeze())).toEqual([]);
    expect(missingForPerson(request({ kind: 'RESTRICTION', identityCheck: null }), freeze({ contacts: [] }))).toEqual([{ what: 'identity' }, { what: 'person' }]);
    expect(missingForPerson(request({ kind: 'RECTIFICATION' }), correction({ contacts: [] }))).toEqual([{ what: 'person' }]);
    expect(missingForPerson(request({ kind: 'RECTIFICATION' }), undefined)).toEqual([]);
  });
});

describe('what the panel asks of the server', () => {
  it.each([
    [{ kind: 'identity', identityCheck: 'OTHER' }, 'PUT', '/identity-check', { identityCheck: 'OTHER' }],
    [{ kind: 'extend', reason: 'COMPLEX' }, 'POST', '/extension', { reason: 'COMPLEX' }],
    [{ kind: 'reject', reason: 'NOT_OURS' }, 'POST', '/rejection', { reason: 'NOT_OURS' }],
    [{ kind: 'answer' }, 'POST', '/answer', undefined],
    [{ kind: 'mark', contactIds: ['c1'], copyAddresses: [] }, 'PUT', '/person', { contactIds: ['c1'], copyAddresses: [] }],
    [{ kind: 'keep', ticketId: 't1', reason: 'LEGAL_DUTY' }, 'PUT', '/kept-tickets/t1', { reason: 'LEGAL_DUTY' }],
    [{ kind: 'include', ticketId: 't1' }, 'DELETE', '/kept-tickets/t1', undefined],
    [{ kind: 'eraseText', textId: 'm1' }, 'PUT', '/chosen-texts/m1', undefined],
    [{ kind: 'leaveText', textId: 'm1' }, 'DELETE', '/chosen-texts/m1', undefined],
    [{ kind: 'extract', text: 'Nada.' }, 'PUT', '/extract', { text: 'Nada.' }],
    [{ kind: 'file', language: 'en' }, 'POST', '/file', { language: 'en' }],
    [{ kind: 'confirm', number: 'PRI-12' }, 'POST', '/erasure/confirmation', { number: 'PRI-12' }],
    [{ kind: 'accept', ticketId: 't7' }, 'PUT', '/accepted-tickets/t7', undefined],
    [{ kind: 'doNotAccept', ticketId: 't7' }, 'DELETE', '/accepted-tickets/t7', undefined],
    [{ kind: 'freeze' }, 'POST', '/freeze', undefined],
    [{ kind: 'correct', contactId: 'c1', name: 'Ana Rojas' }, 'POST', '/correction', { contactId: 'c1', name: 'Ana Rojas' }],
    [{ kind: 'correct', contactId: 'c1', email: 'ana@cliente.test' }, 'POST', '/correction', { contactId: 'c1', email: 'ana@cliente.test' }],
    [{ kind: 'cancel' }, 'DELETE', '/erasure/confirmation', undefined],
    [{ kind: 'retry' }, 'POST', '/erasure/retry', undefined],
    [{ kind: 'erasedOutside', destination: 'SLACK' }, 'PUT', '/external-copies/SLACK', undefined],
    [{ kind: 'pendingOutside', destination: 'SLACK' }, 'DELETE', '/external-copies/SLACK', undefined],
  ] as const)('%o', (action, method, path, body) => {
    expect(privacyRequestOf('r1', action)).toEqual({ url: `/api/privacy/requests/r1${path}`, method, ...(body === undefined ? {} : { body }) });
  });
});
