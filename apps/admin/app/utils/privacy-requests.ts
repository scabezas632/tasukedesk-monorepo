import type { CorrectionPreview, DisclosurePreview, ErasurePreview, PersonalDataRequest } from '@tasuke/sdk';
import { PRIVACY_HOME } from './applications';
import { displayTimeZone, formatDate, formatDateTime } from './format';
import { daysUntil } from './maintenance';

/** ADR-0191: what the panel says of a personal data request. The number of one may go in an address or a title; the name and the address of the person never do. */
type Translate = (key: string, named: Record<string, unknown>, plural?: number) => string;

export const REQUEST_KINDS = ['ERASURE', 'ACCESS', 'PORTABILITY', 'RECTIFICATION', 'RESTRICTION', 'OBJECTION'] as const;
export const IDENTITY_CHECKS = ['REGISTERED_EMAIL', 'PRODUCT_SIGN_IN', 'OTHER'] as const;
export const EXTENSION_REASONS = ['COMPLEX', 'MANY_REQUESTS'] as const;
export const REJECTION_REASONS = ['IDENTITY_NOT_PROVEN', 'UNFOUNDED_OR_EXCESSIVE', 'LEGAL_DUTY', 'LEGAL_CLAIMS', 'NOT_OURS', 'WITHDRAWN'] as const;
export const KEEP_REASONS = ['LEGAL_DUTY', 'LEGAL_CLAIMS'] as const;

export type RequestKind = PersonalDataRequest['kind'];
export type ErasureRun = NonNullable<PersonalDataRequest['run']>;
export type DataFile = NonNullable<PersonalDataRequest['file']>;
export type FileLanguage = DataFile['language'];
export const FILE_LANGUAGES = ['es', 'en'] as const satisfies readonly FileLanguage[];
/** When the data were frozen, by whom and what it reached (ADR-0191 §5). */
export type DataFreeze = NonNullable<PersonalDataRequest['frozen']>;
export type ContactToCorrect = Pick<CorrectionPreview['contacts'][number], 'contactId' | 'displayName' | 'email'>;
export type Destination = ErasurePreview['external'][number]['destination'];
export type IssueEnding = ErasureRun['issues'];
export const ISSUE_ENDINGS = ['EMPTY', 'DELETE'] as const satisfies readonly IssueEnding[];

export const requestPath = (id: string): string => `${PRIVACY_HOME}/${encodeURIComponent(id)}`;
export const titleOf = ({ number, kind }: Pick<PersonalDataRequest, 'number' | 'kind'>, t: Translate): string => t('privacy.titleOf', { number, kind: t(`privacy.kinds.${kind}`, {}) });
/** The API answers `null` for an agent the organization does not have any more. */
export const whoWords = ({ displayName }: { readonly displayName: string | null }, t: Translate): string => displayName ?? t('privacy.someone', {});

/** What a request waits for, or how it ended. */
export type RequestProgress = 'CHECK_IDENTITY' | 'CONFIRM' | 'WAITING' | 'ERASING' | 'STOPPED' | 'REMOVING' | 'COPIES' | 'FILE' | 'PREPARING' | 'FILE_FAILED' | 'FREEZE' | 'CORRECT' | 'ANSWER' | 'ANSWERED' | 'REJECTED';

/** An erasure starts within the minute of its hour: longer than this, something is wrong, and somebody can ask for it. */
const LATE_MS = 15 * 60_000;
export const startsLate = ({ startsAt, startedAt }: ErasureRun, now: number): boolean => startedAt === null && now - Date.parse(startsAt) > LATE_MS;

/** What is asked for is a file with the data of the person (ADR-0191 §3). */
export const isForFile = ({ kind }: Pick<PersonalDataRequest, 'kind'>): boolean => kind === 'ACCESS' || kind === 'PORTABILITY';
/** What the file would tell can be read while the request is open. */
export const hasDisclosure = (request: PersonalDataRequest): boolean => isForFile(request) && request.outcome === null;

