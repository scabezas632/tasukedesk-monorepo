import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

const id = z.uuid();
const instant = z.iso.datetime();
const day = z.iso.date();

/** ADR-0191 §1: to see the data, to take them away, to correct them, to erase them, to freeze them (`RESTRICTION`), and to object to a use of them. */
export const personalDataRequestKindSchema = z.enum(['ACCESS', 'PORTABILITY', 'RECTIFICATION', 'ERASURE', 'RESTRICTION', 'OBJECTION']);
export type PersonalDataRequestKind = z.infer<typeof personalDataRequestKindSchema>;

/** How the officer knew that it was them: they wrote from the address we have, they signed in to the product, or otherwise. */
export const requesterIdentityCheckSchema = z.enum(['REGISTERED_EMAIL', 'PRODUCT_SIGN_IN', 'OTHER']);
export type RequesterIdentityCheck = z.infer<typeof requesterIdentityCheckSchema>;

export const personalDataRequestExtensionReasonSchema = z.enum(['COMPLEX', 'MANY_REQUESTS']);
export type PersonalDataRequestExtensionReason = z.infer<typeof personalDataRequestExtensionReasonSchema>;

/** `NOT_OURS`: another company decides about those data. `WITHDRAWN`: the person changed their mind, or it was opened by mistake. */
export const personalDataRequestRejectionReasonSchema = z.enum(['IDENTITY_NOT_PROVEN', 'UNFOUNDED_OR_EXCESSIVE', 'LEGAL_DUTY', 'LEGAL_CLAIMS', 'NOT_OURS', 'WITHDRAWN']);
export type PersonalDataRequestRejectionReason = z.infer<typeof personalDataRequestRejectionReasonSchema>;

/**
 * `askedOn`: the day the person asked, of the last year (422 otherwise): the deadline runs from it. `identityCheck` may be written down later. `ticketNumber`: the ticket they asked
 * in, 422 when it does not exist.
 */
export const openPersonalDataRequestRequestSchema = z
  .strictObject({
    kind: personalDataRequestKindSchema,
    name: z.string().trim().normalize('NFC').max(200).optional(),
    email: z.string().trim().min(3).max(254),
    askedOn: day,
    identityCheck: requesterIdentityCheckSchema.optional(),
    ticketNumber: z.string().trim().max(20).optional(),
  })
  .meta({ id: 'OpenPersonalDataRequestRequest' });
export type OpenPersonalDataRequestRequest = z.infer<typeof openPersonalDataRequestRequestSchema>;

/** `number`: what the person is given to ask about it later, `PRI-12`. */
export const personalDataRequestOpenedSchema = z.object({ id, number: z.string() }).meta({ id: 'PersonalDataRequestOpened' });
export type PersonalDataRequestOpened = z.infer<typeof personalDataRequestOpenedSchema>;

export const checkRequesterIdentityRequestSchema = z.strictObject({ identityCheck: requesterIdentityCheckSchema }).meta({ id: 'CheckRequesterIdentityRequest' });
export type CheckRequesterIdentityRequest = z.infer<typeof checkRequesterIdentityRequestSchema>;

export const extendPersonalDataRequestRequestSchema = z.strictObject({ reason: personalDataRequestExtensionReasonSchema }).meta({ id: 'ExtendPersonalDataRequestRequest' });
export type ExtendPersonalDataRequestRequest = z.infer<typeof extendPersonalDataRequestRequestSchema>;

export const rejectPersonalDataRequestRequestSchema = z.strictObject({ reason: personalDataRequestRejectionReasonSchema }).meta({ id: 'RejectPersonalDataRequestRequest' });
export type RejectPersonalDataRequestRequest = z.infer<typeof rejectPersonalDataRequestRequestSchema>;

/** The open ones by their deadline, or the closed ones from the last. */
export const listPersonalDataRequestsQuerySchema = z.strictObject({ state: z.enum(['OPEN', 'CLOSED']).default('OPEN'), limit: pageLimitSchema, cursor: pageCursorSchema });
export type ListPersonalDataRequestsQuery = z.infer<typeof listPersonalDataRequestsQuerySchema>;

