import type { ErasureTarget, PersonalDataHolder } from '../../../privacy/application/ports/personal-data-holder.js';
import type { UnitOfWork } from '../../../shared/application/unit-of-work.js';
import type { OutboxDoc } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { Ok } from '../../../shared/kernel/result.js';
import type { AttachmentStore } from '../../application/ports/attachment.store.js';
import { AttachmentUploaderType } from '../../domain/attachment.js';
import { ERASED_PERSON } from '../../../shared/kernel/erased-person.js';
import { CommonReplyStatus } from '../../domain/common-reply.js';
import { DeliveryStatus } from '../../domain/message.js';
import { NO_SLA_DUE } from '../../domain/ticket-sla.js';
import { DiscardReason, MessageVisibility, TicketStateType } from '../../domain/ticket-vocabulary.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { FieldRequestLinkStore } from '../links/field-request-link.store.js';
import type { CommonReplyDoc } from './common-reply.schema.js';
import type { FieldRequestDoc } from './mongo-field-request.log.js';
import { whoseTimeIsOver } from './mongo-expired-tickets.js';
import { MongoTicketFreezer } from './mongo-ticket-freezer.js';
import { COPIES, MongoPersonTickets, TAKING_PART, isOpenTicket } from './mongo-person-tickets.js';
import type { PersonTicketCollections } from './mongo-person-tickets.js';
import type { TicketActivityDoc } from './ticket-activity.schema.js';
import { TicketHistoryTexts } from './ticket-history-texts.js';
import type { TicketDoc } from './ticket.schema.js';
import type { ZendeskImportItemDoc } from './zendesk-import-item.schema.js';

export interface TicketingPersonalDataDeps extends PersonTicketCollections {
  readonly commonReplies: TenantScopedCollection<CommonReplyDoc>;
  readonly activity: TenantScopedCollection<TicketActivityDoc>;
  readonly events: TenantScopedCollection<OutboxDoc>;
  readonly fieldRequests: TenantScopedCollection<FieldRequestDoc>;
  readonly importItems: TenantScopedCollection<ZendeskImportItemDoc>;
  readonly links: Pick<FieldRequestLinkStore, 'forget'>;
  readonly store: Pick<AttachmentStore, 'delete'>;
  readonly unitOfWork: UnitOfWork;
  /** The status of a product a ticket is closed in. Only for what a backup brought back open (`ErasureTarget.restored`). */
  readonly closedStatusOf?: (productId: string) => Promise<string | undefined>;
}

const NOBODY = toBinary(ERASED_PERSON.id);
/** A message that says nothing any more. Who of the team wrote it, when and how it was delivered stay: they are figures. */
const EMPTIED = {
  $set: { pii: { body: '' }, attachmentIds: [] },
  $unset: { bodyFormat: 1, email: 1, externalId: 1, knownMessageIds: 1 },
  $inc: { version: 1 },
} as const;
/** A message that still says something, or what would identify it: an e-mail may have carried only a file. */
const SAYING_SOMETHING = { $or: [{ pii: { $ne: { body: '' } } }, { 'attachmentIds.0': { $exists: true } }, ...Object.keys(EMPTIED.$unset).map((field) => ({ [field]: { $exists: true } }))] };
/** A common reply that is still being prepared would reach the other tickets empty: it waits for the next run. */
const PREPARED = { status: { $ne: CommonReplyStatus.PREPARING }, 'pii.body': { $ne: '' } };
/** What goes with the text of a message that stays somebody else's. The name is of who wrote one that was imported. */
const TEXT_DETAILS = { bodyFormat: 1, 'pii.authorName': 1, 'pii.markdown': 1, 'pii.links': 1, 'pii.tables': 1 } as const;
/** The places an e-mail marks in its text, which is not there any more. */
const TEXT_PLACES = { $set: { 'email.quoteStart': null }, $unset: { 'email.signatureStart': 1, 'email.inlineImages': 1, 'email.quotedMessages': 1 } } as const;
const EMPTIED_TICKET = {
  contactId: NOBODY,
  contact: { companyId: null, pii: { displayName: ERASED_PERSON.displayName, email: ERASED_PERSON.email } },
  pii: { subject: null, originalSubject: null, excerpt: '', systemContext: null, customFieldTexts: [] },
  systemContext: null,
  customFields: [],
  externalId: null, // whatever the sender chose, or the number it had in Zendesk
  companyTagIds: [],
} as const;
/** A message that the officer chose and still has its text or the name of who it was imported of. */
const WITH_TEXT = { $or: [{ 'pii.body': { $ne: '' } }, { 'pii.authorName': { $exists: true } }] };
const NO_SUBJECT = { 'pii.subject': null, 'pii.originalSubject': null } as const;
const WITH_SUBJECT = { $or: Object.keys(NO_SUBJECT).map((path) => ({ [path]: { $ne: null } })) };

