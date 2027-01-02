import type { CorrectionPreview, DisclosurePreview, ErasurePreview, ErasureRun, FoundPerson, FreezePreview, PersonalDataFile, PersonalDataRequest } from '@tasuke/sdk';

/** One person and one request for every spec of «Privacidad». */
export const NOW = Date.parse('2027-01-20T15:00:00.000Z');
export const officer = { agentId: 'a1', displayName: 'Grace Hopper' };

export const request = (over: Partial<PersonalDataRequest> = {}): PersonalDataRequest => ({
  id: 'r1',
  number: 'PRI-12',
  kind: 'ERASURE',
  person: { name: 'Ana Rojas', email: 'ana@cliente.test' },
  askedOn: '2027-01-04',
  dueOn: '2027-02-03',
  identityCheck: 'REGISTERED_EMAIL',
  ticket: { id: 't9', number: 'IBU-9' },
  extension: null,
  run: null,
  file: null,
  frozen: null,
  corrected: [],
  outcome: null,
  openedBy: officer,
  openedAt: '2027-01-05T12:00:00.000Z',
  ...over,
});

const STEPS = ['ticketing', 'escalations', 'satisfaction', 'knowledge', 'notifications', 'contacts'] as const;
export const run = (over: Partial<ErasureRun> = {}): ErasureRun => ({
  confirmedAt: '2027-01-20T14:00:00.000Z',
  confirmedBy: officer,
  startsAt: '2027-01-21T14:00:00.000Z',
  startedAt: null,
  finishedAt: null,
  counts: null,
  steps: STEPS.map((context) => ({ context, state: 'PENDING', at: null, remaining: null })),
  issues: 'EMPTY',
  external: [],
  ...over,
});
/** A copy outside that is for a person. */
export const outside = (over: Partial<ErasureRun['external'][number]['copies'][number]> = {}): ErasureRun['external'][number]['copies'][number] => ({
  ticketId: 't2',
  ticketNumber: 'IBU-2',
  place: '#soporte',
  url: 'https://slack.example/1',
  state: 'BY_HAND',
  reason: 'DISCONNECTED',
  ...over,
});
export const steps = (state: 'DONE' | 'PENDING'): ErasureRun['steps'] => STEPS.map((context) => ({ context, state, at: state === 'DONE' ? '2027-01-19T14:01:00.000Z' : null, remaining: state === 'DONE' ? 0 : null }));

export const preview = (over: Partial<ErasurePreview> = {}): ErasurePreview => ({
  contacts: [{ contactId: 'c1', displayName: 'Ana Rojas', email: 'ana@cliente.test', companyName: 'Constructora Andes' }],
  copyAddresses: [],
  tickets: [
    { id: 't2', number: 'IBU-2', subject: 'No puedo ingresar', openedAt: '2026-12-01T12:00:00.000Z', open: false, kept: null },
    { id: 't1', number: 'IBU-1', subject: null, openedAt: '2026-11-01T12:00:00.000Z', open: false, kept: null },
  ],
  inCopy: [{ id: 't5', number: 'IBU-5' }],
  mentions: [{ textId: 'm1', ticketId: 't5', ticketNumber: 'IBU-5', writtenAt: '2026-12-03T12:00:00.000Z', kind: 'NOTE', around: '…hablé con Ana Rojas por el acceso…', erased: false }],
  moreMentions: false,
  counts: { tickets: 2, messages: 7, files: 1 },
  external: [{ destination: 'SLACK', copies: 2 }, { destination: 'LINEAR', copies: 0 }, { destination: 'GMAIL', copies: 0 }],
  blocked: false,
  ...over,
});

export const disclosure = (over: Partial<DisclosurePreview> = {}): DisclosurePreview => ({
  contacts: preview().contacts,
  copyAddresses: [],
  tickets: [
    { id: 't2', number: 'IBU-2', subject: 'No puedo ingresar', openedAt: '2026-12-01T12:00:00.000Z', internal: 2 },
    { id: 't1', number: 'IBU-1', subject: null, openedAt: '2026-11-01T12:00:00.000Z', internal: 0 },
  ],
  takenPart: [{ id: 't5', number: 'IBU-5' }],
  mentions: [{ textId: 'm1', ticketId: 't5', ticketNumber: 'IBU-5', writtenAt: '2026-12-03T12:00:00.000Z', kind: 'NOTE', around: '…hablé con Ana Rojas por el acceso…' }],
  moreMentions: false,
  withheld: 3,
  extract: '',
  ...over,
});
export const dataFile = (over: Partial<PersonalDataFile> = {}): PersonalDataFile => ({
  language: 'es',
  state: 'READY',
  askedAt: '2027-01-20T14:00:00.000Z',
  askedBy: officer,
  endedAt: '2027-01-20T14:01:00.000Z',
  expiresAt: '2027-01-27T14:01:00.000Z',
  size: 2_411_724,
  counts: { tickets: 2, messages: 7, files: 1, withheld: 3 },
  downloads: 0,
  ...over,
});

/** ADR-0191 §5: what freezing reaches now, and what there is to correct. */
export const freeze = (over: Partial<FreezePreview> = {}): FreezePreview => ({
  contacts: preview().contacts,
  open: [{ id: 't7', number: 'IBU-7', subject: 'El informe no carga', openedAt: '2027-01-12T12:00:00.000Z', accepted: false }],
  counts: { tickets: 3, goingOn: 0 },
  ...over,
});
export const FROZEN = { at: '2027-01-20T14:00:00.000Z', by: officer, tickets: 3, goingOn: 1 };
export const correction = (over: Partial<CorrectionPreview> = {}): CorrectionPreview => ({
  contacts: [{ contactId: 'c1', displayName: 'Ana Rojas', email: 'ana@cliente.test', companyName: 'Constructora Andes', tickets: 3, products: ['IBIS', 'Lex'] }],
  ...over,
});

export const found = (over: Partial<FoundPerson> = {}): FoundPerson => ({
  contacts: [
    { contactId: 'c1', displayName: 'Ana Rojas', email: 'ana@cliente.test', companyName: 'Constructora Andes', tickets: 2 },
    { contactId: 'c2', displayName: 'Ana M. Rojas', email: 'ana.rojas@otro.test', companyName: null, tickets: 0 },
  ],
  more: false,
  copy: { address: 'ana@cliente.test', tickets: 1 },
  ...over,
});