/** `displayName` is `null` when the organization does not have that agent any more. */
export const privacyAttendantSchema = z.object({ agentId: id, displayName: z.string().nullable() }).meta({ id: 'PrivacyAttendant' });
export type PrivacyAttendant = z.infer<typeof privacyAttendantSchema>;

export const externalDestinationSchema = z.enum(['SLACK', 'LINEAR', 'GMAIL']);
export type ExternalDestination = z.infer<typeof externalDestinationSchema>;

/**
 * Why Tasuke Desk left a copy to a person: somebody wrote beside it, its service is disconnected or does not allow it, nobody knows how to find it, or it was tried for a day.
 */
export const removalStopSchema = z.enum(['PEOPLE_WROTE', 'DISCONNECTED', 'NOT_ALLOWED', 'NOT_KNOWN', 'FAILED']);
export type RemovalStop = z.infer<typeof removalStopSchema>;

/** What happens with the issues of Linear: they stay, without what they say, or they go with all they have. */
export const issueEndingSchema = z.enum(['EMPTY', 'DELETE']);
export type IssueEnding = z.infer<typeof issueEndingSchema>;

/**
 * Where a ticket is copied outside: the channel, the issue or the mailbox, `null` when it is not known or it is no place (the direct messages of Slack), and its link when there is
 * one. `BY_HAND`: it is for a person, and `reason` says why: `SOMEBODY_ELSES` when the ticket is of somebody else and nobody can tell what has to go; `null` when they said that it is
 * still there.
 */
export const externalCopySchema = z
  .object({
    ticketId: id,
    ticketNumber: z.string(),
    place: z.string().nullable(),
    url: z.string().nullable(),
    state: z.enum(['PENDING', 'REMOVED', 'BY_HAND']),
    reason: z.enum([...removalStopSchema.options, 'SOMEBODY_ELSES']).nullable(),
  })
  .meta({ id: 'ExternalCopy' });
export type ExternalCopy = z.infer<typeof externalCopySchema>;

/** The parts of Tasuke Desk that keep something of a customer, in the order they are erased. */
export const erasingContextSchema = z.enum(['ticketing', 'escalations', 'satisfaction', 'knowledge', 'notifications', 'contacts']);
export type ErasingContext = z.infer<typeof erasingContextSchema>;

/**
 * An erasure that was confirmed. Until `startsAt` it may be cancelled; `startedAt` says there is no way back, and `finishedAt` that every step is done and nothing of the person was
 * found. `counts`: how much it goes over, `null` until it starts. Of a step, `at` is the last time it was tried and `remaining` how many documents still held something of the
 * person then, `null` when it was not tried or it broke.
 * `issues`: what the officer chose for the issues of Linear. `external`: where it is copied outside Tasuke Desk, only where there is a copy; `doneBy` is who said that they erased it
 * there, and `null` when Tasuke Desk removed it all. `copies` is empty once the request closes.
 */
export const erasureRunSchema = z
  .object({
    confirmedAt: instant,
    confirmedBy: privacyAttendantSchema,
    issues: issueEndingSchema,
    startsAt: instant,
    startedAt: instant.nullable(),
    finishedAt: instant.nullable(),
    counts: z.object({ tickets: z.int(), inCopy: z.int(), texts: z.int() }).nullable(),
    steps: z.array(z.object({ context: erasingContextSchema, state: z.enum(['PENDING', 'DONE', 'FAILED']), at: instant.nullable(), remaining: z.int().nullable() })),
    external: z.array(
      z.object({
        destination: externalDestinationSchema,
        count: z.int(),
        copies: z.array(externalCopySchema),
        doneAt: instant.nullable(),
        doneBy: privacyAttendantSchema.nullable(),
      }),
    ),
  })
  .meta({ id: 'ErasureRun' });
export type ErasureRun = z.infer<typeof erasureRunSchema>;