/**
 * Implements the privacy port `PersonalDataHolder` for the tickets (ADR-0191 §4). It writes straight on its collections, as the erasers of a product do: a CLOSED ticket takes no
 * change through the domain, and nothing that reacts to one must run. Every write raises the version, so whoever had read the document before loses.
 *
 * One transaction for each ticket, which marks it first: from then on it takes no message (`Ticket.erased`), so nothing comes in behind. Its files go after it, the content before
 * the row, so that what is left of a run that died is found by the next one.
 */
export class TicketingPersonalDataHolder implements PersonalDataHolder {
  readonly context = 'ticketing';
  private readonly tickets: MongoPersonTickets;
  private readonly history: TicketHistoryTexts;
  private readonly freezer: MongoTicketFreezer;

  constructor(private readonly deps: TicketingPersonalDataDeps) {
    this.tickets = new MongoPersonTickets(deps);
    this.history = new TicketHistoryTexts(deps.activity, deps.events);
    this.freezer = new MongoTicketFreezer(deps.tickets);
  }

  async erase(target: ErasureTarget): Promise<void> {
    await this.freezer.freeze(target.kept, target.at); // ADR-0191 §5: what stays is only for the officer
    for (const ticketId of target.erased) {
      if (await this.emptyTicket(toBinary(ticketId), target)) await this.deleteFiles({ ticketId: toBinary(ticketId) });
    }
    for (const ticketId of target.inCopy) await this.takeOut(toBinary(ticketId), target);
    await this.deleteFiles({ ticketId: null, uploaderType: AttachmentUploaderType.CONTACT, uploadedBy: { $in: target.contactIds.map(toBinary) } });
  }

  async remaining({ contactIds, addresses, erased, kept, texts: chosen }: ErasureTarget): Promise<number> {
    const { tickets, messages, attachments, commonReplies } = this.deps;
    const ids = { $in: erased.map(toBinary) };
    const texted = { $in: chosen.map(toBinary) };
    const [readable, opened, whole, texts, replies, files, pending, named, subjects, history, elsewhere] = await Promise.all([
      tickets.driver.countDocuments({ _id: { $in: kept.map(toBinary) }, frozenAt: null, erasedAt: null }),
      tickets.driver.countDocuments({ contactId: { $in: contactIds.map(toBinary) }, _id: { $nin: kept.map(toBinary) } }),
      tickets.driver.countDocuments({ _id: ids, erasedAt: null, contactId: { $nin: contactIds.map(toBinary) } }), // a copy of theirs with another contact
      messages.driver.countDocuments({ ticketId: ids, ...SAYING_SOMETHING }),
      commonReplies.driver.countDocuments({ sourceTicketId: ids, 'pii.body': { $ne: '' } }),
      attachments.driver.countDocuments({ ticketId: ids }),
      attachments.driver.countDocuments({ ticketId: null, uploaderType: AttachmentUploaderType.CONTACT, uploadedBy: { $in: contactIds.map(toBinary) } }),
      messages.driver.countDocuments({ _id: texted, ...WITH_TEXT }),
      tickets.driver.countDocuments({ _id: texted, ...WITH_SUBJECT }),
      this.history.saying(erased.map(toBinary)),
      this.tickets.takenPartIn({ contactIds, addresses }, [...kept, ...erased]),
    ]);
    return readable + opened + whole + texts + replies + files + pending + named + subjects + history + elsewhere.length;
  }