/** ADR-0191 §5: what each of these asks for is done from its page. What it reaches can be read while the request is open. */
export const isToFreeze = ({ kind }: Pick<PersonalDataRequest, 'kind'>): boolean => kind === 'RESTRICTION';
export const isToCorrect = ({ kind }: Pick<PersonalDataRequest, 'kind'>): boolean => kind === 'RECTIFICATION';

/** One that was deleted is asked for again, unless somebody took it: then what is left is to answer. */
function fileProgress(file: DataFile | null): RequestProgress {
  if (file === null || (file.state === 'DELETED' && file.downloads === 0)) return 'FILE';
  if (file.state === 'PREPARING') return 'PREPARING';
  return file.state === 'FAILED' ? 'FILE_FAILED' : 'ANSWER';
}

export function progressOf({ kind, identityCheck, run, file, frozen, corrected, outcome }: PersonalDataRequest, now: number): RequestProgress {
  if (outcome !== null) return outcome.result;
  if (run !== null) {
    if (run.finishedAt !== null) return copiesProgress(run);
    if (run.startedAt === null) return startsLate(run, now) ? 'STOPPED' : 'WAITING';
    return run.steps.some(({ state }) => state === 'FAILED') ? 'STOPPED' : 'ERASING';
  }
  if (identityCheck === null) return 'CHECK_IDENTITY';
  if (isForFile({ kind })) return fileProgress(file);
  if (isToFreeze({ kind }) && frozen === null) return 'FREEZE';
  if (isToCorrect({ kind }) && corrected.length === 0) return 'CORRECT';
  return kind === 'ERASURE' ? 'CONFIRM' : 'ANSWER';
}

export function progressWords(request: PersonalDataRequest, now: number, locale: string, t: Translate): string {
  const progress = progressOf(request, now);
  if (progress === 'WAITING') return t('privacy.progress.WAITING', { date: formatDateTime(request.run!.startsAt, locale) });
  if (progress === 'REJECTED') return t('privacy.progress.REJECTED', { reason: t(`privacy.rejectionReasons.${request.outcome!.reason}`, {}) });
  return t(`privacy.progress.${progress}`, {});
}

const copiesLeft = ({ external }: ErasureRun): boolean => external.some(({ doneAt }) => doneAt === null);
/** Tasuke Desk erases them by itself: somebody is asked as soon as one is for them. */
function copiesProgress(run: ErasureRun): RequestProgress {
  if (!copiesLeft(run)) return 'ANSWER';
  return run.external.every(({ doneAt, copies }) => doneAt !== null || (copies.length > 0 && copies.every(({ state }) => state !== 'BY_HAND'))) ? 'REMOVING' : 'COPIES';
}

/** A day has no hour: it is the same one in every zone. */
export const requestDayWords = (day: string, locale: string): string => formatDate(`${day}T00:00:00Z`, locale, 'UTC');
/** From today, where whoever reads is, to a day; negative once it passed. */
export const daysLeft = (day: string, now: number): number => daysUntil(day, now, displayTimeZone()) ?? 0;

export function dueWords(day: string, now: number, t: Translate): string {
  const left = daysLeft(day, now);
  return left < 0 ? t('privacy.due.ago', { count: -left }, -left) : t('privacy.due.days', { count: left }, left);
}
/** Two days before, as the last warning of the bell. */
export const presses = (day: string, now: number): boolean => daysLeft(day, now) <= 2;

export const mayExtend = ({ kind, dueOn, extension, outcome }: PersonalDataRequest, now: number): boolean =>
  outcome === null && extension === null && kind !== 'RESTRICTION' && daysLeft(dueOn, now) >= 0;