/** `number`: the one of the request, typed by hand. `issues`: what happens with the issues of Linear; they are left empty when it is not said. */
export const confirmErasureRequestSchema = z.strictObject({ number: z.string().trim().max(20), issues: issueEndingSchema.optional() }).meta({ id: 'ConfirmErasureRequest' });
export type ConfirmErasureRequest = z.infer<typeof confirmErasureRequestSchema>;

/** The languages a file for a person is written in. */
export const personalDataFileLanguageSchema = z.enum(['es', 'en']);
export type PersonalDataFileLanguage = z.infer<typeof personalDataFileLanguageSchema>;

/**
 * The file with the data of a person (ADR-0191 §3). `READY` until `expiresAt`, seven days later, and then `DELETED`, as when its request closes. `endedAt`: when it was ready or
 * failed. `counts`: what it carries, and in `withheld` how many texts about the person it leaves out; `null` until it is ready. `size` in bytes. `downloads`: how many times.
 */
export const personalDataFileSchema = z
  .object({
    language: personalDataFileLanguageSchema,
    state: z.enum(['PREPARING', 'READY', 'FAILED', 'DELETED']),
    askedAt: instant,
    askedBy: privacyAttendantSchema,
    endedAt: instant.nullable(),
    expiresAt: instant.nullable(),
    size: z.int().nullable(),
    counts: z.object({ tickets: z.int(), messages: z.int(), files: z.int(), withheld: z.int() }).nullable(),
    downloads: z.int(),
  })
  .meta({ id: 'PersonalDataFile' });
export type PersonalDataFile = z.infer<typeof personalDataFileSchema>;

/**
 * `person`: who asked, `null` once the request is closed, because only the proof of what was done stays (ADR-0191 §8). `dueOn`: the last day to answer, with its extension if
 * it has one. `run`: its erasure once it is confirmed, `null` otherwise. `file`: the one of a request to see the data or to take them away, once it is asked for. `frozen`: when
 * the data of the person were frozen, and how many tickets then; `null` again when they are unfrozen while the request is open, and once it is closed it stays. `corrected`: each time something of
 * the person was corrected, and in how many tickets, never the values. `outcome`: `null` while it is open.
 */
export const personalDataRequestSchema = z
  .object({
    id,
    number: z.string(),
    kind: personalDataRequestKindSchema,
    person: z.object({ name: z.string().nullable(), email: z.string() }).nullable(),
    askedOn: day,
    dueOn: day,
    identityCheck: requesterIdentityCheckSchema.nullable(),
    ticket: z.object({ id, number: z.string() }).nullable(),
    extension: z.object({ reason: personalDataRequestExtensionReasonSchema, at: instant, by: privacyAttendantSchema }).nullable(),
    run: erasureRunSchema.nullable(),
    file: personalDataFileSchema.nullable(),
    frozen: z.object({ at: instant, by: privacyAttendantSchema, tickets: z.int(), goingOn: z.int() }).nullable(),
    corrected: z.array(z.object({ at: instant, by: privacyAttendantSchema, fields: z.array(z.enum(['NAME', 'EMAIL'])), tickets: z.int() })),
    outcome: z
      .object({ result: z.enum(['ANSWERED', 'REJECTED']), reason: personalDataRequestRejectionReasonSchema.nullable(), at: instant, by: privacyAttendantSchema })
      .nullable(),
    openedBy: privacyAttendantSchema,
    openedAt: instant,
  })
  .meta({ id: 'PersonalDataRequest' });
export type PersonalDataRequest = z.infer<typeof personalDataRequestSchema>;

export const personalDataRequestPageSchema = z.object({ items: z.array(personalDataRequestSchema), nextCursor: z.string().nullable() }).meta({ id: 'PersonalDataRequestPage' });
export type PersonalDataRequestPage = z.infer<typeof personalDataRequestPageSchema>;

/** `text`: another name or another address to look for. Without it, the ones the person gave when they asked. It travels in the body, never in the address of the page. */
export const findPersonRequestSchema = z.strictObject({ text: z.string().trim().normalize('NFC').min(2).max(254).optional() }).meta({ id: 'FindPersonRequest' });
export type FindPersonRequest = z.infer<typeof findPersonRequestSchema>;