  /** `false` when it is not there, its period is not over any more or somebody has it open again: then nothing of it is touched, and `remaining` counts it. One that a backup brought back open is nobody's: it is closed. */
  private async emptyTicket(_id: Binary, { at, restored, over }: ErasureTarget): Promise<boolean> {
    const { tickets, messages, conversations, commonReplies, activity, fieldRequests, importItems, links } = this.deps;
    const done = await this.deps.unitOfWork.run(async () => {
      const ticket = await tickets.findOne(over === undefined ? { _id } : { _id, $or: [{ erasedAt: { $type: 'date' } }, whoseTimeIsOver(over)] });
      if (ticket === null) return Ok(false);
      const closing = !isOpenTicket(ticket) ? {} : restored === true ? await this.closingOf(ticket, at) : undefined;
      if (closing === undefined) return Ok(false);
      if (!(ticket.erasedAt instanceof Date)) {
        const sla = 'sla' in closing || ticket.sla === null || ticket.sla === undefined ? {} : { 'sla.policyId': null }; // the terms of one company would name it
        const source = over !== undefined && typeof ticket.importedFrom === 'string' && typeof ticket.externalId === 'string' ? { erasedImport: ticket.externalId } : {}; // nobody notes it in the register
        await tickets.updateOne({ _id }, { $set: { ...EMPTIED_TICKET, ...sla, ...closing, ...source, erasedAt: at }, $inc: { version: 1 } });
      }
      const ofTicket = { ticketId: _id };
      await messages.updateMany({ ...ofTicket, 'reply.status': DeliveryStatus.SCHEDULED }, { $set: { 'reply.status': DeliveryStatus.CANCELLED } });
      await messages.updateMany({ ...ofTicket, 'author.type': 'CONTACT' }, { $set: { 'author.id': NOBODY } });
      await messages.updateMany({ ...ofTicket, ...SAYING_SOMETHING }, EMPTIED);
      await conversations.deleteMany({ _id });
      await commonReplies.updateMany({ sourceTicketId: _id, ...PREPARED }, { $set: { pii: { body: '' }, attachmentIds: [] }, $unset: { bodyFormat: 1 }, $inc: { version: 1 } });
      await activity.updateMany({ ...ofTicket, 'actor.type': 'CONTACT' }, { $set: { 'actor.id': ERASED_PERSON.id } });
      await activity.updateMany({ ...ofTicket, 'facts.contactId': { $type: 'string' } }, { $set: { 'facts.contactId': ERASED_PERSON.id } });
      await this.history.erase(_id);
      const requests = await fieldRequests.find(ofTicket, { projection: { _id: 1 } });
      await fieldRequests.updateMany(ofTicket, { $set: { contactId: NOBODY } });
      await links.forget(requests.map((request) => fromBinary(request._id)));
      await importItems.updateMany({ number: ticket.number }, { $set: { 'pii.attachmentsSkipped': [] } });
      return Ok(true);
    });
    return done.unwrap();
  }

  /**
   * How a ticket that a backup brought back open ends: closed, or discarded when it had no product. Its clocks go, because they would keep running and the times they had when it was
   * solved are lost. `undefined` when nobody knows how to close it.
   */
  private async closingOf({ state, productId, statusId, workflowVersion }: TicketDoc, at: Date): Promise<Record<string, unknown> | undefined> {
    const ended = { sla: null, slaDueKey: NO_SLA_DUE, slaBreachAt: null, statusChangedAt: at, retentionStartsAt: at };
    if (state === TicketStateType.PENDING_TRIAGE) return { ...ended, state: TicketStateType.DISCARDED, discard: { reason: DiscardReason.NOT_SUPPORT, discardedAt: at, previous: null } };
    const closed = productId === null || statusId === null || workflowVersion === null ? undefined : await this.deps.closedStatusOf?.(fromBinary(productId));
    return closed === undefined ? undefined : { ...ended, statusId: toBinary(closed), statusCategory: StatusCategory.CLOSED };
  }