/** An erasure that may still change: nobody confirmed it. */
export const isPreparing = ({ kind, run, outcome }: PersonalDataRequest): boolean => kind === 'ERASURE' && run === null && outcome === null;
/** What it finds can be read until it starts. */
export const hasPreview = ({ kind, run, outcome }: PersonalDataRequest): boolean => kind === 'ERASURE' && outcome === null && (run === null || run.startedAt === null);

/** «2 tickets, con 7 mensajes y un archivo.» */
export const countsWords = ({ tickets, messages, files }: ErasurePreview['counts'], t: Translate): string =>
  t('privacy.erasure.counts', {
    tickets: t('privacy.erasure.countTickets', { count: tickets }, tickets),
    messages: t('privacy.erasure.countMessages', { count: messages }, messages),
    files: t('privacy.erasure.countFiles', { count: files }, files),
  });

export interface Missing {
  readonly what: 'identity' | 'person' | 'tickets' | 'copies';
  readonly count?: number;
}

/** What is left to do before the next step, which is to confirm an erasure or to close the request. */
export function missingOf(request: PersonalDataRequest, preview: ErasurePreview | null | undefined): Missing[] {
  const missing: Missing[] = request.identityCheck === null ? [{ what: 'identity' }] : [];
  if (isPreparing(request) && preview) {
    if (preview.contacts.length + preview.copyAddresses.length === 0) missing.push({ what: 'person' });
    if (preview.blocked) missing.push({ what: 'tickets', count: preview.tickets.filter(({ open }) => open).length });
  }
  if (request.run !== null && copiesLeft(request.run)) missing.push({ what: 'copies' });
  return missing;
}

/** What is left to do before the file can be asked for. */
export function missingForFile({ identityCheck }: PersonalDataRequest, disclosure: DisclosurePreview | null | undefined): Missing[] {
  const missing: Missing[] = identityCheck === null ? [{ what: 'identity' }] : [];
  if (disclosure && disclosure.contacts.length + disclosure.copyAddresses.length === 0) missing.push({ what: 'person' });
  return missing;
}

/** What is left to do before the data are frozen or corrected: where somebody was only in copy is not theirs, so only a contact counts. */
export function missingForPerson({ identityCheck }: PersonalDataRequest, found: { readonly contacts: readonly unknown[] } | null | undefined): Missing[] {
  const missing: Missing[] = identityCheck === null ? [{ what: 'identity' }] : [];
  if (found?.contacts.length === 0) missing.push({ what: 'person' });
  return missing;
}

/** What is sent to correct somebody: only what changed. When nothing did, both: the contact is right already, and the copies in their tickets may not be. */
export function correctionOf({ contactId, displayName, email }: ContactToCorrect, typed: { readonly name: string; readonly email: string }): PrivacyAction {
  const [name, address] = [typed.name.trim(), typed.email.trim()];
  const all = name === displayName && address === email;
  return { kind: 'correct', contactId, ...((all || name !== displayName) && { name }), ...((all || address !== email) && { email: address }) };
}

/** The BFF route that answers the file. Each time it is asked for counts as a download. */
export const dataFileUrl = (id: string): string => `/api/privacy/requests/${encodeURIComponent(id)}/file`;

/** Everything the page of a request changes. */
export type PrivacyAction =
  | { readonly kind: 'identity'; readonly identityCheck: string }
  | { readonly kind: 'extend'; readonly reason: string }
  | { readonly kind: 'reject'; readonly reason: string }
  | { readonly kind: 'answer' }
  | { readonly kind: 'mark'; readonly contactIds: readonly string[]; readonly copyAddresses: readonly string[] }
  | { readonly kind: 'keep'; readonly ticketId: string; readonly reason: string }
  | { readonly kind: 'include'; readonly ticketId: string }
  | { readonly kind: 'eraseText'; readonly textId: string }
  | { readonly kind: 'leaveText'; readonly textId: string }
  | { readonly kind: 'extract'; readonly text: string }
  | { readonly kind: 'file'; readonly language: FileLanguage }
  | { readonly kind: 'accept'; readonly ticketId: string }
  | { readonly kind: 'doNotAccept'; readonly ticketId: string }
  | { readonly kind: 'freeze' }
  | { readonly kind: 'correct'; readonly contactId: string; readonly name?: string; readonly email?: string }
  | { readonly kind: 'confirm'; readonly number: string; readonly issues?: IssueEnding }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'retry' }
  | { readonly kind: 'retryOutside'; readonly destination: Destination }
  | { readonly kind: 'erasedOutside'; readonly destination: Destination }
  | { readonly kind: 'pendingOutside'; readonly destination: Destination };