const knownContact = { contactId: id, displayName: z.string(), email: z.string(), companyName: z.string().nullable() };

/**
 * Whoever may be the person. `tickets`: how many each contact opened. `more`: the name finds more than the 50 that are listed. `copy`: the address is, or was, in copy of that many
 * tickets; `null` when none was looked for or it is in none.
 */
export const foundPersonSchema = z
  .object({
    contacts: z.array(z.object({ ...knownContact, tickets: z.int() })),
    more: z.boolean(),
    copy: z.object({ address: z.string(), tickets: z.int() }).nullable(),
  })
  .meta({ id: 'FoundPerson' });
export type FoundPerson = z.infer<typeof foundPersonSchema>;

/** Which contacts are the person, and which addresses of theirs are only in copy. It replaces what was marked before. */
export const markPersonRequestSchema = z
  .strictObject({ contactIds: z.array(z.string().max(100)).max(50), copyAddresses: z.array(z.string().trim().min(3).max(254)).max(50) })
  .meta({ id: 'MarkPersonRequest' });
export type MarkPersonRequest = z.infer<typeof markPersonRequestSchema>;

/** Why a ticket stays although the person asked to erase it: the law orders to keep it, or it is needed for a claim. */
export const keepTicketReasonSchema = z.enum(['LEGAL_DUTY', 'LEGAL_CLAIMS']);
export type KeepTicketReason = z.infer<typeof keepTicketReasonSchema>;

export const keepTicketRequestSchema = z.strictObject({ reason: keepTicketReasonSchema }).meta({ id: 'KeepTicketRequest' });
export type KeepTicketRequest = z.infer<typeof keepTicketRequestSchema>;

/**
 * ADR-0191 §5: what freezing the data of the person would reach now. `open`: their tickets that somebody still attends, the newest first; they go on only when the person accepts it.
 * `counts`: how many tickets would be frozen at once, their copies and internal requests included, and how many would go on until they end.
 */
export const freezePreviewSchema = z
  .object({
    contacts: z.array(z.object(knownContact)),
    open: z.array(z.object({ id, number: z.string(), subject: z.string().nullable(), openedAt: instant, accepted: z.boolean() })),
    counts: z.object({ tickets: z.int(), goingOn: z.int() }),
  })
  .meta({ id: 'FreezePreview' });
export type FreezePreview = z.infer<typeof freezePreviewSchema>;

export const listFrozenContactsQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema });
export type ListFrozenContactsQuery = z.infer<typeof listFrozenContactsQuerySchema>;

/** Who has their data frozen, the latest first. */
export const frozenContactPageSchema = z
  .object({ items: z.array(z.object({ ...knownContact, frozenAt: instant })), nextCursor: z.string().nullable() })
  .meta({ id: 'FrozenContactPage' });
export type FrozenContactPage = z.infer<typeof frozenContactPageSchema>;

/** `personTold`: the officer told the person before (GDPR, art. 18.3). Without it nothing is unfrozen. */
export const unfreezeContactRequestSchema = z.strictObject({ personTold: z.literal(true) }).meta({ id: 'UnfreezeContactRequest' });
export type UnfreezeContactRequest = z.infer<typeof unfreezeContactRequestSchema>;

/**
 * ADR-0191 §5: what we have of each contact of the person. `tickets`: how many they opened, each with its own copy. `products`: the products and groups that sign them in, where it has
 * to be corrected too; the next time they come in, what those say replaces what is here.
 */
export const correctionPreviewSchema = z
  .object({ contacts: z.array(z.object({ ...knownContact, tickets: z.int(), products: z.array(z.string()) })) })
  .meta({ id: 'CorrectionPreview' });
export type CorrectionPreview = z.infer<typeof correctionPreviewSchema>;

/** `contactId`: one of the contacts that were marked. What is left out stays as it is; without both, 422. */
export const correctPersonRequestSchema = z
  .strictObject({ contactId: z.string().max(100), name: z.string().trim().normalize('NFC').min(1).max(200).optional(), email: z.string().trim().min(3).max(254).optional() })
  .meta({ id: 'CorrectPersonRequest' });