  /** Somebody else's ticket: what the person wrote in it, their addresses, and the texts of others that the officer chose. */
  private async takeOut(ticketId: Binary, { contactIds, addresses, texts }: ErasureTarget): Promise<void> {
    const { tickets, messages, conversations, activity } = this.deps;
    const written = await messages.driver.find({ ticketId, 'author.type': 'CONTACT', 'author.id': { $in: contactIds.map(toBinary) } }, { projection: { _id: 1 } });
    const messageIds = { $in: written.map(({ _id }) => _id) };
    const files = { ticketId, messageId: messageIds };
    await this.history.eraseFileNames(ticketId, (await this.deps.attachments.driver.find(files, { projection: { _id: 1 } })).map(({ _id }) => fromBinary(_id))); // while their rows say which ones they are
    await this.deleteFiles(files); // before the text: once it is emptied, the message is nobody's and its files would not be found
    const theirs = { ticketId, _id: messageIds }; // these and no other: what they write meanwhile has files of its own, and waits for the next run
    const inCopy = { $in: [...addresses] };
    const chosen = { ticketId, _id: { $in: texts.map(toBinary) }, ...WITH_TEXT };
    await this.deps.unitOfWork.run(async () => {
      const [first] = await messages.find({ ticketId, visibility: MessageVisibility.PUBLIC }, { projection: { author: 1, 'pii.body': 1 }, sort: { createdAt: 1, _id: 1 }, limit: 1 });
      const excerptIsTheirs = first?.author.type === 'CONTACT' && first.author.id !== undefined && contactIds.includes(fromBinary(first.author.id));
      const excerptIsChosen = first !== undefined && first.pii.body !== '' && texts.includes(fromBinary(first._id));
      if (excerptIsTheirs || excerptIsChosen) await tickets.updateOne({ _id: ticketId }, { $set: { 'pii.excerpt': '' }, $inc: { version: 1 } });
      if (texts.includes(fromBinary(ticketId))) await tickets.updateOne({ _id: ticketId, ...WITH_SUBJECT }, { $set: NO_SUBJECT, $inc: { version: 1 } });
      await messages.updateMany({ ...chosen, 'email.messageId': { $type: 'string' } }, TEXT_PLACES);
      await messages.updateMany(chosen, { $set: { 'pii.body': '' }, $unset: TEXT_DETAILS, $inc: { version: 1 } });
      await messages.updateMany(theirs, { ...EMPTIED, $set: { ...EMPTIED.$set, 'author.id': NOBODY } });
      for (const path of COPIES) await messages.updateMany({ ticketId, [path]: inCopy }, { $pull: { [path]: inCopy }, $inc: { version: 1 } });
      for (const path of TAKING_PART) await conversations.updateMany({ _id: ticketId, [path]: inCopy }, { $pull: { [path]: inCopy }, $inc: { version: 1 } });
      await activity.updateMany({ ticketId, 'actor.type': 'CONTACT', 'actor.id': { $in: [...contactIds] } }, { $set: { 'actor.id': ERASED_PERSON.id } });
      return Ok(undefined);
    });
  }

  private async deleteFiles(filter: Record<string, unknown>): Promise<void> {
    const { attachments, store } = this.deps;
    const files = await attachments.driver.find(filter, { projection: { _id: 1 } });
    if (files.length === 0) return;
    const tenantId = attachments.tenantId();
    for (const { _id } of files) await store.delete({ tenantId, attachmentId: fromBinary(_id) });
    await attachments.deleteMany({ _id: { $in: files.map(({ _id }) => _id) } });
  }
}