export type PrivacyOutcome = { readonly ok: true } | { readonly ok: false; readonly code: string };
export type SubmitPrivacy = (action: PrivacyAction) => Promise<PrivacyOutcome>;

export interface PrivacyCall {
  readonly url: string;
  readonly method: 'POST' | 'PUT' | 'DELETE';
  readonly body?: Record<string, unknown>;
}

export function privacyRequestOf(id: string, action: PrivacyAction): PrivacyCall {
  const base = `/api/privacy/requests/${encodeURIComponent(id)}`;
  switch (action.kind) {
    case 'identity':
      return { url: `${base}/identity-check`, method: 'PUT', body: { identityCheck: action.identityCheck } };
    case 'extend':
      return { url: `${base}/extension`, method: 'POST', body: { reason: action.reason } };
    case 'reject':
      return { url: `${base}/rejection`, method: 'POST', body: { reason: action.reason } };
    case 'answer':
      return { url: `${base}/answer`, method: 'POST' };
    case 'mark':
      return { url: `${base}/person`, method: 'PUT', body: { contactIds: action.contactIds, copyAddresses: action.copyAddresses } };
    case 'keep':
      return { url: `${base}/kept-tickets/${encodeURIComponent(action.ticketId)}`, method: 'PUT', body: { reason: action.reason } };
    case 'include':
      return { url: `${base}/kept-tickets/${encodeURIComponent(action.ticketId)}`, method: 'DELETE' };
    case 'eraseText':
      return { url: `${base}/chosen-texts/${encodeURIComponent(action.textId)}`, method: 'PUT' };
    case 'leaveText':
      return { url: `${base}/chosen-texts/${encodeURIComponent(action.textId)}`, method: 'DELETE' };
    case 'extract':
      return { url: `${base}/extract`, method: 'PUT', body: { text: action.text } };
    case 'file':
      return { url: dataFileUrl(id), method: 'POST', body: { language: action.language } };
    case 'accept':
      return { url: `${base}/accepted-tickets/${encodeURIComponent(action.ticketId)}`, method: 'PUT' };
    case 'doNotAccept':
      return { url: `${base}/accepted-tickets/${encodeURIComponent(action.ticketId)}`, method: 'DELETE' };
    case 'freeze':
      return { url: `${base}/freeze`, method: 'POST' };
    case 'correct': {
      const { contactId, name, email } = action;
      return { url: `${base}/correction`, method: 'POST', body: { contactId, ...(name !== undefined && { name }), ...(email !== undefined && { email }) } };
    }
    case 'confirm':
      return { url: `${base}/erasure/confirmation`, method: 'POST', body: { number: action.number, ...(action.issues !== undefined && { issues: action.issues }) } };
    case 'cancel':
      return { url: `${base}/erasure/confirmation`, method: 'DELETE' };
    case 'retry':
      return { url: `${base}/erasure/retry`, method: 'POST' };
    case 'retryOutside':
      return { url: `${base}/external-copies/${action.destination}/retry`, method: 'POST' };
    case 'erasedOutside':
      return { url: `${base}/external-copies/${action.destination}`, method: 'PUT' };
    case 'pendingOutside':
      return { url: `${base}/external-copies/${action.destination}`, method: 'DELETE' };
  }
}