export type CorrectPersonRequest = z.infer<typeof correctPersonRequestSchema>;

/** What a text that names the person is: a message, an internal note, or the subject of a ticket, whose text id is the ticket's. */
export const mentionKindSchema = z.enum(['MESSAGE', 'NOTE', 'SUBJECT']).meta({ id: 'MentionKind' });
export type MentionKind = z.infer<typeof mentionKindSchema>;

/**
 * What an erasure would take. `tickets`: those of the person and the ones that repeat them, the newest first; `kept` says why one is left out. `inCopy`: the tickets of somebody
 * else they took part in, or that somebody else opened from one of theirs: those lose their address and what they wrote. `mentions`: what others wrote in those that names the person, which stays unless it is `erased`; the
 * chosen ones first, and `moreMentions` when not all of them fit. `counts` are of the tickets that are erased. `blocked`: one of `tickets` is still open.
 */
export const erasurePreviewSchema = z
  .object({
    contacts: z.array(z.object(knownContact)),
    copyAddresses: z.array(z.string()),
    tickets: z.array(z.object({ id, number: z.string(), subject: z.string().nullable(), openedAt: instant, open: z.boolean(), kept: keepTicketReasonSchema.nullable() })),
    inCopy: z.array(z.object({ id, number: z.string() })),
    mentions: z.array(z.object({ textId: id, kind: mentionKindSchema, ticketId: id, ticketNumber: z.string(), writtenAt: instant, around: z.string(), erased: z.boolean() })),
    moreMentions: z.boolean(),
    counts: z.object({ tickets: z.int(), messages: z.int(), files: z.int() }),
    external: z.array(z.object({ destination: externalDestinationSchema, copies: z.int() })),
    blocked: z.boolean(),
  })
  .meta({ id: 'ErasurePreview' });
export type ErasurePreview = z.infer<typeof erasurePreviewSchema>;

/**
 * What the file of a request would tell, and where there is something that it leaves out (ADR-0191 §3). `tickets`: the ones the person opened, the newest first; `internal` is how
 * many internal texts each has, those of the internal requests born from it included. `takenPart`: the tickets of somebody else they wrote in. `mentions`: what others wrote that
 * names the person, in those and in the ones they were only in copy of. `withheld`: how many texts are left out, of both. `extract`: what the officer tells of them.
 */
export const disclosurePreviewSchema = z
  .object({
    contacts: z.array(z.object(knownContact)),
    copyAddresses: z.array(z.string()),
    tickets: z.array(z.object({ id, number: z.string(), subject: z.string().nullable(), openedAt: instant, internal: z.int() })),
    takenPart: z.array(z.object({ id, number: z.string() })),
    mentions: z.array(z.object({ textId: id, kind: mentionKindSchema, ticketId: id, ticketNumber: z.string(), writtenAt: instant, around: z.string() })),
    moreMentions: z.boolean(),
    withheld: z.int(),
    extract: z.string(),
  })
  .meta({ id: 'DisclosurePreview' });
export type DisclosurePreview = z.infer<typeof disclosurePreviewSchema>;

/**
 * `NOTE`: an internal note. `REQUEST`: a message of an internal request born from the ticket. `ESCALATION`: a text of an escalation. `SUBJECT`: the one the team works with.
 * `FIELD`: a field the customer does not see, named in `label`. `TAGS`: the tags of the ticket.
 */
export const internalTextKindSchema = z.enum(['NOTE', 'REQUEST', 'ESCALATION', 'SUBJECT', 'FIELD', 'TAGS']).meta({ id: 'InternalTextKind' });
export type InternalTextKind = z.infer<typeof internalTextKindSchema>;

/** What the team wrote among themselves about one ticket, whole and the oldest first. */
export const internalTextsSchema = z
  .object({ items: z.array(z.object({ kind: internalTextKindSchema, label: z.string().nullable(), writtenAt: instant.nullable(), text: z.string() })) })
  .meta({ id: 'InternalTexts' });
export type InternalTexts = z.infer<typeof internalTextsSchema>;

/** What the officer tells of the internal texts, in their own words. Empty: nothing. */
export const writeExtractRequestSchema = z.strictObject({ text: z.string().max(20_000) }).meta({ id: 'WriteExtractRequest' });
export type WriteExtractRequest = z.infer<typeof writeExtractRequestSchema>;

export const askDataFileRequestSchema = z.strictObject({ language: personalDataFileLanguageSchema }).meta({ id: 'AskDataFileRequest' });
export type AskDataFileRequest = z.infer<typeof askDataFileRequestSchema>;

const retentionMonthsSchema = z.int().min(1).max(120);
const retentionTerms = {
  ticketMonths: retentionMonthsSchema,
  auditMonths: retentionMonthsSchema,
  products: z.array(z.strictObject({ productId: id, ticketMonths: retentionMonthsSchema }).meta({ id: 'ProductTicketRetention' })).max(500),
};

/**
 * ADR-0191 §6: how long the organization keeps its data. `ticketMonths`: a ticket, since it was solved or closed; `products`, those with a period of their own. `auditMonths`: the audit
 * trail, never less than any ticket. `configuredAt` is `null`, and `version` 0, while nobody saved it: those are the periods proposed, and nothing is deleted. `fixed`: the periods that
 * nobody chooses, which start with the others.
 */
export const dataRetentionSchema = z
  .object({
    ...retentionTerms,
    version: z.int().min(0),
    configuredAt: instant.nullable(),
    fixed: z.object({ discardedTicketDays: z.int().min(1), contactMonths: z.int().min(1), deliveredEventDays: z.int().min(1) }).meta({ id: 'FixedDataRetention' }),
  })
  .meta({ id: 'DataRetention' });
export type DataRetention = z.infer<typeof dataRetentionSchema>;

export const previewDataRetentionRequestSchema = z.strictObject(retentionTerms).meta({ id: 'PreviewDataRetentionRequest' });
export type PreviewDataRetentionRequest = z.infer<typeof previewDataRetentionRequestSchema>;

/** How many tickets those periods would erase today. `discarded`: the part of them that were discarded. */
export const dataRetentionPreviewSchema = z.object({ tickets: z.int().min(0), discarded: z.int().min(0) }).meta({ id: 'DataRetentionPreview' });
export type DataRetentionPreview = z.infer<typeof dataRetentionPreviewSchema>;

/** `expectedVersion`: the one that was read. `confirmedTickets`: the `tickets` of the preview that was confirmed; 409 `DATA_RETENTION_REACH_GREW` when it reaches more by now. */
export const configureDataRetentionRequestSchema = z.strictObject({ ...retentionTerms, expectedVersion: z.int().min(0), confirmedTickets: z.int().min(0) }).meta({ id: 'ConfigureDataRetentionRequest' });
export type ConfigureDataRetentionRequest = z.infer<typeof configureDataRetentionRequestSchema>;

/**
 * The copies outside of tickets whose period was over that Tasuke Desk could not remove (ADR-0191 §6, §7), together by destination and reason. `copies` are the first
 * `SHOWN_EXPIRED_COPIES`: the next ones come once somebody settles these.
 */
export const SHOWN_EXPIRED_COPIES = 50;
export const expiredCopiesSchema = z
  .object({
    items: z.array(
      z.object({
        destination: externalDestinationSchema,
        reason: removalStopSchema,
        count: z.int(),
        copies: z.array(z.object({ id, ticketId: id, ticketNumber: z.string(), place: z.string().nullable(), url: z.string().nullable() })),
      }),
    ),
  })
  .meta({ id: 'ExpiredCopies' });
export type ExpiredCopies = z.infer<typeof expiredCopiesSchema>;

/** `ids`: the copies that somebody saw and erased there. Nothing is said of the others that stopped for the same reason. */
export const settleExpiredCopiesRequestSchema = z.strictObject({ ids: z.array(id).min(1).max(SHOWN_EXPIRED_COPIES) }).meta({ id: 'SettleExpiredCopiesRequest' });
export type SettleExpiredCopiesRequest = z.infer<typeof settleExpiredCopiesRequestSchema>;
